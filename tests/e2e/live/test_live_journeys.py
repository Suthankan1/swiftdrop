"""Opt-in live journeys against a RUNNING local stack (audit 104).

Drive booking, assignment, proof, tracking, history, receipts and access checks through the real gateway.
Run only against a disposable local stack with SWIFTDROP_LIVE_E2E=1. The class creates and retires
synthetic identities and restores the previous password-grant setting. Business fixtures are
retained in the disposable stack. Admin credentials are read from platform/compose/.env or
the local environment.
"""

import json
import os
import secrets
import unittest
import urllib.error
import urllib.parse
import urllib.request
import uuid
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
GW = os.environ.get("SWIFTDROP_GATEWAY_URL", "http://localhost:8080").rstrip("/")
KC = os.environ.get("SWIFTDROP_KEYCLOAK_URL", "http://localhost:8090").rstrip("/")
REALM = "swiftdrop"
CLIENT = "swiftdrop-frontend"
class RejectRedirects(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request, response, status, message, headers, target):
        return None


_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}), RejectRedirects())


def call(method, url, token=None, body=None, form=None, headers=None, raw=False):
    hdrs = dict(headers or {})
    data = None
    if token:
        hdrs["Authorization"] = "Bearer " + token
    if form is not None:
        data = urllib.parse.urlencode(form).encode()
        hdrs["Content-Type"] = "application/x-www-form-urlencoded"
    elif body is not None:
        data = json.dumps(body).encode()
        hdrs["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, method=method, headers=hdrs)
    try:
        with _OPENER.open(req, timeout=30) as res:
            status, payload, loc = res.status, res.read(), res.headers.get("Location", "")
    except urllib.error.HTTPError as err:
        status, payload, loc = err.code, err.read(), ""
    if raw:
        return status, payload, loc
    try:
        return status, json.loads(payload) if payload else None, loc
    except ValueError:
        return status, None, loc


def read_env():
    values = {}
    env = REPO / "platform" / "compose" / ".env"
    if env.exists():
        for line in env.read_text().splitlines():
            if "=" in line and not line.lstrip().startswith("#"):
                key, _, value = line.partition("=")
                values[key.strip()] = value.strip().strip("'\"")
    values.update(os.environ)
    return values


def require_status(response, expected, operation):
    status, body, location = response
    if status != expected:
        raise RuntimeError(f"{operation} returned HTTP {status}, expected {expected}")
    return body, location


def validate_loopback_urls():
    for url in (GW, KC):
        parsed = urllib.parse.urlsplit(url)
        if (
            parsed.scheme not in ("http", "https")
            or parsed.hostname not in ("localhost", "127.0.0.1", "::1")
            or parsed.username is not None
            or parsed.path or parsed.query or parsed.fragment
        ):
            raise RuntimeError("Live journeys require loopback base URLs without credentials, path, query or fragment")


class LiveJourneys(unittest.TestCase):
    """Verify named HTTP checkpoints on a disposable SwiftDrop stack."""

    @classmethod
    def setUpClass(cls):
        cls.checkpoints = set()
        cls.service_status = {}
        cls.users = {}
        cls.tokens = {}
        cls.provisioned_staff = set()
        cls.users_removed = False
        if os.environ.get("SWIFTDROP_LIVE_E2E") != "1":
            raise unittest.SkipTest("set SWIFTDROP_LIVE_E2E=1 to enable the disposable live suite")

        validate_loopback_urls()
        realm_path = f"/realms/{REALM}"
        discovery, _ = require_status(
            call("GET", f"{KC}{realm_path}/.well-known/openid-configuration"), 200, "Keycloak discovery"
        )
        if (
            not isinstance(discovery, dict)
            or urllib.parse.urlsplit(discovery.get("issuer", "")).path != realm_path
        ):
            raise RuntimeError("Local identity endpoint did not identify the SwiftDrop realm")
        cls.service_status["Keycloak discovery"] = "VERIFIED"
        zones, _ = require_status(call("GET", f"{GW}/api/v1/zones"), 200, "Gateway pricing route")
        if not isinstance(zones, dict) or not zones.get("zones"):
            raise RuntimeError("Gateway did not return active SwiftDrop zones")
        cls.service_status["Gateway pricing route"] = "VERIFIED"

        env = read_env()
        admin, _ = require_status(
            call("POST", f"{KC}/realms/master/protocol/openid-connect/token", form={
                "grant_type": "password",
                "client_id": "admin-cli",
                "username": env.get("KEYCLOAK_ADMIN_USER", ""),
                "password": env.get("KEYCLOAK_ADMIN_PASSWORD", ""),
            }),
            200,
            "Keycloak admin sign-in",
        )
        cls.admin_kc = admin["access_token"]
        cls.realm = f"{KC}/admin/realms/{REALM}"
        clients, _ = require_status(
            call("GET", f"{cls.realm}/clients?clientId={CLIENT}", cls.admin_kc), 200, "Find disposable SPA client"
        )
        if len(clients) != 1 or clients[0].get("clientId") != CLIENT:
            raise RuntimeError("Expected one SwiftDrop frontend identity client")
        cls.client = clients[0]
        cls.addClassCleanup(cls.restore_client)
        cls.addClassCleanup(cls.retire_identities)
        if not cls.client.get("directAccessGrantsEnabled"):
            require_status(
                call("PUT", f"{cls.realm}/clients/{cls.client['id']}", cls.admin_kc,
                     dict(cls.client, directAccessGrantsEnabled=True)),
                204,
                "Enable the disposable client password grant",
            )

        tag = secrets.token_hex(3)
        roles = [("admin", "ADMIN"), ("customer", "CUSTOMER"), ("courier", "COURIER"), ("dispatcher", "DISPATCHER")]
        for name, role in roles:
            password = "Live-" + secrets.token_urlsafe(16)
            username = f"live_{name}_{tag}"
            _, location = require_status(
                call("POST", f"{cls.realm}/users", cls.admin_kc, {
                    "username": username, "email": f"{username}@example.test", "firstName": "Live",
                    "lastName": name, "enabled": True, "emailVerified": True,
                    "credentials": [{"type": "password", "value": password, "temporary": False}],
                }),
                201,
                f"Create synthetic {name}",
            )
            uid = str(uuid.UUID(location.rsplit("/", 1)[-1]))
            cls.users[name] = {"username": username, "password": password, "sub": uid}
            descriptor, _ = require_status(
                call("GET", f"{cls.realm}/roles/{role}", cls.admin_kc), 200, f"Look up {role} role"
            )
            require_status(
                call("POST", f"{cls.realm}/users/{uid}/role-mappings/realm", cls.admin_kc, [descriptor]),
                204,
                f"Assign synthetic {name} role",
            )
            cls.tokens[name] = cls.sign_in(name)
            profile, _ = require_status(
                call("GET", f"{GW}/api/v1/users/me", cls.tokens[name]), 200, f"Read synthetic {name} profile"
            )
            cls.users[name]["profileId"] = str(uuid.UUID(profile["id"]))

        for name, role in roles:
            if name == "customer":
                continue
            require_status(
                call("POST", f"{GW}/api/v1/admin/reconciliation/staff/provision", cls.tokens["admin"], {
                    "keycloakSub": cls.users[name]["sub"], "staffId": f"LIVE-{name}-{tag}",
                    "role": role, "department": "OPS",
                }),
                200,
                f"Provision synthetic {name} staff profile",
            )
            cls.provisioned_staff.add(name)

        for name in cls.users:
            cls.tokens[name] = cls.sign_in(name)
        cls.checkpoints.add("actor_setup")
        cls.service_status["Accounts role-bound profiles"] = "VERIFIED"

    @classmethod
    def retire_identities(cls):
        failures = []
        admin_token = cls.tokens.get("admin")
        for name in ("courier", "dispatcher", "customer", "admin"):
            user = cls.users.get(name)
            if not user:
                continue
            try:
                if name in cls.provisioned_staff:
                    result, _ = require_status(
                        call("POST", f"{GW}/api/v1/admin/reconciliation/staff/{user['sub']}/deactivate", admin_token),
                        200,
                        f"Retire synthetic {name} staff profile",
                    )
                    if result.get("outcome") not in ("SUCCESS", "NO_OP"):
                        failures.append(f"retire {name}")
                if user.get("profileId") and name != "admin":
                    require_status(
                        call("POST", f"{GW}/api/v1/admin/users/{user['profileId']}/disable", admin_token),
                        200,
                        f"Disable synthetic {name}",
                    )
            except (OSError, RuntimeError, AttributeError):
                failures.append(f"retire or disable {name}")

        for name, user in cls.users.items():
            try:
                require_status(
                    call("DELETE", f"{cls.realm}/users/{user['sub']}", cls.admin_kc),
                    204,
                    f"Remove synthetic {name} identity",
                )
            except (OSError, RuntimeError):
                failures.append(f"remove {name}")
        if failures:
            raise RuntimeError("Synthetic identity cleanup failed for: " + ", ".join(failures))
        cls.users_removed = True

    @classmethod
    def restore_client(cls):
        if not cls.client.get("directAccessGrantsEnabled"):
            require_status(
                call("PUT", f"{cls.realm}/clients/{cls.client['id']}", cls.admin_kc, cls.client),
                204,
                "Restore the previous password-grant setting",
            )
        if cls.users_removed:
            cls.checkpoints.add("identity_cleanup")

    @classmethod
    def sign_in(cls, name):
        user = cls.users[name]
        body, _ = require_status(
            call("POST", f"{KC}/realms/{REALM}/protocol/openid-connect/token", form={
                "grant_type": "password", "client_id": CLIENT, "username": user["username"],
                "password": user["password"], "scope": "openid",
            }),
            200,
            f"Sign in as synthetic {name}",
        )
        return body["access_token"]

    def version(self, parcel_id):
        return call("GET", f"{GW}/api/v1/parcels/{parcel_id}", self.tokens["dispatcher"])[1]["version"]

    def test_full_delivery_journey(self):
        t = self.tokens
        zones = call("GET", f"{GW}/api/v1/zones")[1]["zones"]
        self.assertTrue(zones, "no active zones")
        quote = call("POST", f"{GW}/api/v1/quotes", t["customer"], {
            "pickupZone": zones[0]["zoneCode"], "dropoffZone": zones[-1]["zoneCode"],
            "weightKg": 2, "lengthCm": 20, "widthCm": 15, "heightCm": 10})
        self.assertEqual(quote[0], 201, quote)
        status, parcel, _ = call("POST", f"{GW}/api/v1/parcels", t["customer"], {
            "quoteId": quote[1]["quoteId"], "pickupAddress": "1 Live St", "dropoffAddress": "2 Test Rd",
            "recipientName": "Live Recipient", "recipientPhone": "+94770000000"},
            headers={"Idempotency-Key": str(uuid.uuid4())})
        self.assertEqual(status, 201, parcel)
        pid, tn = parcel["parcelId"], parcel["trackingNumber"]

        # Dispatcher sees it in the queue with real zones, then assigns the courier.
        q = "query Q($p: PaginationInput) { dispatcherDashboard(pagination: $p) { unassignedParcels { trackingNumber pickupZone } } }"
        dash = call("POST", f"{GW}/graphql", t["dispatcher"], {"query": q, "variables": {"p": {"page": 0, "size": 50}}})[1]
        self.assertFalse(dash.get("errors"), dash)
        self.assertIn(tn, [p["trackingNumber"] for p in dash["data"]["dispatcherDashboard"]["unassignedParcels"]])
        assign = call("POST", f"{GW}/api/v1/assignments", t["dispatcher"], {
            "parcelId": pid, "courierSub": self.users["courier"]["sub"], "expectedVersion": self.version(pid)})
        self.assertEqual(assign[0], 200, assign)

        for stage in ("PICKED_UP", "IN_TRANSIT", "OUT_FOR_DELIVERY"):
            res = call("PATCH", f"{GW}/api/v1/parcels/{pid}/status", t["courier"],
                       {"newStatus": stage, "expectedVersion": self.version(pid)})
            self.assertEqual(res[0], 200, (stage, res))

        png = bytes.fromhex("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000001e221bc330000000049454e44ae426082")
        boundary = "----live" + secrets.token_hex(6)
        body = (f"--{boundary}\r\nContent-Disposition: form-data; name=\"recipientName\"\r\n\r\nLive Recipient\r\n"
                f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"p.png\"\r\nContent-Type: image/png\r\n\r\n").encode() \
            + png + f"\r\n--{boundary}--\r\n".encode()
        req = urllib.request.Request(f"{GW}/api/v1/parcels/{pid}/proof", data=body, method="POST", headers={
            "Authorization": "Bearer " + t["courier"], "Content-Type": "multipart/form-data; boundary=" + boundary})
        with _OPENER.open(req, timeout=30) as res:
            proof = json.loads(res.read())
        done = call("PATCH", f"{GW}/api/v1/parcels/{pid}/status", t["courier"],
                    {"newStatus": "DELIVERED", "expectedVersion": self.version(pid), "proofId": proof["proofId"]})
        self.assertEqual(done[0], 200, done)

        public = call("GET", f"{GW}/api/v1/tracking/{tn}")
        self.assertEqual(public[1]["currentStatus"], "DELIVERED")
        self.assertNotIn("Live St", json.dumps(public[1]), "public tracking must not expose addresses")
        receipt = call("GET", f"{GW}/api/v1/parcels/{pid}/receipt", t["customer"], raw=True)
        self.assertEqual(receipt[0], 200)
        self.assertTrue(receipt[1].startswith(b"%PDF"))
        history = call("GET", f"{GW}/api/v1/parcels/{pid}/history", t["customer"])[1]["items"]
        self.assertEqual({h["newStatus"] for h in history} >= {"PICKED_UP", "IN_TRANSIT", "OUT_FOR_DELIVERY", "DELIVERED"}, True)
        self.checkpoints.add("parcel_lifecycle")
        self.service_status["Delivery parcel history"] = "VERIFIED"

    def test_access_rules_hold_on_the_real_stack(self):
        t = self.tokens
        self.assertEqual(call("GET", f"{GW}/api/v1/parcels?page=0&size=5")[0], 401)
        self.assertEqual(call("GET", f"{GW}/api/v1/admin/users", t["customer"])[0], 403)
        self.assertEqual(call("POST", f"{GW}/api/v1/assignments", t["customer"], {})[0], 403)
        self.checkpoints.add("route_authorization")
        if os.environ.get("SWIFTDROP_LIVE_ASSISTANT") == "1":
            status, body, _ = call("GET", f"{GW}/api/v1/assistant/status")
            self.assertEqual(status, 200, "assistant status was requested for this profile")
            self.assertIsInstance(body.get("enabled") if isinstance(body, dict) else None, bool)
            self.checkpoints.add("assistant_status")


if __name__ == "__main__":
    unittest.main()
