import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch, Mock

from pi import fidelity as pi


class Monitor(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        for name, value in (("STATE", Path(folder.name)), ("current", Mock(return_value="release")),
                            ("displays", Mock(return_value=["HDMI-A-1"])), ("end_projectm", Mock()),
                            ("systemctl", Mock(return_value=Mock(returncode=0, stdout="WAYLAND_DISPLAY=wayland-0")))):
            patcher = patch.object(pi, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        pi.save("state.json", {"good": "release"})
        self.now = time.time()

    def test_disconnected_return_and_stall(self):
        pi.displays.return_value = []
        pi.monitor()
        pi.systemctl.assert_not_called()
        pi.displays.return_value = ["HDMI-A-1"]
        pi.monitor()
        pi.systemctl.assert_called_with("try-restart", "fidelity-tv.service")
        pi.end_projectm.assert_not_called()
        pi.monitor()
        pi.systemctl.assert_called_with("is-active", "--quiet", "fidelity-tv.service")
        with patch.object(time, "time", return_value=self.now + 50):
            pi.monitor()
            pi.systemctl.assert_called_with("try-restart", "fidelity-tv.service")
            pi.end_projectm.assert_called_with("TV page stopped responding")
        with patch.object(time, "time", return_value=self.now + 100):
            pi.monitor()
            pi.systemctl.assert_called_with("is-active", "--quiet", "fidelity-tv.service")

    def test_failed_service_is_recovered_but_intentional_stop_is_not(self):
        def status(*args):
            return Mock(returncode=1 if args[0] == "is-active" else 0, stdout="WAYLAND_DISPLAY=wayland-0")
        pi.systemctl.side_effect = status
        pi.monitor()
        pi.systemctl.assert_called_with("start", "fidelity-tv.service")
        pi.end_projectm.assert_called_once_with("Kiosk service failed")
        pi.systemctl.reset_mock()
        pi.systemctl.side_effect = lambda *args: Mock(returncode=1)
        pi.monitor()
        self.assertFalse(any(c.args[0] == "start" for c in pi.systemctl.call_args_list))

    def test_no_graphical_session_or_unproven_release(self):
        pi.systemctl.side_effect = lambda *args: Mock(returncode=1 if args[0]=="is-active" else 0, stdout="")
        pi.monitor()
        pi.end_projectm.assert_not_called()
        pi.save("state.json", {"good": "previous"})
        pi.monitor()
        pi.end_projectm.assert_not_called()

    def test_other_browser_cannot_mask_frozen_kiosk(self):
        pi.save("monitor.json", {"since": self.now - 60})
        pi.save("kiosk-heartbeat.json", {"time": self.now - 50})
        pi.save("heartbeat.json", {"time": self.now})
        pi.monitor()
        pi.end_projectm.assert_called_with("TV page stopped responding")

    def test_new_service_has_grace_then_fresh_heartbeat_resets_attempts(self):
        pi.save("monitor.json", {"since": self.now - 600, "attempts": 1})
        pi.save("kiosk-start.json", {"time": self.now - 5})
        pi.save("kiosk-heartbeat.json", {"time": self.now - 600})
        pi.monitor()
        pi.end_projectm.assert_not_called()
        pi.save("kiosk-heartbeat.json", {"time": self.now})
        pi.monitor()
        self.assertEqual(pi.load("monitor.json")["attempts"], 0)

    def test_frozen_animation_detected_despite_live_heartbeat(self):
        pi.save("kiosk-heartbeat.json", {"time": self.now, "frame_age": 46000})
        pi.monitor()
        pi.end_projectm.assert_called_with("TV page stopped responding")

    def test_chromium_clean_exit_without_requested_stop_is_unexpected(self):
        child = Mock()
        child.wait.return_value = 0
        with patch.object(pi.shutil, "which", return_value="/bin/chromium"), \
                patch.object(pi, "server_answers", return_value=True), \
                patch.object(pi.subprocess, "Popen", return_value=child):
            with self.assertRaisesRegex(SystemExit, "Chromium exited unexpectedly"):
                pi.tv()

    def test_requested_stop_of_supervisor_is_clean(self):
        import signal
        child = Mock()
        child.poll.return_value = None
        def wait():
            signal.getsignal(signal.SIGTERM)(signal.SIGTERM, None)
            return 0
        child.wait.side_effect = wait
        with patch.object(pi.shutil, "which", return_value="/bin/chromium"), \
                patch.object(pi, "server_answers", return_value=True), \
                patch.object(pi.subprocess, "Popen", return_value=child):
            pi.tv()
        child.send_signal.assert_called_once_with(signal.SIGTERM)

    def test_legacy_rollback_uses_current_general_report(self):
        pi.save("kiosk-heartbeat.json", {"version": "newer", "time": self.now - 600})
        pi.save("heartbeat.json", {"version": "release", "time": self.now})
        with patch.object(pi, "CURRENT", pi.STATE / "legacy"):
            self.assertEqual(pi.tv_report()["version"], "release")
            pi.monitor()
            pi.end_projectm.assert_not_called()
