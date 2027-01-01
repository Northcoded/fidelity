import io
import json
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
                            ("displays", Mock(return_value=["HDMI-A-1"])), ("RUN", Path(folder.name) / "run"), ("direct", Mock(return_value=False)), ("end_projectm", Mock()),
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

    def test_native_owns_hotplug_recovery_without_restarting_audio(self):
        pi.save("tv.json", {"with": "native", "version": "release"})
        pi.save("kiosk-start.json", {"time": self.now - 100})
        pi.save("alive.json", {"time": self.now, "waiting_display": True, "frame_age": 999999})
        pi.displays.return_value = []
        pi.monitor()
        pi.displays.return_value = ["HDMI-A-1"]
        pi.monitor()
        self.assertFalse(any(c.args[0] == "try-restart" for c in pi.systemctl.call_args_list))
        with patch.object(time, "time", return_value=self.now + 15):
            pi.save("alive.json", {"time": self.now + 15, "waiting_display": True, "frame_age": 999999})
            pi.monitor()
        self.assertFalse(any(c.args[0] == "try-restart" for c in pi.systemctl.call_args_list))
        with patch.object(time, "time", return_value=self.now + 50):
            pi.save("alive.json", {"time": self.now + 50, "waiting_display": True, "frame_age": 999999})
            pi.monitor()
        pi.systemctl.assert_called_with("try-restart", "fidelity-tv.service")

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

    def test_a_dead_page_is_retried_less_often_but_for_ever(self):
        pi.save("kiosk-heartbeat.json", {"time": self.now})
        tried, seconds = [], 0
        while seconds < 12 * 3600:
            seconds += 15
            pi.systemctl.reset_mock()
            with patch.object(time, "time", return_value=self.now + seconds):
                pi.monitor()
            if any(c.args[0] == "try-restart" for c in pi.systemctl.call_args_list):
                tried.append(seconds)
        self.assertLessEqual(tried[1], 150)
        self.assertTrue(all(b - a <= 1830 for a, b in zip(tried, tried[1:])))
        self.assertGreater(tried[-1], 11 * 3600)
        self.assertLess(len(tried), 30)

    def test_after_two_failures_the_tv_starts_on_the_lightest_visual(self):
        def address(attempts):
            pi.save("monitor.json", {"attempts": attempts})
            child = Mock()
            child.wait.return_value = 1
            with patch.object(pi.shutil, "which", return_value="/bin/chromium"), \
                    patch.object(pi, "server_answers", return_value=True), \
                    patch.object(pi.subprocess, "Popen", return_value=child) as started:
                with self.assertRaises(SystemExit):
                    pi.tv()
            return started.call_args.args[0][-1]
        self.assertTrue(address(1).endswith("/?listen&pi"))
        self.assertTrue(address(2).endswith("/?listen&pi&scene=vu"))

    def test_legacy_rollback_uses_current_general_report(self):
        pi.save("kiosk-heartbeat.json", {"version": "newer", "time": self.now - 600})
        pi.save("heartbeat.json", {"version": "release", "time": self.now})
        with patch.object(pi, "CURRENT", pi.STATE / "legacy"):
            self.assertEqual(pi.tv_report()["version"], "release")
            pi.monitor()
            pi.end_projectm.assert_not_called()


class TestedVersions(unittest.TestCase):
    """The Pi only takes versions that passed their tests, and never waits for ever to find out."""

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        patcher = patch.object(pi, "STATE", Path(folder.name))
        patcher.start()
        self.addCleanup(patcher.stop)

    def ask(self, results, after=0):
        side = results if isinstance(results, Exception) else None
        with patch.object(pi, "check_results", return_value=results, side_effect=side) as asked, \
                patch.object(time, "time", return_value=1e9 + after):
            return pi.tested("abc123"), asked.call_count

    def test_passing_running_and_failing(self):
        self.assertEqual(self.ask(None), (False, 1))
        self.assertEqual(self.ask(True, 60), (True, 1))
        self.assertEqual(self.ask(False, 120), (False, 1))
        self.assertEqual(self.ask(True, 180), (False, 0))  # don't pester GitHub about a failed one
        self.assertEqual(self.ask(True, 120 + 901), (True, 1))  # somebody ran them again

    def test_no_answer_only_holds_an_update_for_a_while(self):
        self.assertEqual(self.ask(OSError("offline"))[0], False)
        self.assertEqual(self.ask(OSError("offline"), 1700)[0], False)
        self.assertEqual(self.ask(OSError("offline"), 1900)[0], True)

    def test_no_answer_never_turns_a_failure_into_a_pass(self):
        self.ask(False)
        self.assertEqual(self.ask(OSError("limit"), 5000)[0], False)

    def test_reading_githubs_answer(self):
        def results(*runs):
            body = json.dumps({"check_runs": [{"status": s, "conclusion": c} for s, c in runs]}).encode()
            with patch.object(pi.urllib.request, "urlopen", return_value=io.BytesIO(body)) as asked:
                answer = pi.check_results("abc123")
            self.assertIn("/repos/Northcoded/fidelity/commits/abc123/", asked.call_args.args[0].full_url)
            return answer
        with patch.object(pi, "SOURCE", "https://github.com/Northcoded/fidelity.git"):
            self.assertIs(results(("completed", "success")), True)
            self.assertIs(results(("in_progress", None)), None)
            self.assertIs(results(), None)
            self.assertIs(results(("completed", "failure"), ("in_progress", None)), False)
        with patch.object(pi, "SOURCE", "/home/me/fidelity"):
            self.assertIs(pi.check_results("abc123"), True)


