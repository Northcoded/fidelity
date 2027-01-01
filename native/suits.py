"""Which visual suits a song? By its kind of music, by how fast it is if that's known, and by what was on before: not the same
one all evening. The same song gets the same one if the rest is the same."""
import hashlib

KINDS = (  # what's in the name of a genre, and how well each visual goes with it
    (("electronic", "dance", "techno", "house", "trance", "dub", "psychedel", "prog", "hip-hop", "hip hop", "rap", "disco", "funk", "industrial"), {"milk": 3, "liquid": 2, "ridges": 2.6, "lamp": 0.5}),
    (("ambient", "jazz", "classical", "folk", "singer", "blues", "soul", "r&b", "acoustic", "new age", "easy", "vocal", "bossa", "soundtrack"), {"milk": 0, "liquid": 1.5, "ridges": 1.6, "lamp": 3}),
)
OTHERS = {"milk": 2, "liquid": 2, "ridges": 2.4, "lamp": 1.2}


def suits(song, genre="", bpm=None, before=(), without=()):
    """One of build, lamp, liquid, ridges and milk. before: those of the songs before this one, the last one first."""
    genre = (genre or "").lower()
    fit = {"build": 2.4, **next((f for words, f in KINDS if any(w in genre for w in words)), OTHERS)}
    if bpm:
        while bpm >= 150:
            bpm /= 2
        while bpm < 70:
            bpm *= 2
        fit["lamp"] += 1 if bpm < 90 else -0.5 if bpm > 120 else 0
        fit["milk"] += 1 if bpm > 120 else -0.5 if bpm < 90 else 0
    for ago, visual in enumerate(before[:3]):
        fit[visual] = fit.get(visual, 0) - (3, 1.2, 0.5)[ago]
    dice = hashlib.sha1(f"{song['artist']}|{song['title']}".encode()).digest()
    return max((v for v in sorted(fit) if v not in without), key=lambda v: fit[v] + dice[sorted(fit).index(v)] / 255 * 0.8)
