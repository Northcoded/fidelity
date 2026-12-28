# Fidelity Visual Engine 2.0

Fidelity's Pi is a real-time microphone appliance, not a music player. One `Listener` analyses each 512-sample hop. `audioFeatures` provides each frame with smoothed bass, middle, treble, transient motion, spectral brightness and a recent waveform. No second FFT or microphone is required.

## Included engines and visuals

- **Butterchurn** is already integrated as **Acid**. Its per-preset selection and favourites are retained. Do not duplicate the engine or claim Cantrip is bundled.
- **Liquid Light** is an inexpensive WebGL1 shader with one pass, no feedback buffers, and no downloaded textures. The stage may reduce its rendering resolution on the Pi.
- **Amplifier** is a cached canvas with moving dials for low and high frequencies. One mono microphone is *not* stereo information.
- **Oscilloscope** displays recent PCM samples from the existing listener, with a cached CRT face.
- **Reel to reel, Cassette, Turntable, Record, VU and Heritage** remain installed.
- **CAVA** is a possible *optional* native input backend: its raw output can be piped to a local service but costs an additional process/audio capture. Benchmark before enabling. Keep the existing browser microphone fallback.
- **Meyda** could add spectral centroid, flatness or chroma; the existing FFT currently derives brightness and transients without a second analysis pipeline. Only vendor a pinned Meyda bundle if measured benefits justify the weight.
- **Hydra** is experimental: high feedback and multiple render passes risk low performance on Pi 4. Do not fetch JavaScript from CDNs in the kiosk. Prototype a local offline-compatible Hydra adapter before exposing it.
- **Cantrip** is an official beta released on 2026-12-23, with WebGPU/WGSL and new `.trip` presets. It is not integrated. Raspberry Pi 4 WebGPU availability and preset licences need validation first. Original renderer source licenses do *not* automatically license third-party presets. Use the official [Cantrip preview](https://www.geisswerks.com/cantrip/) in a separate desktop-browser tab (also linked in the phone remote) to evaluate the rendering techniques on your hardware. It cannot access the Fidelity microphone stream directly; select an audio source in its own UI. Its announced .trip API is still changing. Do not load its remote code into the unattended kiosk or assume it is a redistributable library.

- **Interference (GPU lab)** is an original single-pass WGSL experiment, available only after selecting GPU lab in the TV or phone menu. It requests a real adapter and compiles the pipeline with a bounded timeout; if unavailable, no visual is added. It starts at 480p or less, caps work at about 30 FPS and is never chosen by the automatic director. Device loss returns to the Record scene. Turning off GPU lab frees the device. This experiment does not implement Cantrip or .trip compatibility.

## Local visual plugins

`app/js/scenes/plugins.js` validates each visual and rejects duplicate IDs. A developer adds a module that exports `{id, visuals:[scene,...]}`, and statically imports it into `app/js/scenes/visual-packs.js`. Do not eval remote plugins. A plugin implements:
```js
{
  id: "my-visual", name: "My visual", height: 720, energy: .5,
  card: true, resizes: false,
  create({canvas,stage,signal,audio,palette,record,saved}) {
    return {frame(t,dt,card), dispose() {}};
  }
}
```
The built-in engine measures FPS per visual. The Pi lowers canvas resolution before automatically falling back to VU when necessary. The manual visual chooser remains available. Avoid allocating contexts, parsing shaders, generating expensive textures or loading remote scripts every frame.

## The waveform vs microphone debate

A *waveform* is a stream of samples or amplitude data, not a complete structural description of music. Digital previews are not a reliable substitute for the exact vinyl mastering. A Shazam match can give a position estimate but does not provide a full audio file or beat map.

### Optional reference synchronization experiment

The default is **Off**. The TV and paired phone remote can set **Reference sync** to **Named tracks** (uses the recognised artist and title to find a local reference) or **Manual** (uses a single reference, even when record naming is off). Diagnostics show Looking for reference, Aligning, Locked, or fallback status. At present Liquid Light and the GPU lab Interference scene consume the predicted transient; turntable, VU, oscilloscope, Butterchurn and music recognition remain microphone-driven.

Prepare a reference on the Pi from an audio file that you already have permission to analyse. Do this between listening sessions, not while the kiosk needs its CPU. The optional preparation tool needs NumPy and FFmpeg; neither is required just to run Fidelity.

```bash
sudo apt install python3-numpy ffmpeg
cd ~/.local/share/fidelity/current
python3 -m box.reference "/home/nick/Music/your-track.flac" --artist "Artist" --title "Track"
# OR a single manual reference independent of recognition:
python3 -m box.reference "/home/nick/Music/your-track.flac" --manual
```

The resulting compact JSON is under `~/.local/share/fidelity/state/references/`. You can also prepare on another computer using `--state /path/to/state` and transfer only the JSON to this directory. Exact normalized artist/title matching avoids guessing across editions; use Manual if the recognised title differs. Files may contain 6 seconds to 20 minutes of audio. No external recording is fetched, copied or stored by the program.

The offline extractor shares the Listener's FFT size, frequency ranges and time base. The microphone supplies six low-resolution spectral envelopes at 20 Hz only while a reference is loaded. Each match compares a six-second window in a Web Worker (no audio buffers sent over the network), searches within a recognition offset when available or across the reference when no reliable recognition offset exists (including after repeated misses), and refines playback speed within ±3%. A lock requires two consistent high-scoring windows separated by roughly two seconds; a competing near-identical location prevents a lock. Missing, quiet, stale, incompatible or ambiguous reference input drops the prediction. A small 80 ms spectral-transient look-ahead is applied only when locked. This is an experimental timing aid, not a beat grid, a guarantee of frame-perfect sync or a recording fingerprint service. Microphone-device and TV display latency have not been measured. Repeated, live, altered-speed or mismatched-master recordings may not lock.

To compare, select Liquid Light, play the same track, switch Reference sync Off vs Named tracks/Manual, and watch the sync status. Compare actual locked portions, normal playback, skipping to a different location, playing a different pressing or unrelated record, and turning off the microphone. Measure CPU/FPS with the reference on and off. Gather visual timing feedback before extending prediction to all effects.

### Future listening library

Keep a local play-event ledger for vinyl sessions, including confidence and deduplication. An optional self-hosted scrobbler (Maloja) or ListenBrainz export can aggregate statistics; a digital library such as Jellyfin or Navidrome could supply an authorised user's existing reference tracks via a later explicit opt-in. No library download or scrobbling integration exists in this change.

## Acceptance / hardware testing

Run `./dev check`. On a physical Pi 4: confirm Chromium hardware acceleration (V3D), benchmark the Pi's 30 fps target with microphone active, verify no art is synthesized, ensure the remote and quiet mode still work, test all new visuals and a song change, and check temperature and HDMI reconnect. Compare battery/draw/load when native CAVA is enabled before adding a second capture source.
