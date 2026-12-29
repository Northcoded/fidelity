# Fidelity

An immersive, audio-reactive listening experience for your records.

Fidelity is a self-hosted listening companion. A Raspberry Pi with a microphone listens to your records and fills the television with visuals that follow the music, coloured by the album's cover. It doesn't play or control music, and it keeps no recordings.

## Project status

Early, and changing quickly. It follows live music, finds the beat, notices when the needle drops and when a side ends, names the record, and shows its cover and lyrics.

## Put it on a Raspberry Pi

You need a Raspberry Pi 4 with Raspberry Pi OS (the version with a desktop), a USB microphone and a TV. On the Pi:

```bash
curl -fsSL https://raw.githubusercontent.com/Northcoded/fidelity/main/pi/install.sh | bash
```

It starts with the Pi and keeps itself up to date. Covers are found for you. To use your own instead, put them in `~/fidelity-covers`, named `Artist - Album (Year).jpg`.

| TV remote or keyboard | |
|---|---|
| Left, Right | Change the visual |
| Up, Down, OK | Open the menu: album, lyrics, details and more |
| Blue or subtitle button, or L on a keyboard | Lyrics on or off |
| Back | Return to sections, then close the menu |

Settings are grouped into **Visuals**, **Now playing**, **Listening** and **System**. Use Up or Down to choose a section and OK to enter it. Use Left or Right to change a setting. Menu closes the panel immediately. The panel closes after 30 seconds without input.

**Themes** give each kind of music its own lettering, pace and choice of visuals: jazz, soul, rock, electronic, hip-hop and acoustic. Fidelity picks one from the record, or you can choose in the menu. The colours always come from the cover.

**Living Cover** is a second set of visuals, made from nothing but the album's cover: it builds itself out of particles, opens up into a scene you travel through, and becomes a city, a planet or a tornado, in its own colours. Where it can, it puts the words of the song in the scene itself, behind whatever stands in front. It holds back in a verse and opens up in a chorus. Choose **Set** in the menu. Left and right then stay inside that set. How far away things in a photo are is worked out on your own computer, once per cover.

Living Cover and a few other visuals need a real graphics card, so a Pi doesn't show them.

**Your phone** can be a remote too. On the TV, choose **Phone remote** in the menu and scan the code. Pick visuals, mark favourites, or choose the right album from the couch. It works on your own network only, and only for phones that have scanned the code.

**Your TV's remote** works through the HDMI cable if the TV supports HDMI-CEC, which each maker names differently: Anynet+ (Samsung), SimpLink (LG), Bravia Sync (Sony), and so on. It may need turning on in the TV's settings. USB remotes and keyboards work too.

### Listening on the Pi

**Now playing** defaults to Automatic. The card stays for a minute after a song is identified or changes. When naming is off, a detected gap starts the next minute. Periodic shows 15 seconds every two minutes, Always keeps it visible and Minimal waits for you. Press OK to bring a hidden card back for 15 seconds. Up or Down always opens the menu during playback.

**Turntable** puts the sleeve next to the deck. Choose Walnut, Aluminium or Ebony under **Plinth**, and Black, Amber, Jade or Ruby under **Pressing**. The arm follows known track durations and side marks, with a twenty-minute fallback when timing is unavailable. Lyrics appear one line at a time above the deck.

**Record** keeps its original reveal. As the card fades, a spinning centre label uses the cover and a pickup sweeps over the grooves. The arm approximates a twenty-minute side. Choose Original, Amber or Smoke under Vinyl. Reel to reel and Cassette follow the music with moving spools. VU meters respond to low and high sounds from the same microphone.

**Idle** switches to a dim clock and the last available cover after 90 seconds of silence. Choose Black to blank the picture or Visual to keep rendering. Listening continues. Music or remote input wakes the screen.

Acid skips individual presets measured below 19 fps during music at 360p, including when you select Acid yourself. These exclusions survive updates. **System → Test visuals** clears them so presets can be measured again. The Pi switches presets without rendering two at once. If a visual fails, Fidelity tries Turntable, then VU meters.

The Pi kiosk targets 30 fps. It samples playback after warm-up, remembers reduced resolution per effect for the current release, and keeps menu text sharp. If an automatic effect remains below 19 fps at the minimum resolution, VU meters take over. You can still choose effects manually. The phone's Visuals tab shows frame rate and rendering height. Use Details on the TV for a closer look.

