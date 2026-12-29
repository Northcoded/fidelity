import io
import json
from pathlib import Path
import struct
import tempfile
import threading
import unittest
from unittest.mock import patch,Mock
import wave
import zipfile

from box import audio_service as audio, display, preset_catalog, projectm_textures as textures


class IndependentCapture(unittest.TestCase):
    def test_ring_clip_gaps_and_bounded_ipc(self):
        now=[10.]
        ring=audio.AudioRing(lambda:now[0])
        block=struct.pack("<h",1000)*(audio.RATE//10)
        for _ in range(140):ring.push(block)
        self.assertEqual(len(ring.data),audio.RING_BYTES)
        self.assertTrue(ring.status()["ready"])
        packet=ring.pcm(0)
        seq,generation=struct.unpack_from(">QQ",packet)
        self.assertEqual(generation,0)
        self.assertEqual(len(packet),16+audio.MAX_PACKET)
        self.assertEqual(len(ring.pcm(seq)),16)
        with wave.open(io.BytesIO(ring.clip(6))) as wav:
            self.assertEqual(wav.getframerate(),16000)
            self.assertEqual(wav.getnframes(),96000)
        now[0]+=3
        self.assertFalse(ring.status()["ready"]);self.assertEqual(ring.pcm(0),b"")
        ring.disconnected("test unplug")
        self.assertEqual(len(ring.data),0)
        self.assertEqual(ring.status()["generation"],1)

    def test_socket_keeps_running_without_renderer(self):
        with tempfile.TemporaryDirectory() as tmp:
            path=Path(tmp)/"audio.sock"
            try:server=audio.AudioServer(str(path),audio.Handler)
            except PermissionError:self.skipTest("Sandbox disallows Unix sockets; covered by CI")
            ring=server.ring=audio.AudioRing()
            thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
            try:
                ring.push(b"\x01\x00"*4800)
                self.assertTrue(json.loads(audio.query(path,"status"))["ready"])
                self.assertGreater(len(audio.query(path,"pcm 0")),16)
                self.assertEqual(audio.query(path,"invalid"),b"")
                # Reconnect like a replacement renderer, with no service restart.
                ring.push(b"\x02\x00"*4800)
                self.assertEqual(struct.unpack_from(">Q",audio.query(path,"pcm 0"))[0],9600)
            finally:server.shutdown();server.server_close();thread.join()


class DisplayTests(unittest.TestCase):
    def test_detected_output_only(self):
        with tempfile.TemporaryDirectory() as tmp:
            connector=Path(tmp)/"card1-HDMI-A-1";connector.mkdir()
            for name,data in (("status","connected"),("enabled","disabled"),("modes","1920x1080")):
                (connector/name).write_text(data)
            (connector/"edid").write_bytes(bytes(256))
            rows=display.connectors(Path(tmp))
            self.assertEqual(rows[0]["edid_bytes"],256)
            with patch("box.display.shutil.which",return_value="/usr/bin/wlr-randr"),patch("box.display.subprocess.run") as run:
                run.return_value=Mock(stdout='[{"name":"HDMI-A-1","enabled":false}]')
                result=display.wake(rows,{"WAYLAND_DISPLAY":"wayland-0"})
                self.assertEqual(result["action"],"enabled")
                self.assertEqual(run.call_args.args[0],["/usr/bin/wlr-randr","--output","HDMI-A-1","--on"])
                run.reset_mock()
                rows[0]["edid_bytes"]=0
                self.assertEqual(display.wake(rows,{"WAYLAND_DISPLAY":"wayland-0"})["action"],"none")
                run.assert_not_called()

    def test_working_output_not_cycled(self):
        rows=[dict(connector="card1-HDMI-A-1",status="connected",enabled="enabled",edid_bytes=256,modes=["1920x1080"])]
        with patch("box.display.shutil.which",return_value="wlr-randr"),patch("box.display.subprocess.run") as run:
            run.return_value=Mock(stdout='[{"name":"HDMI-A-1","enabled":true}]')
            self.assertEqual(display.wake(rows,{"WAYLAND_DISPLAY":"wayland-0"})["action"],"none")
            self.assertEqual(run.call_count,1)


class PresetAssets(unittest.TestCase):
    @staticmethod
    def png(w,h):
        # Only for testing the budget parser; decoding happens in libprojectM.
        return b"\x89PNG\r\n\x1a\n"+b"\x00\x00\x00\x0dIHDR"+struct.pack(">II",w,h)+b"\x08\x06\x00\x00\x00"+bytes(4)
    def test_catalog_and_texture_limits(self):
        with tempfile.TemporaryDirectory() as tmp:
            state=Path(tmp)
            with zipfile.ZipFile(state/"projectm.zip","w") as z:
                z.writestr("Presets/Shapes/one.milk","[preset00]\nshapecode_0_enabled=1\ncomp_1=sampler_stars")
                z.writestr("Textures/stars.png",self.png(128,128))
                z.writestr("Textures/oversized.png",self.png(99999,99999))
                z.writestr("../Textures/escape.png",self.png(1,1))
                z.writestr("Textures/bad.png",b"not image")
            preset_catalog.scan(state)
            rows=list(preset_catalog.entries(state))
            self.assertEqual(len(rows),1)
            self.assertEqual(rows[0]["textures"],["stars"])
            self.assertEqual(rows[0]["stability"],"untested")
            target=state/"staged"
            result=textures.stage(state,target,["stars"])
            self.assertEqual(result["files"],1)
            self.assertEqual([p.name for p in target.iterdir()],["stars.png"])
            self.assertLess(result["estimated_rgba_mipmap_bytes"],textures.MAX_RGBA)

    def test_texture_budget_and_local_override(self):
        with tempfile.TemporaryDirectory() as tmp:
            state=Path(tmp);local=state/"projectm-textures";local.mkdir()
            (local/"stars.png").write_bytes(self.png(64,64))
            with zipfile.ZipFile(state/"projectm.zip","w") as z:
                z.writestr("Textures/stars.png",self.png(512,512))
                z.writestr("Textures/other.png",self.png(512,512))
            with patch("box.projectm_textures.MAX_RGBA",23000):
                result=textures.stage(state,state/"images")
            self.assertEqual(result["files"],1)
            self.assertEqual((state/"images/stars.png").read_bytes(),self.png(64,64))
