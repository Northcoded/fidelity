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
- **Cantrip** is an official beta released on 2026-12-23, with WebGPU/WGSL and new `.trip` presets. It is not integrated. Raspberry Pi 4 WebGPU availability and preset licences need validation first. Original renderer source licenses do *not* automatically license third-party presets.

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

Build future predictive sync as an optional **hybrid**:

1. Keep the live mic as the source of truth, including for unknown records and non-standard pressings.
2. If a rightfully obtained recording has been analysed locally, load a compact derived timeline of beats/onsets/loudness/sections, not the full audio.
3. Align a reference's feature stream with live input via a confidence-gated correlation or constrained dynamic time-warping. Correct for drift and turntable speed; don't assume a Shazam match implies a perfect edition match.
4. Use the reference to predict a known drop, but correct every few seconds against the live mic. Fall back automatically when similarity or confidence falls.
5. Do not assume a third-party music API serves copyrighted full waveforms. Do not save microphone audio.

## Acceptance / hardware testing

Run `./dev check`. On a physical Pi 4: confirm Chromium hardware acceleration (V3D), benchmark the Pi's 30 fps target with microphone active, verify no art is synthesized, ensure the remote and quiet mode still work, test all new visuals and a song change, and check temperature and HDMI reconnect. Compare battery/draw/load when native CAVA is enabled before adding a second capture source.
