import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch, Mock

from pi import fidelity as pi


class Monitor(unittest.TestCase):
    def test_return_and_stall(self):
        with tempfile.TemporaryDirectory() as folder, patch.object(pi, "STATE", Path(folder)), \
                patch.object(pi, "current", return_value="release"), patch.object(pi, "displays") as displays, \
                patch.object(pi, "systemctl", return_value=Mock(returncode=0)) as ctl:
            pi.save("state.json", {"good": "release"})
            displays.return_value = []
            pi.monitor()
            self.assertEqual(ctl.call_count, 1)
            displays.return_value = ["HDMI-A-1"]
            pi.monitor()
            ctl.assert_called_with("try-restart", "fidelity-tv.service")
            pi.monitor()
            ctl.assert_called_with("is-active", "--quiet", "fidelity-tv.service")
            now = time.time()
            with patch.object(time, "time", return_value=now+250):
                pi.monitor()
                ctl.assert_called_with("try-restart", "fidelity-tv.service")
            with patch.object(time, "time", return_value=now+500):
                pi.monitor()
                ctl.assert_called_with("is-active", "--quiet", "fidelity-tv.service")
