# Fidelity, native: a trial

One program that listens and draws on a Raspberry Pi 4, with no browser in between. It's here to answer one question: is
it enough better than the web version to be worth moving to? The normal Fidelity doesn't use anything in this folder.

It has two visuals. **Your cover** builds itself out of grains, from the web version's Living Cover, made to suit a Pi.
**Liquid** uses the web version's own shader, so that the two can be compared fairly.

## Try it

On a Pi with 64-bit Raspberry Pi OS that already runs Fidelity, with the TV on, over SSH:

```bash
curl -fsSL https://raw.githubusercontent.com/Northcoded/fidelity/native-first/native/try.sh | bash
```

It takes the normal Fidelity off the TV, measures for about 45 seconds, and stays on until you press Ctrl+C there or Back
on the TV remote. Then the normal one comes back, whatever happened. Nothing is installed: it's one folder,
`~/.local/share/fidelity-native`. The figures are kept in `~/.local/share/fidelity/state/native-trial.json`.

Records are named by Fidelity's own server, and only if you allowed that. Sound is never saved.

## Work on it

`./build.sh` needs `g++ pkg-config libsdl2-dev libgles-dev`. The top of [`src/main.cpp`](src/main.cpp) says how to run it, also
without a screen. The tests are `tests/compare.mjs` (it hears exactly what the web version hears) and `tests/colours.py`
(the cover's colours reach the screen untouched).

GitHub builds the Pi's version on every push to `native-first`, with SDL built in, and puts it in the release
[`native-trial`](https://github.com/Northcoded/fidelity/releases/tag/native-trial).
