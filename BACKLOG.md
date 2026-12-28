# Fidelity — Product backlog

Music made visible.

## Product principles
TV first, dedicated hardware later. Independent self-hosted application with optional Cratedigger integration. Retro-modern hi-fi aesthetic; authentic artwork only, no AI-generated covers. Hands-free listening, no permanent microphone recordings. Priorities below are proposed, not delivery commitments.

## P0 — Visual experience
- [ ] SvelteKit browser UI, 4K typography and responsive layouts; fullscreen/kiosk.
- [ ] USB microphone capture, device selection, permission UX, reconnect, silence detection, calibration, disable speech-oriented processing where supported.
- [ ] Shared Web Audio API engine: FFT, waveform, RMS, peaks, smoothing, beat/onset and optional Meyda features.
- [ ] Renderer plugin contract with lifecycle, resize, pause, disposal, quality controls.
- [ ] Butterchurn/MilkDrop presets, crossfades, preset browsing.
- [ ] audioMotion-analyzer spectrum modes: LED, mirrored, radial, gradients.
- [ ] Three.js custom shaders, particles, liquid surfaces, procedural landscapes.
- [ ] Canvas/SVG analog needle meters and phosphor oscilloscope; p5.js generative art evaluation.
- [ ] Evaluate projectM native/WASM as future alternative, not initial dependency.
- [ ] Named modes: Analog (VU), Phosphor (CRT), Acid (MilkDrop), Chromatic (album palette), Cosmos (particles), Sleeve (artwork), Frequency (spectrum), Contour (generative lines).
- [ ] Album Gallery, Vintage Hi-Fi, Turntable (spinning record, authentic center label where available), Liner Notes, Record Shop.
- [ ] Smooth scene transitions, artwork-derived ambient colors, metadata overlays, shuffle, favorites, per-genre preferences, automatic artwork/visualizer cycling.
- [ ] Keyboard/TV remote navigation, large ten-foot controls, hide controls automatically.
- [ ] GPU adaptive quality: 720p/1080p effects with 4K UI, frame-time monitoring, benchmark desktop and Pi 4, resource cleanup, fallback renderer.
- [ ] OLED burn-in mitigation, idle dimming, moving elements, reduced motion and flash-safe settings.
- [ ] Demo mode with synthetic or user-provided audio; automated smoke tests.

## P1 — Music intelligence
- [ ] Detect music versus silence; capture short in-memory samples only; clear consent for external recognition.
- [ ] Evaluate AudD and ACRCloud cost, accuracy, limits and privacy; pluggable recognition providers.
- [ ] Automatic song/artist/album identification, confidence thresholds, retries, deduplication, unknown track state, manual corrections.
- [ ] Track changes and album-side/session grouping; handle pauses, flips and repeat plays.
- [ ] Authentic album art, release metadata, credits, musicians, producers, recording locations, album history; cache with provenance and rights-aware use.
- [ ] Local SQLite listening journal and session history; verified listen threshold (half the known track duration or four minutes), deduplicate repeated recognition, count genuine replays, handle pauses and unknown duration, allow corrections and export/delete data. Never store raw microphone recordings.
- [ ] Native play counts by track, album and artist; collection/edition distinction, rediscovery, time-of-day/genre trends, weekly/monthly/yearly summaries, and per-album visual preferences.
- [ ] Optional Maloja / ListenBrainz scrobble export and Jellyfin / Navidrome local-library reference matching; keep Fidelity standalone and all outbound data opt-in.
- [ ] Auto-transition from idle discovery to now playing and back.
- [ ] Keep provider secrets server-side; configurable sampling cadence and budget.

## P2 — Cratedigger and discovery
- [ ] Optional authenticated Cratedigger API adapter; standalone operation if unavailable.
- [ ] Match recognized albums to collection and editions, distinguish uncertain matches.
- [ ] Sync listening sessions idempotently; retry offline queue.
- [ ] Record Shop idle mode: KEXP charts and other existing Cratedigger sources, personal collection, curated recommendations.
- [ ] Related artists/albums, discovery queue, liner notes, collection browsing.
- [ ] Metadata caching and graceful offline fallback.

## P3 — Personalization and polish
- [ ] Preset favorites, shuffle playlists, per-genre preferences, automatic scene selection, transition duration and intensity.
- [ ] Custom visualizer themes, palette extraction, configurable metadata overlays, visualizer gallery and preview.
- [ ] Listening statistics, recent records, most-played artists/albums, session summaries.
- [ ] Settings UI, local persistence, optional remote control from phone, multi-display evaluation.
- [x] Local daily render-performance history, privacy-filtered exports and low-FPS review flags; bounded retention.
- [ ] Optional explicitly authorized private diagnostics export and recurring human/agent review; compare same device, version, visual and resolution, then test changes on hardware.
- [ ] Performance regression tests, accessibility, long-running kiosk stability.

## P4 — Dedicated appliance
- [ ] Raspberry Pi 4 with Pi OS Lite, Chromium kiosk, auto-start and recovery; evaluate Python capture service + WebSocket feature transport for remote microphone setups.
- [ ] USB mic first; no direct stereo wiring required. Optional line-in later.
- [ ] Ready-made HDMI displays with enclosure/stand, no soldering or fabrication required.
- [ ] Evaluate 7.9-inch 1280x400 ultrawide, 7-inch landscape, AMOLED, square, round, portrait and compact displays.
- [ ] Explore modern retro VFD/OLED phosphor emulation, mini CRT aesthetic, e-paper for static metadata and physical-style meters.
- [ ] Optional USB rotary knob and physical controls; verify power, cable, enclosure and mounting compatibility before buying.
- [ ] Defer purchases until TV prototype is compelling.

## Cross-cutting deployment and architecture
- [ ] Container image and compose for Docker/Podman/Arcane; documented LAN setup.
- [ ] HTTPS or localhost secure context for browser microphone permissions; evaluate local capture agent if TV browser cannot capture audio.
- [ ] Separate audio capture, analysis, visualization, recognition, metadata and integration modules.
- [ ] WebSocket feature transport where needed; local browser analysis preferred for low latency.
- [ ] Secure configuration, health checks, logs without sensitive data, CI, lint/typecheck/build/tests, dependency and preset license review.
- [ ] Document setup, troubleshooting, privacy and hardware requirements.
- [ ] Review changes before merging implementation PRs.

## First milestone
A fullscreen TV-ready browser prototype that reacts to real microphone input with Butterchurn, audioMotion and a custom Three.js scene, supports switching modes and demonstrates smooth adaptive rendering. Recognition, external APIs and hardware purchases are not prerequisites.

## Open decisions
Recognition provider and budget; exact Cratedigger API contract; TV playback host/browser and microphone location; visual identity; dependency/preset licensing; actual 4K and Pi performance. Validate before locking choices.
