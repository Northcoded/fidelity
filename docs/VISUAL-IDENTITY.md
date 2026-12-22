# Fidelity visual identity

No product tagline. Fidelity is an independent product within northcoded. Follow the [shared brand guide](https://github.com/Northcoded/brand/blob/main/BRAND.md) and [launch standards](https://github.com/Northcoded/brand/blob/main/templates/launch-prompt.md). Use official shared assets for attribution, not recreated parent logos. Keep attribution out of fullscreen listening.

## Identity
Vintage precision hi-fi meets contemporary generative art. Deep charcoal #141411, warm ivory #E5DFD0, amber #E3A04B, phosphor green #82F5B3. Proposed uppercase spaced wordmark and five-bar waveform symbol; no tagline. Typography candidates: Space Grotesk, Manrope, IBM Plex Mono, Source Serif 4, DSEG. Verify licenses before bundling. Avoid generic dashboard cards, persistent controls and AI-generated album covers.

## Experience
Fullscreen audio-reactive visuals are the default. Music detection starts visuals immediately, independently of recognition. On confident new track recognition show a configurable eight-second metadata/artwork reveal; fade into the scene. New albums may receive a longer cinematic reveal. Artwork mode can keep the authentic cover visible. Artwork Fusion extracts palettes, samples cover textures, extends edges into particles or fluid effects, and periodically reveals the intact original. Never replace authentic artwork with generated covers. Unknown tracks remain fully visual; do not invent metadata, RPM or stereo status.

## Themes
Themes control typography, palette, composition, transitions and preferred renderers, independently of visualizer selection. Heritage (analog), Tokyo (Japanese precision), Broadcast (retro TV), Laboratory (scientific), Optical (kinetic), Kissa (listening bar), Sleeve (editorial), Dream (ambient), Space Age, Brutalist and Liquid Light. Genre suggestions: jazz/Kissa, psychedelic/Liquid Light, electronic/Laboratory or Optical, ambient/Dream, classical/Sleeve, hip-hop/Brutalist, metal/dark fractals, indie/artwork palette, funk/Space Age, experimental/Hydra. User overrides always win; genre is a suggestion, not a restriction.

## Scene Director
State machine: idle → audio detected → recognition pending → album or track reveal → artwork fusion → immersion. Confidence gating, deduplication, cooldowns, manual override, smooth transitions and failure fallback. Consider tempo, intensity, genre, cover palette, preferences, GPU frame time and temperature. Separate visualization, artwork, typography, transitions and hidden controls. Support immersive, cinematic and artwork modes, configurable reveal duration/position, scene rotation, reduced motion and burn-in mitigation.

## Hardware and renderer ecosystem
Standalone Raspberry Pi 4 renders locally via HDMI; USB microphone, Chromium kiosk, WebGL first. Adaptive render resolution with crisp 4K UI; no guarantee of native 4K effects. Evaluate Butterchurn, audioMotion, Hydra, Three.js, WebGL Fluid Simulation and Meyda first; projectM, OGL, Lygia, ISF, PixiJS, p5.js, regl, TWGL and Essentia.js as candidates. Investigate native Vulkan/wgpu only after driver capability checks. GPU experiments: particles, reaction diffusion, fluid, feedback, procedural landscapes and bloom. Common renderer lifecycle init/update/render/resize/dispose. Fidelity Laboratory: shader editor, audio inspector, capability detection, frame-time and temperature benchmarks, quality profiles and renderer comparisons. Verify licenses, maintenance and Pi performance before adoption.

## Launch checklist
- [ ] Finalize original logo, icon and editable vector sources.
- [ ] Original 1600 × 500 repository banner and 1280 × 640 social preview.
- [ ] Animated boot sequence, TV/desktop/compact display layouts, phone remote.
- [ ] Implement theme gallery, scene director and artwork fusion.
- [ ] Capture real screens and 15–30 second working demo; no fabricated features.
- [ ] Verify official badges/footer URLs, clean installation, secure microphone context, privacy and recovery.
- [ ] Complete shared launch standards, tests and documentation before release.

No hardware purchases or deployment required for design work. No release or announcement without approval.
