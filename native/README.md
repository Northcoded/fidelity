# Fidelity, native

Fidelity on a Raspberry Pi 4 with no browser in between. It's being built up here, on the branch `native-first`, until it does
everything the web version does. The normal Fidelity doesn't use anything in this folder.

**What it has now:** two visuals (your cover, building itself out of grains, and Liquid), naming records and following them,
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

## How it's made

`src/` is one C++ program, `fidelity-native`, that listens and draws. [`app.py`](app.py) decides everything else and tells it
what to show. It uses Fidelity's own server for names, covers, lyrics and phones, so your records, corrections and
permissions are the same in both. Sound is never saved.

- `./build.sh` needs `g++ pkg-config libsdl2-dev libgles-dev`. `./app.py --any` runs it on any computer with Fidelity's server.
- `tests/compare.mjs`: it hears exactly what the web version hears. `tests/follow.mjs`: it follows a record exactly as the
  web version does. `tests/colours.py`: a cover's colours reach the screen untouched.
- GitHub builds the Pi's version on every push to `native-first`, with SDL built in, and puts it in the release
  [`native-trial`](https://github.com/Northcoded/fidelity/releases/tag/native-trial).

## Later

- **Music videos.** YouTube's own player, full screen, muted, and lined up with the record; native comes back when the song
  ends. Needs Chromium while a video is on, and a YouTube Data API key to find videos. Nothing may cover or change the
  player, and videos aren't downloaded. Sync: start from the song's position, let the remote nudge it, and remember that
  for each song, since videos have intros and other edits. Next to it, a folder of the owner's own video files, which can be
  blended with the cover, the grains and the glow.
- More of Living Cover, then the shader visuals, the real projectM, and the decks. Then an OS image around it.