**Test visuals** cycles through the Pi effects and returns to your selection. Press Back to stop. In Clock mode the Pi also tries unmeasured visuals after 25 seconds of quiet on a new release. Music stops this automatic test immediately. A manual run can test during music and resets previous results. The phone’s Visuals tab and `~/.local/bin/fidelity status` show the median of three one-second samples after warm-up. Quiet results are provisional. Playback measurements take priority.

### Feedback and the musical director

Choose **Visuals → Set → Feedback** on the TV. Left and Right move through Afterglow, Gravity, Kaleidoscope, Event Horizon, Phosphor, Plasma, Stardust, Echo, Magnetic and Bloom. These scenes share WebGL 2 feedback buffers. They use the current sleeve colours when available. Echo also draws the cover itself. With no artwork, the waveform and house palette take over.

The director estimates four-beat bars, four-bar phrases, builds, breakdowns and drops locally. These are musical cues and can be wrong, especially for irregular rhythms. A manual selection stays in place until the next side. The Pi keeps its 30 fps target while navigating. Menu frames are excluded from automatic quality decisions. After sustained smooth playback, Fidelity tries a higher resolution within the visual's limit. Slow playback delays another increase for 90 seconds.

### Diagnosing the TV over SSH

Run `~/.local/bin/fidelity doctor` during playback. It samples process CPU for one second and reports browser viewport, graphics renderer, capture path, Pi temperature and throttle flags when available. It lists optional running services for inspection and changes no settings. A running service may use almost no CPU. Check actual usage before stopping anything.

Frame times cover the last 180 sampled drawing intervals across visuals. Remote timing starts when Chromium receives the HDMI-CEC event and ends at its next animation callback. It excludes TV transmission, server transport and final screen presentation. The TV refreshes the report every ten seconds.

Microphone capture uses AudioWorklet when available, with a ScriptProcessor fallback. The browser discards interrupted recognition clips and retries stalled, disconnected or persistently muted streams. A very low level for 30 seconds can also mean a quiet room. If a record is playing, use **Listening → Reconnect microphone** to reopen capture. This leaves system audio services alone.

### Daily performance history

Fidelity samples the existing heartbeat at most once every 30 seconds, recording visual ID, release, resolution, FPS, playback/quiet/idle state, and CPU temperature/load when available. It retains 30 local calendar days in a small SQLite database under the state directory. No audio, artist or track names, microphone names, network addresses or credentials are included. Uploading is not enabled.

```bash
~/.local/bin/fidelity performance
~/.local/bin/fidelity performance --days 7
~/.local/bin/fidelity performance --days 7 --json > fidelity-performance.json
```

Use the JSON export to compare days or share a report manually. Each row groups the same version, visual, resolution, and playback state. Reports show median FPS, 10th-percentile FPS, the percentage of sampled FPS below 25 on the Pi (50 on desktop), and flag groups with at least five samples and 20% or more slow samples. Idle, demo, benchmark, transition, hidden-window and warm-up/no-render samples do not count as slow frames. A sampled reading is not a precise measurement of elapsed listening time, frame-by-frame stutter or uptime; an absent browser produces no samples. Daily review should prioritize repeated slow playback observations before changing auto quality. No changes to visual quality are applied by the logger.

### Recovery and optional Pi settings

**Restart and update** with `~/.local/bin/fidelity restart`. This checks for a release and starts it immediately, even during a record. Desktop autostart does the same after a Pi reboot. Each startup fetch has an eight-second timeout. If the network is unavailable, the installed version starts and the timer retries later. Background updates still wait for the music to stop.

Run `~/.local/bin/fidelity status` to check HDMI detection and recent page activity. Reconnect the TV and select its input. The minute timer checks for a display returning after a disconnect and retries a stalled, previously working kiosk twice. It cannot repair a cable or force an undetected TV online. A lost microphone retries automatically. If Git reports a locked shallow-fetch cache, the updater tries a fresh separate cache and leaves the old one untouched. Four recovery slots bound disk growth; if exhausted, inspect the retained caches after stopping updates. For empty installed files, repeat the installer above. It checks the release and rebuilds the launcher and service files.

**Boot logo** is optional. On a desktop Pi using Plymouth with the script plugin and splash enabled, run the following after the update. The theme changes the system splash and rebuilds the initramfs. The desktop may still appear briefly before Chromium opens. Keep power connected until the command finishes.

