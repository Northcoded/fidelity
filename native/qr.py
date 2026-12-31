"""The code a phone scans. A QR code of up to 106 letters, with a quarter of it to spare for dirt and glare (level M)."""
# For each size: how many check bytes a block has, and how long the blocks are.
SIZES = ((10, (16,)), (16, (28,)), (26, (44,)), (18, (32, 32)), (24, (43, 43)), (16, (27, 27, 27, 27)))


def field():
    exp, log, x = [0] * 512, [0] * 256, 1
    for i in range(255):
        exp[i] = exp[i + 255] = x
        log[x] = i
        x = x << 1 ^ (0x11D if x & 128 else 0)
    return exp, log


EXP, LOG = field()


def checks(data, n):
    by = [1]
    for i in range(n):  # the product of (x - 2^i)
        by = [a ^ (EXP[LOG[b] + i] if b else 0) for a, b in zip([*by, 0], [0, *by])]
    left = [*data, *[0] * n]
    for i in range(len(data)):
        if left[i]:
            for k, b in enumerate(by):
                left[i + k] ^= EXP[LOG[left[i]] + LOG[b]] if k else 0
    return left[len(data):]


def code(text):
    """Rows of True for dark."""
    data = text.encode()
    size = next((i for i, (_, blocks) in enumerate(SIZES) if len(data) + 2 <= sum(blocks)), None)
    if size is None:
        raise ValueError("Too long for a code")
    n, (extra, blocks) = 21 + 4 * size, SIZES[size]
    bits = "0100" + f"{len(data):08b}" + "".join(f"{b:08b}" for b in data) + "0000"
    room = sum(blocks)
    words = [int(bits[i:i + 8].ljust(8, "0"), 2) for i in range(0, len(bits), 8)][:room]
    words += [(0xEC, 0x11)[i % 2] for i in range(room - len(words))]
    parts, at = [], 0
    for length in blocks:
        parts.append(words[at:at + length])
        at += length
    ends = [checks(p, extra) for p in parts]
    stream = [p[i] for i in range(max(blocks)) for p in parts if i < len(p)] + [e[i] for i in range(extra) for e in ends]
    stream = [b >> k & 1 for b in stream for k in range(7, -1, -1)]

    grid = [[None] * n for _ in range(n)]
    for cy, cx in ((3, 3), (3, n - 4), (n - 4, 3)):
        for y in range(max(0, cy - 4), min(n, cy + 5)):
            for x in range(max(0, cx - 4), min(n, cx + 5)):
                grid[y][x] = max(abs(y - cy), abs(x - cx)) not in (2, 4)
    if size:
        c = n - 7
        for y in range(c - 2, c + 3):
            for x in range(c - 2, c + 3):
                grid[y][x] = max(abs(y - c), abs(x - c)) != 1
    for i in range(8, n - 8):
        grid[6][i] = grid[i][6] = i % 2 == 0
    kept = [(8, i) for i in (0, 1, 2, 3, 4, 5, 7, 8)] + [(i, 8) for i in (7, 5, 4, 3, 2, 1, 0)]
    twin = [(n - 1 - i, 8) for i in range(7)] + [(8, n - 8 + i) for i in range(8)]
    for y, x in kept + twin:
        grid[y][x] = False
    grid[n - 8][8] = True
    free, x, up = [], n - 1, True
    while x > 0:
        x -= x == 6
        for y in range(n - 1, -1, -1) if up else range(n):
            free += [(y, k) for k in (x, x - 1) if grid[y][k] is None]
        x, up = x - 2, not up

    best = None
    masks = (lambda y, x: (y + x) % 2, lambda y, x: y % 2, lambda y, x: x % 3, lambda y, x: (y + x) % 3, lambda y, x: (y // 2 + x // 3) % 2,
             lambda y, x: y * x % 2 + y * x % 3, lambda y, x: (y * x % 2 + y * x % 3) % 2, lambda y, x: ((y + x) % 2 + y * x % 3) % 2)
    for number, mask in enumerate(masks):
        g = [row[:] for row in grid]
        for i, (y, x) in enumerate(free):
            g[y][x] = bool(i < len(stream) and stream[i]) ^ (not mask(y, x))
        form = number  # level M is 00
        left = form << 10
        for k in range(14, 9, -1):
            left ^= (0x537 << k - 10) if left >> k & 1 else 0
        form = (form << 10 | left) ^ 0x5412
        for i, (a, b) in enumerate(zip(kept, twin)):
            g[a[0]][a[1]] = g[b[0]][b[1]] = bool(form >> 14 - i & 1)
        score = ugly(g)
        if best is None or score < best[0]:
            best = score, g
    return best[1]


def ugly(g):
    n, score = len(g), 0
    for lines in (g, list(zip(*g))):
        for row in lines:
            text = "".join("1" if v else "0" for v in row)
            run = 1
            for a, b in zip(text, text[1:] + "x"):
                if a == b:
                    run += 1
                else:
                    score += run - 2 if run >= 5 else 0
                    run = 1
            score += 40 * sum(text[i:i + 11] in ("10111010000", "00001011101") for i in range(n - 10))
    score += 3 * sum(g[y][x] == g[y][x + 1] == g[y + 1][x] == g[y + 1][x + 1] for y in range(n - 1) for x in range(n - 1))
    return score + 10 * int(abs(sum(map(sum, g)) * 20 / n / n - 10))
