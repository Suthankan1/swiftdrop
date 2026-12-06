import runpy
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch


SCRIPT = Path(__file__).resolve().parents[2] / "platform/compose/check_disk_space.py"


class DiskPreflightTest(unittest.TestCase):
    def test_free_space_threshold(self):
        check = runpy.run_path(str(SCRIPT))["main"]
        threshold = 4 * 1024**3
        for free, expected in [(0, 1), (threshold - 1, 1), (threshold, 0), (threshold + 1, 0)]:
            with self.subTest(free=free), patch("shutil.disk_usage", return_value=SimpleNamespace(free=free)) as usage:
                self.assertEqual(check(), expected)
                usage.assert_called_once_with("/")
