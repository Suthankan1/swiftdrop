"""Check root filesystem capacity before starting image operations on this host."""

import shutil
import sys


def main():
    available = shutil.disk_usage("/").free
    print(f"Host root filesystem has {available // (1024**2)} MiB available.")
    if available < 4 * 1024**3:
        print("At least 4096 MiB is required. Inspect host and Docker disk usage.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
