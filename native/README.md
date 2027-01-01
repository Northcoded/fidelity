# Fidelity, native

Fidelity on a Raspberry Pi 4 with no browser in between. This is what a 64-bit Pi shows. The browser version is for other computers.

**What it has now:** five visuals (your cover, building itself out of grains, a lava lamp, Liquid, Ridges, and the real projectM), naming records and following them,
the info card, lyrics, album correction, sides, listening counts, the menu, the TV's remote, phones as a remote, and the
clock when nothing is playing. **What it doesn't have yet:** the other visuals, changing visual by itself, and themes.

## How it gets to the TV

The normal installer puts it there (see the main README). GitHub builds the program for every version on `main`, in about three
minutes, and a Pi doesn't change to a version before its program is there. It changes over when the record ends. If a version
doesn't get a picture on the TV, the last good one comes back. If even that can't be kept going and Chromium is installed, the
browser version takes over until the next version.

```bash
~/.local/bin/fidelity status    # what is running, and how well
~/.local/bin/fidelity speed     # how fast each visual draws
~/.local/bin/fidelity logs      # what it says
```

Settings are in `~/.local/share/fidelity/state/native.json`. `./dev tv` shows changes to the Python here on the TV at once;
changes to `src/` have to be built by GitHub.

## What moves, and why

- **Grains** have a place and a speed that the graphics chip keeps for each of them, so they carry on, get pushed, and settle.
- **Drums, bass and melody** are told apart by how they look over time and pitch. The kick pushes, the snare snaps,
  the bass swells, and the melody stirs.
- **Only music counts.** Talk, a door or a fan shouldn't move anything. It listens for notes that are held, new ones that
  begin, a beat, and few gaps, and is usually sure in about three seconds. Bells, alarms, some vacuum
  cleaners and a TV with music on can still fool it. Clips only go to Shazam once it's sure, or at most once in ten minutes if it can't decide, for
  drums alone for example. *Only move to music*
  under Settings turns it off. ([`src/sure.h`](src/sure.h))
- **An evening.** The needle goes down, and what was there turns to dust. The dust gathers until the record has a name, and becomes
  its cover. Between songs the picture calms down. When a side ends it says which one is next, and after the last one the
  cover blows away. Going to another visual, the old one melts or crumbles. ([`src/melt.h`](src/melt.h))
- **It knows your records.** While a record plays that was named for sure, it learns what its songs sound like. The next time it
  names them by itself, in two or three seconds and without the internet, and knows the place in the song too. Shazam is only
  asked about what it doesn't know yet. What it keeps are numbers, pairs of notes and the time between them, and no sound: about
  130 KB a song, in `state/known`, and at most 120 MB. *Know my records* under Settings turns it off.
  ([`src/recall.h`](src/recall.h), [`known.py`](known.py))
- **One now-playing state.** The listener keeps the track, album, position, side and lyrics; changing visuals or restarting the drawing
  process does not change that listening session. The phone and `fidelity status` report the same track and the likely next track.
  Several confirmed songs in track-list order are stronger evidence of a compilation than any one track. Recent matches survive a
  short quiet gap, and a corroborated album can predict its next track after a gap while the microphone verifies it. A longer gap starts
  a new sequence. Different vinyl editions may still have different track lists.
- **Pick for me.** A record begins with its cover, and after that every song gets a visual that suits it, by its kind of music and
  how fast it is. One you choose yourself stays until the record is over. ([`suits.py`](suits.py))
- **TV timing.** A TV is late, and nobody knows how much. *Set timing by clapping* shows a ring that closes; you clap along, and the
  microphone hears how late that is. Lyrics, beats and videos then come that much sooner, and so do drums, when they're regular
  enough to be told in advance. ([`src/clap.h`](src/clap.h))
- **Lyrics.** They roll by in time, and the light runs over each line as it begins. The cover moves over to make room for them, and
  comes back when nobody sings for a while. Three dots count down a pause. LRCLIB times whole lines and not words, so that's
  how exact it is. ([`src/overlay.h`](src/overlay.h))
- **Lyrics in grains.** With *Your cover*, a song's big lines are written in grains of the cover, in its own colours: the one with
  the title in it, and what comes back, like a chorus. They're gone again with the next line. *Lyrics in grains* in Settings turns
  it off, and so does *Gentle* motion. ([`src/written.h`](src/written.h), [`src/big.h`](src/big.h))
- **Drops.** When the bass goes missing and the rest carries on, the cover rises and strains; when it comes back, the cover
  bursts. *React to drops* in the menu turns it off. ([`src/drop.h`](src/drop.h), after Pulsr)
- **Ridges** is the song as a range of mountains. Each ridge is a moment of it: notes are peaks at their own pitch, the bass is the
  hills under them, and a kick runs through the range as a wave. As lines, as solid mountains in the mist (*Ink*), or with *Two
  sides*: side A rolls away from you, and side B towards you. ([`src/ridges.h`](src/ridges.h))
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
  It plays along: a kick knocks lumps off its skin (what's under them stays whole, because on many covers it's a person), a snare
  wrings it, the bass fills it, and the melody lifts a ring of it off and carries it round, higher for higher notes.
  [`objects.py`](objects.py) has Tripo make them: for every record you add to your Discogs collection, and for any you pick with
  *Make 3D object* in the menu while it plays. `~/.local/bin/fidelity objects setup <your Discogs name>`
  asks for a Tripo API key and a Discogs token, once, and keeps them on the Pi in a file only you can read. It costs Tripo API
  credits, about 30 each, and stops at five a month unless you say another number after your name. Records you had already
  aren't sent. The cover goes to Tripo. `fidelity objects` shows how it stands. You can also make one by
  hand, from any model, with [`object.py`](object.py).
- **projectM** plays the four presets here, your own in `~/.local/share/fidelity/state/projectm/`, and a whole collection from
  `~/.local/share/fidelity/state/projectm.zip`. A new one comes on every minute. Ones that don't work are skipped from then on.
  It starts with one of the four, and has to run for 20 seconds before it gets any of the collection or is picked for a song. If it
  stops, `fidelity projectm` tells where, and `fidelity projectm test` tries it one step at a time.

## How it's made

`src/` is one C++ program, `fidelity-native`, that listens and draws. [`app.py`](app.py) decides everything else and tells it
what to show. It uses Fidelity's own server for names, covers, lyrics and phones, so your records, corrections and
permissions are the same in both. Sound is never saved.

- `./build.sh` needs `g++ pkg-config libsdl2-dev libgles-dev`. `./app.py --any` runs it on any computer with Fidelity's server.
- `tests/compare.mjs`: it hears exactly what the web version hears. `tests/follow.mjs`: it follows a record exactly as the
  web version does. `tests/drop.py`: drops
  are heard, and only drops. `tests/parts.py`: each
  instrument is heard as itself. `tests/colours.py`: a cover's colours reach the screen untouched.
- GitHub builds the Pi's version for every push to `main`, with SDL built in, and puts it in the release
  [`native-builds`](https://github.com/Northcoded/fidelity/releases/tag/native-builds).

## Later

- **Music videos.** YouTube's own player, full screen, muted, and lined up with the record; native comes back when the song
  ends. Needs Chromium while a video is on, and a YouTube Data API key to find videos. Nothing may cover or change the
  player, and videos aren't downloaded. Sync: start from the song's position, let the remote nudge it, and remember that
  for each song, since videos have intros and other edits.
- More of Living Cover, then the shader visuals and the decks. Then an OS image around it.