```bash
sudo bash ~/.local/share/fidelity/current/pi/splash.sh install
```

To restore the previous theme, run `sudo bash ~/.local/share/fidelity/current/pi/splash.sh restore` before uninstalling.

**Power controls** are disabled by default. On a trusted home network, run `touch ~/.local/share/fidelity/state/allow-phone-power` to let all paired phones restart or shut down the entire Pi. The TV remote tab asks for confirmation. This uses the system's existing permissions. If the OS declines, use SSH. To turn it off, remove the marker with `rm -f ~/.local/share/fidelity/state/allow-phone-power`.

### Visual Engine 2.0

**Amplifier**, **Oscilloscope**, and **Liquid Light** join the existing visuals. The first two use cached 2D graphics and the microphone signal; Liquid Light is a single-pass WebGL shader. Existing **Acid** already runs Butterchurn/MilkDrop. The on-Pi visual benchmark remembers which Acid presets underperform and skips them automatically at minimum resolution unless a visual is manually selected.

See [Visual Engine design and plugin guide](docs/VISUAL-ENGINE.md) for the shared audio feature interface, explicit local-only visual packs, Pi profiling, and the hybrid microphone-versus-precomputed-timeline approach. Cantrip, Hydra, CAVA and Meyda are research candidates, **not** bundled Pi dependencies.

## Run it in a container

For any computer with a browser and a microphone. [`compose.yaml`](compose.yaml) has everything:

```bash
docker compose up -d
```

To use a phone as a remote, set `FIDELITY_ADDRESS` to the computer's address and let port 8799 through its firewall.

Then open <http://localhost:8798> **on that same computer**. Browsers only allow the microphone on `localhost` or over https, so to open it from another device, put it behind a reverse proxy with https and set `FIDELITY_NAMES` to its address. The microphone used is always the one on the device showing the page.

A container has no TV remote support; use a phone or a keyboard. Your own covers go in `/data/covers`.

## Naming records

The first time you play something, Fidelity asks whether it may name your records. If you say yes, it sends clips of up to 10 seconds to Shazam: the first after about three seconds of music, a second, non-overlapping clip to confirm each new track or replay, then occasional checks to keep its place. Matching recording IDs and plausible offset progression are required where available; even a remembered record needs confirmation. Network failures back off automatically, and a stalled recognition worker is restarted. Clips are never saved. Say no, and nothing about the music leaves your house; you can choose the cover yourself.

A predicted next track can appear immediately, but it is shown as checking in Details until fresh recognition agrees. An ambiguous or stale answer cannot qualify a listen.

### Listening history

Turn **Listening history** on in the TV menu to keep play counts privately on your Pi (off by default, and requires record naming). The counter credits audible listening after confirmation, not the position reported by Shazam. A play qualifies at half the known track length or four minutes, whichever is shorter; if the length is unknown, it requires four minutes. Silence, unconfirmed guesses and missed verification checks do not accrue time. A resumed track and retried saves are deduplicated; interrupted or very late recognition may conservatively undercount. No demo playback is counted.

```bash
fidelity plays --days 7
fidelity plays --days 30 --json
```

Counts are stored in the persistent local `state/listening.sqlite3` database, with summaries for tracks, artists and albums. Confirmed recognition metadata is also cached locally when naming is enabled (even if play counts are off), without retaining audio, offsets or fingerprints. This speeds metadata recovery, but is not an offline Shazam replacement; identifying a new clip still needs the provider. No external scrobbling service is required.

If it picks the wrong album, choose another in the menu. Fidelity remembers that choice for the song even after you play a different release containing it.

**Side A?** indicates an estimate. A stop near the end of a track followed within four minutes by the next track on the same album can suggest a flip. To correct it, use **Side starts here** during the first song of a side and choose the letter with Left or Right. Marks stay in the TV browser for that album. Pressings with the same catalogue ID share marks.

