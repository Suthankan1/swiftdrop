"""Read-only database portion of an operator recovery checkpoint."""

from __future__ import annotations

import os
import re
import subprocess
from dataclasses import dataclass
from typing import Mapping

from .models import DomainName


@dataclass(frozen=True)
class Check:
    domain: DomainName
    description: str
    query: str


@dataclass(frozen=True)
class Target:
    database: str
    default_user: str
    checks: tuple[Check, ...]


TARGETS = {
    "accounts": Target("accounts_db_drill_recovery", "accounts_app", (
        Check(DomainName.ACCOUNTS, "Staff links agree with the local account subject", """
            SELECT count(*), count(*) FILTER (WHERE a.id IS NULL OR a.keycloak_sub <> s.keycloak_sub)
            FROM public.staff_profiles s LEFT JOIN public.account_profiles a ON a.id = s.account_profile_id
            WHERE s.account_profile_id IS NOT NULL
        """),
    )),
    "pricing": Target("pricing_db_drill_recovery", "pricing_app", (
        Check(DomainName.PRICING, "Restored quotes have a valid lifetime", """
            SELECT count(*), count(*) FILTER (WHERE expires_at <= created_at)
            FROM public.pricing_quotes
        """),
    )),
    "delivery": Target("delivery_db_drill_recovery", "delivery_app", (
        Check(DomainName.COURIER_ASSIGNMENT, "At most one active courier assignment exists per parcel", """
            SELECT COALESCE(sum(active_count), 0), count(*) FILTER (WHERE active_count > 1)
            FROM (
                SELECT count(*) AS active_count
                FROM public.delivery_assignments WHERE active GROUP BY parcel_id
            ) assignments
        """),
        Check(DomainName.DELIVERY_OUTBOX, "Outbox rows match a parcel version and keep publication acknowledgments", """
            SELECT count(*), count(*) FILTER (
                WHERE p.parcel_id IS NULL OR o.aggregate_version > p.version
                   OR (o.status = 'PUBLISHED' AND o.acknowledged_at IS NULL)
            )
            FROM public.outbox_events o LEFT JOIN public.parcels p ON p.parcel_id = o.aggregate_id
        """),
    )),
    "comms": Target("communications_db_drill_recovery", "communications_app", (
        Check(DomainName.COMMUNICATIONS_INBOX, "Consumption is unique per consumer and event", """
            SELECT count(*), count(*) - count(DISTINCT (consumer_name, event_id))
            FROM public.consumed_events
        """),
    )),
    "keycloak": Target("keycloak_db_drill_recovery", "keycloak", (
        Check(DomainName.KEYCLOAK_IDENTITY, "The SwiftDrop realm has its frontend client", """
            SELECT count(c.id), CASE WHEN count(c.id) = 1 THEN 0 ELSE 1 END
            FROM public.realm r LEFT JOIN public.client c
                ON c.realm_id = r.id AND c.client_id = 'swiftdrop-frontend'
            WHERE r.name = 'swiftdrop'
        """),
    )),
}


class CheckpointUnavailable(RuntimeError):
    """The database portion could not be evaluated."""


def loopback_connections(environ: Mapping[str, str]) -> dict[str, tuple[int, str]]:
    connections = {}
    for component, target in TARGETS.items():
        prefix = f"RECOVERY_{component.upper()}"
        port = environ.get(f"{prefix}_PORT", "")
        user = environ.get(f"{prefix}_USER", target.default_user)
        if not re.fullmatch(r"[0-9]{1,5}", port) or not 1 <= int(port) <= 65535:
            raise CheckpointUnavailable(f"A loopback port is required for {component}.")
        if not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]{0,62}", user):
            raise CheckpointUnavailable(f"Invalid PostgreSQL user setting for {component}.")
        connections[component] = (int(port), user)
    return connections


def query_target(component: str, port: int, user: str) -> list[tuple[int, int]]:
    target = TARGETS[component]
    queries = [
        "BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;",
        "SET LOCAL statement_timeout = '15s';",
        "SET LOCAL search_path = pg_catalog;",
        "SELECT current_database(), current_setting('transaction_read_only');",
        *(check.query.strip() + ";" for check in target.checks),
        "COMMIT;",
    ]
    # Route explicitly to the operator's loopback connection. Only an optional local
    # passfile is inherited from libpq settings. No connection diagnostics leave this adapter.
    environment = {key: value for key, value in os.environ.items() if not key.startswith("PG")}
    if passfile := os.environ.get("PGPASSFILE"):
        environment["PGPASSFILE"] = passfile
    environment["PGCONNECT_TIMEOUT"] = "5"
    command = [
        "psql", "--no-psqlrc", "--no-password", "--quiet", "--no-align", "--tuples-only",
        "--set=ON_ERROR_STOP=1", "--host=127.0.0.1", f"--port={port}",
        f"--username={user}", f"--dbname={target.database}", "--file=-",
    ]
    try:
        result = subprocess.run(command, input="\n".join(queries) + "\n", text=True,
                                capture_output=True, env=environment, timeout=60)
    except (OSError, subprocess.TimeoutExpired) as error:
        raise CheckpointUnavailable(f"Could not execute the {component} PostgreSQL checkpoint.") from error
    rows = result.stdout.splitlines()
    if (result.returncode != 0 or len(rows) != len(target.checks) + 1
            or rows[0] != f"{target.database}|on"):
        raise CheckpointUnavailable(f"Could not verify the {component} PostgreSQL checkpoint.")
    counts = []
    for row in rows[1:]:
        if not re.fullmatch(r"[0-9]+\|[0-9]+", row):
            raise CheckpointUnavailable(f"Invalid result from the {component} PostgreSQL checkpoint.")
        checked, rejected = row.split("|")
        counts.append((int(checked), int(rejected)))
    return counts
