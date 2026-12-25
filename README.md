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
| Back | Close the menu |

**Themes** give each kind of music its own lettering, pace and choice of visuals: jazz, soul, rock, electronic, hip-hop and acoustic. Fidelity picks one from the record, or you can choose in the menu. The colours always come from the cover.

**Living Cover** is a second set of visuals, made from nothing but the album's cover: it builds itself out of particles, opens up into a scene you travel through, and becomes a city, a planet or a tornado, in its own colours. Where it can, it puts the words of the song in the scene itself, behind whatever stands in front. It holds back in a verse and opens up in a chorus. Choose **Set** in the menu. Left and right then stay inside that set. How far away things in a photo are is worked out on your own computer, once per cover.

Living Cover and a few other visuals need a real graphics card, so a Pi doesn't show them.

**Your phone** can be a remote too. On the TV, choose **Phone remote** in the menu and scan the code. Pick visuals, mark favourites, or choose the right album from the couch. It works on your own network only, and only for phones that have scanned the code.

**Your TV's remote** works through the HDMI cable if the TV supports HDMI-CEC, which each maker names differently: Anynet+ (Samsung), SimpLink (LG), Bravia Sync (Sony), and so on. It may need turning on in the TV's settings. USB remotes and keyboards work too.

## Run it in a container

For any computer with a browser and a microphone. [`compose.yaml`](compose.yaml) has everything:

```bash
docker compose up -d
```

To use a phone as a remote, set `FIDELITY_ADDRESS` to the computer's address and let port 8799 through its firewall.

Then open <http://localhost:8798> **on that same computer**. Browsers only allow the microphone on `localhost` or over https, so to open it from another device, put it behind a reverse proxy with https and set `FIDELITY_NAMES` to its address. The microphone used is always the one on the device showing the page.

A container has no TV remote support; use a phone or a keyboard. Your own covers go in `/data/covers`.

## Naming records

The first time you play something, Fidelity asks whether it may name your records. If you say yes, it sends clips of up to 10 seconds to Shazam: two when the music starts, then one now and then to keep its place. Clips are never saved. Say no, and nothing about the music leaves your house; you can choose the cover yourself.

If it picks the wrong album, choose another in the menu. It remembers.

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

