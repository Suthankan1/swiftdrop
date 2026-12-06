"""Verify that CI's Gitleaks policy can detect a synthetic credential."""

import hashlib
import os
from pathlib import Path
import subprocess
import tempfile


DETECTOR = "generic-api-key"
DETECTION_EXIT_CODE = 23


def scan(config: Path, target: Path, *options: str) -> int:
    result = subprocess.run(
        [
            "gitleaks", "dir", "--config", str(config),
            "--gitleaks-ignore-path", str(target),
            "--no-banner", "--redact=100", "--exit-code", str(DETECTION_EXIT_CODE),
            *options, str(target),
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        check=False,
    )
    return result.returncode


def verify(config: Path) -> None:
    if not config.is_file():
        raise SystemExit(f"Gitleaks policy file does not exist: {config}")

    subprocess.run(["gitleaks", "version"], check=True)
    with tempfile.TemporaryDirectory(prefix="swiftdrop-gitleaks-") as directory:
        workspace = Path(directory)
        clean, positive = workspace / "clean", workspace / "positive"
        clean.mkdir()
        positive.mkdir()
        (clean / "application.txt").write_text("SwiftDrop scanner clean control\n", encoding="utf-8")
        digest = hashlib.sha256(b"SwiftDrop scanner policy synthetic control").hexdigest()
        (positive / "application.txt").write_text(f'api_key = "{digest}"\n', encoding="utf-8")

        # Gitleaks reports an error for a requested rule absent from the effective policy.
        status = scan(config, clean, "--enable-rule", DETECTOR)
        if status != 0:
            raise SystemExit(f"Gitleaks policy could not run required detector {DETECTOR} (exit {status})")

        status = scan(config, clean)
        if status != 0:
            raise SystemExit(f"Gitleaks clean control failed (exit {status})")

        status = scan(config, positive)
        if status != DETECTION_EXIT_CODE:
            raise SystemExit(f"Gitleaks synthetic detection control failed (exit {status})")

    print(f"Gitleaks policy check passed: {DETECTOR} loaded, clean control passed, synthetic match detected")


if __name__ == "__main__":
    policy = os.environ.get("GITLEAKS_CONFIG")
    if not policy:
        raise SystemExit("Set GITLEAKS_CONFIG to the same policy file used for the repository scan")
    try:
        verify(Path(policy).resolve())
    except (OSError, subprocess.CalledProcessError) as error:
        raise SystemExit(f"Could not run Gitleaks policy check: {error}") from error
