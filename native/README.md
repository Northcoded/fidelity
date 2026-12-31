# Fidelity, native

Fidelity on a Raspberry Pi 4 with no browser in between. It's being built up here, on the branch `native-first`, until it does
everything the web version does. The normal Fidelity doesn't use anything in this folder.

**What it has now:** four visuals (your cover, building itself out of grains, a lava lamp, Liquid, and the real projectM), naming records and following them,
the info card, lyrics, album correction, sides, listening counts, the menu, the TV's remote, phones as a remote, and the
clock when nothing is playing. **What it doesn't have yet:** the other visuals, changing visual by itself, and themes.

## Use it

On a Pi with 64-bit Raspberry Pi OS that already runs Fidelity, with the TV on, over SSH:

```bash
curl -fsSL https://raw.githubusercontent.com/Northcoded/fidelity/native-first/native/try.sh | bash            # until Ctrl+C
curl -fsSL https://raw.githubusercontent.com/Northcoded/fidelity/native-first/native/try.sh | bash -s stay    # until the Pi restarts
systemctl --user stop fidelity-native                                                                         # or choose Web version in its menu
python3 ~/.local/share/fidelity-native/app.py speed                                                           # how smoothly it runs
```

The same command fetches the newest version. When it stops, for whatever reason, the web version comes back. It's one
folder, `~/.local/share/fidelity-native`, and its settings are in `~/.local/share/fidelity/state/native.json`.

## What moves, and why

- **Grains** have a place and a speed that the graphics chip keeps for each of them, so they carry on, get pushed, and settle.
- **Drums, bass and melody** are told apart by how they look over time and pitch. The kick pushes, the snare snaps,
  the bass swells, and the melody stirs.
- **Drops.** When the bass goes missing and the rest carries on, the cover rises and strains; when it comes back, the cover
  bursts. *React to drops* in the menu turns it off. ([`src/drop.h`](src/drop.h), after Pulsr)
- **The lava lamp** has the cover's own colours. The bass warms the pool, the kick lights the bulb, and before a drop the wax
  crowds into one. ([`src/lamp.h`](src/lamp.h))
- **Real depth.** [`depth.py`](depth.py) works out what's near and far on a cover, on the Pi itself, once for each cover. The
  first time it fetches 140 MB (MiDaS 2.1 small and what it runs on) into `~/.local/share/fidelity/state/native-depth`. No
  cover leaves the Pi for this. Until it's done, light is near and dark is far.
- **Your own videos.** Put them in `~/fidelity-videos`, called `Artist - Title.mp4` (or mkv, webm, mov, m4v, avi). When that
  song is on, the video plays in the cover and its grains, or behind them, without its sound and in time with the record.
  *Video timing* in the menu moves it, and is remembered for each song. Needs `sudo apt install ffmpeg`.
- **Objects.** What's on a cover can become a real thing: the grains leave the cover, build it, turn with it, and go back.
  They're in `~/fidelity-objects`, called `Artist - Album.shape`. The back of one is a guess, so it never stands in for the cover.
  [`objects.py`](objects.py) has Tripo make them: for every record you add to your Discogs collection, and for any you pick with
  *Make 3D object* in the menu while it plays. `python3 ~/.local/share/fidelity-native/objects.py setup <your Discogs name>`
  asks for a Tripo API key and a Discogs token, once, and keeps them on the Pi in a file only you can read. It costs Tripo API
  credits, about 30 each, and stops at five a month unless you say another number after your name. Records you had already
  aren't sent. The cover goes to Tripo. Run `objects.py` with nothing after it to see how it stands. You can also make one by
  hand, from any model, with [`object.py`](object.py).
- **projectM** plays the four presets here, your own in `~/.local/share/fidelity/state/projectm/`, and a whole collection from
  `~/.local/share/fidelity/state/projectm.zip`. A new one comes on every minute. Ones that don't work are skipped from then on.

## How it's made

`src/` is one C++ program, `fidelity-native`, that listens and draws. [`app.py`](app.py) decides everything else and tells it
what to show. It uses Fidelity's own server for names, covers, lyrics and phones, so your records, corrections and
permissions are the same in both. Sound is never saved.

- `./build.sh` needs `g++ pkg-config libsdl2-dev libgles-dev`. `./app.py --any` runs it on any computer with Fidelity's server.
- `tests/compare.mjs`: it hears exactly what the web version hears. `tests/follow.mjs`: it follows a record exactly as the
  web version does. `tests/drop.py`: drops
  are heard, and only drops. `tests/parts.py`: each
  instrument is heard as itself. `tests/colours.py`: a cover's colours reach the screen untouched.
- GitHub builds the Pi's version on every push to `native-first`, with SDL built in, and puts it in the release
  [`native-trial`](https://github.com/Northcoded/fidelity/releases/tag/native-trial).

## Later

- **Music videos.** YouTube's own player, full screen, muted, and lined up with the record; native comes back when the song
  ends. Needs Chromium while a video is on, and a YouTube Data API key to find videos. Nothing may cover or change the
  player, and videos aren't downloaded. Sync: start from the song's position, let the remote nudge it, and remember that
  for each song, since videos have intros and other edits.
- More of Living Cover, then the shader visuals and the decks. Then an OS image around it.