Recognition uses [ShazamIO](https://github.com/shazamio/ShazamIO), which isn't made or approved by Shazam or Apple and may stop working. Track lists and covers come from Apple's public catalogue, and lyrics from [LRCLIB](https://lrclib.net).

To remove it, run `fidelity uninstall`. Your covers stay.

## Try it on your computer

```bash
git clone https://github.com/Northcoded/fidelity
cd fidelity
./dev demo
```

## More

- [Working on Fidelity](docs/DEVELOPMENT.md)
- [Visual identity and experience specification](docs/VISUAL-IDENTITY.md)
- [Development backlog](BACKLOG.md)

Fidelity includes [Butterchurn](https://github.com/jberg/butterchurn) (MIT), [QR Code Generator](https://github.com/kazuhikoarase/qrcode-generator) (MIT) and the Archivo, Doto, Fraunces, Newsreader, Shrikhand and Anton typefaces (OFL). Their licences are beside them in `app/`.

---

<p align="center">
  <a href="https://github.com/northcoded">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/northcoded/brand/main/logos/northcoded-light.svg">
      <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/northcoded/brand/main/logos/northcoded-dark.svg">
      <img src="https://raw.githubusercontent.com/northcoded/brand/main/logos/northcoded.png" width="200" alt="Made by northcoded">
    </picture>
  </a>
  <br>
  Making your homelab feel like home.
  <br>
  <a href="https://github.com/northcoded?tab=repositories">Explore more northcoded projects</a>
</p>


### Private MilkDrop packs

A Pi with no saved scene starts in Feedback. Your existing scene choice takes priority.
Acid still runs Butterchurn. New artwork changes its tint at the next preset switch.

On a development computer, run these commands from the repo root.

```sh
python3 tools/import_presets.py pack.zip private --candidates 48
scp private/feedback.json nick@fidelity.local:.local/share/fidelity/state/
```

The catalog records each source path, the suggested route and any static approximation.
Feedback uses wave mode, scale, zoom, rotation and decay. It keeps Fidelity's artwork
colours and omits equations, custom geometry, textures and shaders. The starter file
contains up to 16 distinct settings. You can select up to 32 profiles from the catalog.
The shader route needs manual review. The Acid shortlist favours small shader-free
files, including ones that also work as Feedback approximations.

Optional offline conversion requires Node and a trusted archive. **Treat Acid JSON
as executable code.** Review the output before installing it. Keep private packs
outside the repository. Conversion alone does not verify rendering or speed.

```sh
npm install --prefix private --ignore-scripts milkdrop-preset-converter@0.1.2
NODE_PATH="$PWD/private/node_modules" node tools/convert.cjs <private/candidates.jsonl >private/acid.json
# After review
scp private/acid.json nick@fidelity.local:.local/share/fidelity/state/
ssh nick@fidelity.local 'systemctl --user restart fidelity-tv.service'
```

Restart the TV service after either install. Each optional file must fit in 512,000 bytes.
Acid accepts up to 48 extra presets. Back up existing files before replacing them.
Remove those files and restart to go back to built-ins. Check frame rates during
music with `~/.local/bin/fidelity status` on the Pi.

### Try projectM

On the TV open **Settings → Visuals → Set → projectM**. Left and right
outside the menu switch presets. Pick a preset, choose Hold or a rotation
interval, and adjust Visual sensitivity without changing microphone levels.
The TV remembers the current collection, preset position and interval. Select Feedback or Originals to leave.

The first selection needs internet access. Fidelity fetches the pinned
[Koel projectM WebAssembly wrapper](https://github.com/koel/projectm-wasm)
1.0.0 from npm, verifies its SHA-256 and caches it in the state directory.
The wrapper bundles [projectM](https://github.com/projectM-visualizer/projectm)
4.1.8 under LGPL-2.1. Its license is available at `/projectm/LICENSE`.
Rendering uses WebGL 2 and the existing listener. Check frame rates with
`~/.local/bin/fidelity status` during music. Performance varies by preset.

For a large private pack like Cream of the Crop, copy the original ZIP
from its folder on your computer. The server reads the ZIP directly.
Back up an existing projectm.zip first if you want to keep it.

```sh
scp Isosceles_CreamOfTheCrop_MilkdropPresetsPack.zip nick@fidelity.local:.local/share/fidelity/state/projectm.zip.new &&
ssh nick@fidelity.local 'cd ~/.local/share/fidelity/state && mv projectm.zip.new projectm.zip && systemctl --user restart fidelity-web fidelity-tv'
```

**Cycle through** offers All presets, ZIP only, Local and each ZIP category.
**Change every** offers 10, 20 or 30 seconds, 1 minute or Hold. The sequence
wraps at the end. Timing is independent of the Director and speed ratings.
The server indexes up to 20,000 .milk members up to 512,000 bytes each.
Only category counts and the selected preset are requested. Use trusted packs.
Restart both services after replacing the archive.

**Pi crash recovery.** Preset changes are coalesced (at least 750 ms apart),
and the kiosk writes the incoming and previous preset identities to local state
before entering WASM. If Chromium exits unexpectedly, loses its graphics context,
or the watchdog detects a stalled page, the active preset is marked *suspect* and
skipped by its content hash on subsequent rotations. This does not prove the
preset caused the crash. Two recorded failures within 10 minutes pause projectM
for 30 minutes and use the lightweight VU fallback when projectM is selected.
Ordinary stops, scene changes and requested restarts do not mark suspects.

The separate 15-second TV watchdog can recover a failed systemd unit or a silent
kiosk (45-second timeout, at most two watchdog restarts until a fresh report).
Systemd also limits rapid service starts to four per 90 seconds. The watchdog
does not start a deliberately stopped service or a kiosk without a display.
The updater still manages release rollback independently.

```sh
~/.local/bin/fidelity status
~/.local/bin/fidelity projectm          # local flight recorder and suspect history
~/.local/bin/fidelity projectm --reset  # retry suspect presets / end cooldown
~/.local/bin/fidelity doctor            # display, GPU, temperature and frame timing
```

The recorder keeps at most 256 suspect identities and 20 fault reports locally.
Its WASM heap metric is not GPU memory. If the Pi reports a V3D hang or an HDMI
4K clock warning, try setting the desktop display to 1920×1080 at 60 Hz using
the Pi's display settings, then compare stability before changing boot settings.
Adaptive visual resolution is separate from the physical HDMI output mode.
No OS settings are changed by Fidelity's recovery mechanism. A kernel-level
GPU fault may still need a reboot; watchdog recovery is not a driver fix.


**Responsive controls and renderer isolation.** On supported Chromium versions,
projectM uses a dedicated OffscreenCanvas worker by default. Preset compilation,
WASM state and visual frame submission run off the UI thread. The existing
listener sends a single 512-sample waveform at a time, not an accumulating
queue. TV and phone controls stay on the main thread. While a menu is open,
visual rendering is capped at approximately 15 fps (the interface keeps its
own refresh cadence); normal quality resumes when the menu closes. Choose
**Settings → Visuals → Render engine → Main thread** for compatibility. If
the worker cannot initialize, Fidelity automatically switches to that mode.
This isolates CPU work, not the shared physical GPU: a V3D driver hang can
still affect both renderers.

**Per-preset profiler.** The TV records rolling frame intervals, CPU submission
time, optional GPU elapsed time, preset switching latency, and WASM heap size.
The local SQLite history retains up to 20,000 preset/renderer/resolution
combinations, excluding menu and idle measurements. GPU queries run
asynchronously and are discarded on disjoint events; unavailable GPU timing
is shown as unavailable, rather than guessed from CPU time. Heap growth is
not a measurement of GPU VRAM. Remote-to-next-animation-frame latency is a
UI scheduling proxy, not end-to-end input-to-photon latency.

```sh
~/.local/bin/fidelity gpu
~/.local/bin/fidelity gpu --sort gpu_p95
~/.local/bin/fidelity gpu --sort switch_ms
~/.local/bin/fidelity gpu --json
```

**Optional native projectM experiment.** A separate SDL2/libprojectM 4
benchmark compares native OpenGL against Fidelity's normal and dedicated-worker
WebAssembly renderers using the same ZIP preset, 512 silent mono samples per
rendered frame, resolution, frame cap, and two-second warmup. This is a
synthetic rendering comparison, not a full music, microphone, or TV UI
benchmark; shader behavior and graphics drivers can differ. No native
renderer is installed or activated by automatic updates. Start with a
known-safe preset; the benchmark refuses quarantined presets and stops on
the first failed run. A driver failure can still require a reboot.

On the Pi, keep the desktop and Fidelity server running. Stop the TV kiosk
before each test to avoid competing GPU workloads, then start it afterward:

```sh
systemctl --user stop fidelity-tv
~/.local/bin/fidelity projectm-bench --engine worker --index 0 --height 540 --seconds 15
~/.local/bin/fidelity projectm-bench --engine main --index 0 --height 540 --seconds 15
systemctl --user start fidelity-tv
```

The index is zero-based in the server's ZIP-only catalog. Use the same
index/height/fps for all runs (30 fps by default, or `--fps 60` for a higher
cap). Results include FPS, frame p95, CPU/GPU timing when supported, time to
first frame and renderer name. The last run is saved at
`~/.local/share/fidelity/state/projectm-bench-last.json`.

For native comparisons, install SDL2 development dependencies and build
[libprojectM v4.1.8](https://github.com/projectM-visualizer/projectm/tree/v4.1.8)
into a separate local prefix. For Pi 4, try the OpenGL ES 3 build first if
desktop OpenGL 3.3 is unavailable. These are optional development tools,
not requirements for the normal kiosk:

```sh
sudo apt install build-essential cmake pkg-config libsdl2-dev libgl1-mesa-dev libgles2-mesa-dev libegl1-mesa-dev git
git clone --depth 1 --branch v4.1.8 --recurse-submodules https://github.com/projectM-visualizer/projectm.git ~/projectm-benchmark-src
cmake -S ~/projectm-benchmark-src -B ~/projectm-benchmark-build \
  -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX="$HOME/.local/projectm-bench" \
  -DCMAKE_INSTALL_LIBDIR=lib -DENABLE_SYSTEM_PROJECTM_EVAL=OFF \
  -DENABLE_SYSTEM_GLM=OFF -DENABLE_PLAYLIST=OFF -DENABLE_SDL_UI=OFF \
  -DBUILD_TESTING=OFF -DENABLE_INSTALL=ON -DENABLE_GLES=ON
cmake --build ~/projectm-benchmark-build -j2
cmake --install ~/projectm-benchmark-build
export PKG_CONFIG_PATH="$HOME/.local/projectm-bench/lib/pkgconfig:${PKG_CONFIG_PATH:-}"
export LD_LIBRARY_PATH="$HOME/.local/projectm-bench/lib:${LD_LIBRARY_PATH:-}"
systemctl --user stop fidelity-tv
~/.local/bin/fidelity projectm-bench --engine all --gles --index 0 --height 540 --seconds 15
systemctl --user start fidelity-tv
```

For a desktop GL build, use `-DENABLE_GLES=OFF` and omit `--gles`.
The native GLES prototype does not yet report GPU elapsed-time queries.
The CLI can also use an already-built native runner via `--native-binary`.
The benchmark does not change system configuration or install the renderer
as a service.

#### Preparing and classifying presets

The browser keeps one upcoming preset in memory (including its identity hash)
while the current preset is still rendering. Repeated navigation reuses that
entry or cancels it. This removes ZIP-read/network/hash work from the normal
rotation boundary; it does **not** precompile GL shaders or allocate a second
GPU context. The pinned WASM wrapper compiles during load, so expensive shaders
can still pause visible motion. The native experiment can test libprojectM's
one-second soft blend; it renders both presets briefly, so test known-safe
presets on the Pi before using this as the default.

```sh
~/.local/bin/fidelity presets --scan
~/.local/bin/fidelity presets
~/.local/bin/fidelity presets --json > ~/fidelity-preset-catalog.json
```

The low-priority scan reads up to 20,000 private ZIP entries, never renders
a shader, and atomically builds a local SQLite catalog. Labels describe
observable preset structure (custom shaders, shapes, waveform, texture or
per-pixel equations). Complexity is an estimate, **not** a measured GPU cost.
The report joins live profiler results by content hash, renderer and
resolution, and names quarantined presets separately. A preset without
measurements is untested, not proven safe. Rescan when the ZIP changes;
perform the initial scan when Fidelity is idle.

#### Independent capture (opt-in Pi experiment)

```sh
~/.local/bin/fidelity audio --enable
~/.local/bin/fidelity audio
~/.local/bin/fidelity restart
```

The separate systemd user service opens the default PipeWire recording source,
keeps twelve seconds of PCM in RAM, and serves bounded audio chunks via an
owner-only Unix socket. The kiosk uses this stream when available, otherwise
falls back to its existing browser microphone. The same listener, recording
naming, album follower and remote UI are retained. The service keeps capturing
when Chromium exits, or even when the TV kiosk is intentionally stopped,
until explicitly disabled. No clips are written to disk. When the kiosk
heartbeat is absent for 15 seconds, the service attempts Shazam recognition
only if the existing permission is enabled, gated by room level, with two
matching clips required. The result is visible in `fidelity audio` and does
not automatically create listening history or overwrite the browser's
confirmed track. This experimental background path still needs on-device
testing for music/noise discrimination. The existing browser continues to
own its live recognition while its heartbeat is healthy.

```sh
~/.local/bin/fidelity audio --disable
~/.local/bin/fidelity restart
```

#### Native live rendering and external textures

Once the existing native benchmark build is installed (see above), enable the
independent audio service and stop the kiosk. Try a known-safe ZIP preset:

```sh
systemctl --user stop fidelity-tv
~/.local/bin/fidelity projectm-bench --engine native --gles --live --textures --index 0 --height 540 --seconds 30
systemctl --user start fidelity-tv
```

If the library was built for desktop GL, omit `--gles`. To measure a soft
transition, add `--next-index 1` (choose two known-safe indices). The harness
reads the next preset before creating the graphics context and reports the
time spent submitting the switch. These native-only feature tests aren't fair
comparisons to the silent WASM benchmark; run `--engine all` without these flags
for that comparison. The test window is finite, not a replacement for the
production kiosk. No Chromium process is needed for its visualization.

The native texture search path can use entries under a ZIP `Textures/`
directory plus optional owner files in
`~/.local/share/fidelity/state/projectm-textures/`. Files are staged in a
temporary directory (no archive paths extracted), limited to 96 PNG/JPEG/BMP
images, 4 MiB per image, 2048 pixels per axis, 24 MiB compressed and 64 MiB
estimated RGBA+mipmap input budget. The budget is **not a guarantee of total
GPU memory**: libprojectM also uses internal render/feedback textures and may
allocate decode buffers. Images over budget are skipped; local filenames win
collisions, and referenced ZIP images have priority. The existing WASM wrapper
does not expose libprojectM's texture search path API, so browser texture
support is not enabled by this change.

#### HDMI / TV needs unplugging after reboot

If a release rolls back before producing a TV heartbeat, the previous kiosk
unit may still be in use. After updating to a release containing this command,
stop any temporary test unit and run the installed release's repair directly:

```sh
systemctl --user stop fidelity-tv
~/.local/bin/fidelity update
python3 ~/.local/share/fidelity/current/pi/fidelity.py repair-kiosk --safe
```

This regenerates service definitions without requiring a successful TV
heartbeat first, starts Chromium with GPU acceleration disabled and selects
the VU meter. It never edits the HDMI boot configuration. New unproven
releases also begin on VU (without automatically running the visual benchmark)
even when launched by a legacy updater. Once the TV is stable, restore normal
GPU acceleration with `fidelity repair-kiosk --normal` and explicitly choose a
visual. Safe mode persists until turned off; the trial scene does not overwrite
your saved choice.

Capture diagnostics while the TV is black, before reconnecting HDMI:

```sh
~/.local/bin/fidelity display
~/.local/bin/fidelity status
~/.local/bin/fidelity display --wake
```

At kiosk startup or on explicit `--wake`, Fidelity can ask a Wayland
compositor with `wlr-randr` to enable a single physically connected output
with a readable EDID and modes when the compositor reports it disabled.
It does not power-cycle a working connector or force display modes. If KMS
reports disconnected or EDID 0 bytes, the problem is lower than Chromium.
Compare the same output after replugging. On a Pi 4 with full KMS a known
supported 1080p60 output can be forced using
`video=HDMI-A-1:1920x1080@60D` on the **existing single line** in
`/boot/firmware/cmdline.txt` (use the actual HDMI-A port, remove conflicting
video= settings for that port, and back up the file first). This is an
operator decision, not an automatic Fidelity change. See Raspberry Pi's
[KMS HDMI troubleshooting guide](https://pip.raspberrypi.com/categories/685-app-notes-guides-whitepapers/documents/RP-004341-WP/Troubleshooting-KMS-HDMI-output.pdf).
If the screen remains black, restore the backup over SSH; an EDID override
may need a good EDID captured while the TV is connected and working.



Four original presets are built in. To test your own trusted MilkDrop files,
copy a small selection to the Pi and restart the TV service.

```sh
ssh nick@fidelity.local 'mkdir -p ~/.local/share/fidelity/state/projectm'
scp ./*.milk nick@fidelity.local:.local/share/fidelity/state/projectm/
ssh nick@fidelity.local 'systemctl --user restart fidelity-tv.service'
```

The loose folder loads up to 32 files in filename order, 64 KiB each. External
textures are unsupported. Presets with custom shaders may render differently
or fail. Remove the offending file and restart if necessary.

