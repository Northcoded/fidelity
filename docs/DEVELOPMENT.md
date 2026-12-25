# Working on Fidelity

You need Python 3.9 or newer. There is nothing to install and no build step: the browser runs the files in `app/` as they are.

```bash
./dev              # run it here, with your microphone
./dev demo         # run it here, with a pretend record that has names and lyrics
./dev tv           # show your work on the TV as you save
./dev covers       # copy data/covers to the Pi
./dev check        # run the tests
```

The first time, tell it which Pi: `./dev tv pi@raspberrypi.local`. It remembers. If you're asked for a password each time you start, run `ssh-copy-id pi@raspberrypi.local` once.

`./dev tv` sends your working copy, committed or not. Stopping it with Ctrl+C puts the released version back. If your computer disappears without stopping it, the Pi goes back by itself after 12 hours.

## Covers

Put pictures in `data/covers` here, or `~/fidelity-covers` on the Pi, named `Artist - Album (Year).jpg`. They are never committed: this repository is public and the artwork isn't ours to publish.

## Releasing

Merge to `main`. Each Pi looks once a minute, unpacks the new version beside the old one, and the page changes over when the record ends. The page then has to report that it's running. If it reports an error, or the server won't start, or nothing appears within three minutes while the TV is on, the Pi goes back to the last version that worked and skips the bad one. Pushing a fix is all it takes to move forward again.

On the Pi, `fidelity status` shows what's running and what it hears. `fidelity logs`, `fidelity rollback` and `fidelity restart` do what they say.

## How it fits together

| | |
|---|---|
| `app/js/main.js` | The host. Runs one scene at a time, lowers its resolution if the hardware struggles, handles the remote |
| `app/js/listener.js` | Sound in; level, spectrum, beat and music-or-quiet out |
| `app/js/mic.js`, `demo.js` | Where the sound comes from |
| `app/js/palette.js` | Colours from a cover |
| `app/js/names.js` | Follows the record: when to ask what is playing, and what to believe |
| `app/js/lyrics.js`, `menu.js` | What their names say |
| `app/js/director.js` | Decides when the visual changes by itself, and to what |
| `app/js/scenes/` | The visuals that run on everything |
| `app/js/scenes/heavy/` | The ones that need a real graphics card. A Pi never downloads them |
| `app/js/scenes/heavy/living/` | The Living Cover set. One engine, `engine.js`, shows all its shapes, so they turn into each other. `surface.js` has the smooth ones, `blocks.js` those in pieces, `rise.js` hears verses and choruses, `words.js` puts lyrics in the photo |
| `app/js/themes.js` | A look for each kind of music: lettering, colour, pace, and which visuals suit it |
| `app/phone/` | The remote, as a page for phones. Each visual needs a 400 x 250 picture here, named after its id |
| `box/phones.py` | The phones' own server, the only part that answers to the network. Everything but the page itself needs the key in the code |
| `server.py` | Serves the app on localhost, here and on the Pi |
| `box/names.py`, `shazam.py` | Permission, and one answer per clip |
| `box/albums.py` | From a song to the right album, its cover and lyrics |
| `box/depth.py` | How far away everything on a cover is. Only the container brings the network for it |
| `box/remote.py` | The TV's remote, over HDMI-CEC |
| `pi/fidelity.py` | Installs, updates and rolls back |

## Adding a scene

Create `app/js/scenes/pulse.js`, then add it to the list in `scenes/index.js`:

```js
import { css } from "../palette.js";

export default {
  id: "pulse",
  name: "Pulse",
  height: 1080, // the resolution to start at; lowered to 720 or 540 if it can't keep up

  create({ canvas, signal, palette }) {
    const c = canvas.getContext("2d");
    return {
      frame(t, dt) {
        const { width, height } = canvas;
        c.fillStyle = "#0b0b09";
        c.fillRect(0, 0, width, height);
        c.fillStyle = css(palette.accent);
        c.beginPath();
        c.arc(width / 2, height / 2, height * (0.1 + 0.3 * signal.env(0).kick), 0, 7);
        c.fill();
      },
    };
  },
};
```

`create` receives `{ stage, canvas, signal, palette, record }`. The canvas always fills the screen, so draw relative to its size. For ordinary page elements, add them to `stage`, which is 1920 × 1080 on every screen.

A scene may also return `drop(record)`, called when the needle drops; `end()`, when the side ends; `settle(record)`, when it's opened while music is already playing; `track(title)`, when the next song on the record begins; and `dispose()`, to let go of anything it holds. While `busy()` returns true, lyrics stay out of its way. A scene that has `lyric(text)` gets the current line to show itself; if it only does so at times, `sings()` says whether this is one, and otherwise the line goes in the corner. `moment()` may return "up" or "down" once, as a song breaks open or falls back, and the director may change scenes on it. `options()` adds rows to the menu, as `[{ name, value, change(by) }]`.

Set `energy` between 0 (calm) and 1 (lively) so the director knows when the scene suits the music. Set `resizes: true` if the scene copes with its canvas changing size while it runs; otherwise it's started again when the host lowers the resolution.

`create()` also gets `rich`, true with a real graphics card, for showing more detail there; and `pace`, how fast the theme wants things to move.

## Pi or graphics card

A scene in `scenes/` must hold up on a Pi 4, and may do more when `rich` is true. A scene that can't belongs in `scenes/heavy/`, and in the `heavy` list in `scenes/index.js`. If `create()` throws, the host says why and stops offering that scene. Add `?strong` to the address to get the heavy ones on a computer that seems weak.

## Sets

A scene belongs to the set named in its `set`, or to the originals. Left, right and the director stay inside a set. Scenes that share an `engine` are one running thing: the host calls `run.become(scene.shape)` instead of starting again. `needs: { cover: true }` means the scene can't start before the record has a picture; until then the Record scene stands in. `needs: { depth: true }` leaves it out where the server can't read depth.

Living Cover shows a cover's colours exactly as they are. Music may move things, hide them or leave gaps, but never tint them; its materials are unlit apart from plain shade, there's no tone mapping, and on a dark cover it's the wall behind that gets the light.

To work on depth outside the container, build the network as the `Dockerfile` does, `pip install -r box/requirements-depth.txt`, and start with `FIDELITY_DEPTH=/path/to/depth.onnx ./dev`. `app/vendor/three.module.min.js` is Three.js 0.170, unchanged.

## Trying a pull request on the TV

Each pull request is published as `ghcr.io/northcoded/fidelity:try`. Use that tag instead of `latest`, and change back afterwards.

## Adding a theme

Add it to the list in `themes.js`. The first one whose `genre` matches wins, so put narrow ones above broad ones. Colours come from the cover; a theme only leans them. Fonts go in `app/fonts` with their licence.

## Keeping it fast

Pixels cost the most on a Pi 4, so avoid anything that covers the screen twice. A CSS blend or filter over a full-screen canvas does; put the same maths at the end of the shader, as `tinted()` in `acid.js` does. With a real graphics card the host draws as many lines as the screen has, up to 2160; a Pi gets the scene's own `height`. Add `?height=2160` to the address to try one. The host lowers the resolution only after six slow seconds in a row, and tries full size again with each new version. `fidelity status` shows the frame rate and height on the Pi.

`signal` is documented at the top of `listener.js`.
