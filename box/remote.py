"""The TV's own remote, heard through the HDMI cable (HDMI-CEC).

TV makers call it Anynet+, SimpLink, Bravia Sync, VIERA Link and so on, and it may need turning on in the TV's
settings. Fidelity announces itself as a player; while the TV shows it, the TV passes the remote's buttons along.
It can also switch the TV on when a record starts, and off again afterwards. It only wakes a TV that says it's off, and only
switches off one that it switched on.
Talks to the kernel directly (see linux/cec.h), so there is nothing to install.
"""
import errno
import fcntl
import glob
import os
import queue
import select
import struct
import time

G_PHYS_ADDR, S_LOG_ADDRS, TRANSMIT, RECEIVE, S_MODE = 0x80026101, 0xC05C6104, 0xC0386105, 0xC0386106, 0x40046109
INITIATOR_AND_FOLLOWER = 0x11
TV, EVERYONE = 0, 15
ACTIVE_SOURCE, REQUEST_ACTIVE_SOURCE, SET_STREAM_PATH, ROUTING_CHANGE = 0x82, 0x85, 0x86, 0x80
GIVE_POWER, REPORT_POWER, MENU_REQUEST, MENU_STATUS, GIVE_DECK, DECK_STATUS = 0x8F, 0x90, 0x8D, 0x8E, 0x1A, 0x1B
PRESSED, RELEASED, STANDBY, ABORT = 0x44, 0x45, 0x36, 0x00
IMAGE_VIEW_ON, GIVE_NAME, NAME, GIVE_MAKER, MAKER, GIVE_VERSION, VERSION = 0x04, 0x46, 0x47, 0x8C, 0x87, 0x9F, 0x9E
POWER = ("on", "off", "waking", "going off")
ASK_AGAIN = 30  # seconds between asking the TV whether it's on

KEYS = {
    0x00: "ok", 0x2B: "ok", 0x01: "up", 0x02: "down", 0x03: "left", 0x04: "right", 0x0D: "back",
    0x09: "menu", 0x0A: "menu", 0x0B: "menu", 0x10: "menu", 0x35: "info",
    0x51: "lyrics", 0x71: "lyrics",  # the subtitle button, and the blue one
    0x30: "right", 0x31: "left", 0x37: "right", 0x38: "left",
}  # fmt: skip


def log_addrs(count):
    """struct cec_log_addrs: one playback device called Fidelity, CEC 1.4, keys sent to us and not to the desktop."""
    fields = struct.pack("=4sHBBII15s", b"\xff" * 4, 0, 5, count, 0xFFFFFFFF, 0, b"Fidelity")
    return bytearray(fields + bytes([4, 0, 0, 0]) + bytes([3, 0, 0, 0]) + bytes([0x10, 0, 0, 0]) + bytes(48) + b"\0")


def pack(message):
    return bytearray(struct.pack("=QQIIII16s8s", 0, 0, len(message), 0, 0, 0, bytes(message), b""))


def unpack(raw):
    length = struct.unpack_from("=I", raw, 16)[0]
    return bytes(raw[32 : 32 + length])


class Conversation:
    """What to say back to the TV. Knows nothing about cables, so it can be tested."""

    def __init__(self, address, physical, send, press, status=None, now=time.time):
        self.address, self.physical, self.send, self.press, self.now = address, physical, send, press, now
        self.status = {} if status is None else status
        self.active = False
        self.wanted = self.force = None  # since when somebody wants the TV on, and whether it may take over
        self.waking, self.again, self.asked = None, [], -1e9
        self.status.setdefault("power", None)  # None: it doesn't say
        self.status.setdefault("woke", False)  # was it us who switched it on?

    def say(self, to, *body):
        return self.send(bytes([self.address << 4 | to, *body]))

    # ---------- on and off

    def on(self, force=False):
        """Wake the TV, if it's off. Whether it is, it has to say itself."""
        self.wanted, self.force = self.now(), force
        self.status["answer"] = None
        self.say(TV, GIVE_POWER)

    def off(self, force=False):
        """Only if it was us who switched it on, and it still shows us."""
        if not force and not (self.status["woke"] and self.active):
            self.status["answer"] = "left alone"
            return
        self.status.update(answer="off", woke=False)
        self.waking = self.wanted = None
        self.say(TV, STANDBY)
        self.asked = self.now() - ASK_AGAIN + 5

    def wake(self):
        self.wanted, self.waking = None, self.now()
        self.status.update(answer="waking", woke=True)
        self.say(TV, IMAGE_VIEW_ON)
        self.announce()
        self.again = [self.waking + s for s in (2, 5, 9)]  # one that is still starting forgets who asked

    def power(self, state):
        before, self.status["power"] = self.status["power"], state
        if self.wanted is not None:
            if state in ("off", "going off"):
                return self.wake()
            self.wanted = None
            if self.force and not self.active:
                return self.wake()
            self.status["answer"] = "already on" if self.active else "busy with something else"
        elif state == "on" and not self.waking:
            if before != "on":
                self.status["answer"] = None  # somebody switched it on by hand
        elif state == "on":
            self.status["answer"] = "woke"
            if not self.again:
                self.waking = None
        elif state == "off" and before != "off" and not self.waking:
            self.status["woke"], self.active = False, False

    def tick(self):
        now = self.now()
        if self.wanted is not None and now - self.wanted > 3:  # no answer. One that is fast asleep may still hear it
            self.wanted = None
            if self.status["power"] == "off" or self.force:
                self.wake()
            else:
                self.status["answer"] = "doesn't say whether it's on"
        if self.again and now >= self.again[0]:
            self.again.pop(0)
            self.say(TV, IMAGE_VIEW_ON)
            self.announce()
            self.say(TV, GIVE_POWER)
        if self.waking and now - self.waking > 25:
            if self.status["answer"] != "woke":
                self.status.update(answer="didn't wake", woke=False)
            self.waking = None
        if now - self.asked > ASK_AGAIN:
            self.asked = now
            if not self.say(TV, GIVE_POWER) and self.status["power"] == "on":
                self.status["power"] = None

    def look(self):
        for question in (GIVE_POWER, GIVE_NAME, GIVE_MAKER, GIVE_VERSION):
            self.say(TV, question)

    def somewhere_else(self):
        self.active, self.again, self.status["woke"] = False, [], False  # somebody is watching something: it's theirs now

    def announce(self):
        self.active = True
        self.say(EVERYONE, ACTIVE_SOURCE, *self.physical)
        self.say(TV, MENU_STATUS, 0)  # some TVs only pass buttons to a device with a "menu"

    def hear(self, message):
        if len(message) < 2:
            return
        sender, to, code, rest = message[0] >> 4, message[0] & 15, message[1], message[2:]
        if code == PRESSED and rest:
            if rest[0] in KEYS:
                self.press(KEYS[rest[0]])
        elif code == SET_STREAM_PATH:
            self.announce() if rest[:2] == self.physical else self.somewhere_else()
        elif code == ROUTING_CHANGE:
            self.announce() if rest[2:4] == self.physical else self.somewhere_else()
        elif code == ACTIVE_SOURCE:
            self.somewhere_else()
        elif code == REQUEST_ACTIVE_SOURCE:
            if self.active:
                self.say(EVERYONE, ACTIVE_SOURCE, *self.physical)
        elif code == REPORT_POWER and sender == TV and rest and rest[0] < 4:
            self.power(POWER[rest[0]])
        elif code == STANDBY and sender == TV:
            self.waking, self.again = None, []
            self.power("off")
        elif code == NAME and sender == TV:
            self.status["name"] = rest.decode("ascii", "replace").strip("\0 ")
        elif code == MAKER and sender == TV:
            self.status["maker"] = rest.hex()
        elif code == VERSION and sender == TV and rest:
            self.status["version"] = {4: "1.3a", 5: "1.4", 6: "2.0"}.get(rest[0], f"0x{rest[0]:02x}")
        elif code == GIVE_POWER:
            self.say(sender, REPORT_POWER, 0)
        elif code == MENU_REQUEST:
            self.say(sender, MENU_STATUS, 0)
        elif code == GIVE_DECK:
            self.say(sender, DECK_STATUS, 0x11)
        elif to != EVERYONE and code not in (RELEASED, STANDBY, ABORT, MENU_STATUS):
            self.say(sender, ABORT, code, 0)


def knock():
    """A TV that is fast asleep can take its whole HDMI port with it. Then only this gets through: wake up, from nobody."""
    heard = False
    for path in sorted(glob.glob("/dev/cec*")):
        try:
            fd = os.open(path, os.O_RDWR)
        except OSError:
            continue
        try:
            raw = pack(bytes([0xF0, IMAGE_VIEW_ON]))
            fcntl.ioctl(fd, TRANSMIT, raw)
            heard = heard or bool(raw[50] & 1)
        except OSError:
            pass
        os.close(fd)
    return heard


def connected():
    """The HDMI port with a screen on it."""
    for path in sorted(glob.glob("/dev/cec*")):
        try:
            fd = os.open(path, os.O_RDWR | os.O_NONBLOCK)
        except OSError:
            continue
        where = bytearray(2)
        try:
            fcntl.ioctl(fd, G_PHYS_ADDR, where)
            if where != b"\xff\xff":
                return fd, struct.unpack("=H", where)[0]
        except OSError:
            pass
        os.close(fd)
    return None, None


def attend(fd, physical, press, status, orders, wake):
    fcntl.ioctl(fd, S_MODE, struct.pack("=I", INITIATOR_AND_FOLLOWER))
    fcntl.ioctl(fd, S_LOG_ADDRS, log_addrs(0))
    given = log_addrs(1)
    os.set_blocking(fd, True)
    fcntl.ioctl(fd, S_LOG_ADDRS, given)
    os.set_blocking(fd, False)
    if given[0] >= 15:
        raise OSError(errno.EADDRNOTAVAIL, "the TV didn't accept another device")

    def send(message):
        try:
            os.set_blocking(fd, True)
            raw = pack(message)
            fcntl.ioctl(fd, TRANSMIT, raw)
            return bool(raw[50] & 1)  # was it heard?
        except OSError:
            return False  # a TV that is off doesn't answer
        finally:
            os.set_blocking(fd, False)

    def pressed(key):
        status["pressed"] = time.time()
        press(key)

    talk = Conversation(given[0], physical.to_bytes(2, "big"), send, pressed, status)
    status["state"] = "connected"
    if wake:  # this is why it came back
        talk.wake()
    # Is something else on the TV? If nobody answers, we are. This never switches the TV on.
    talk.say(EVERYONE, REQUEST_ACTIVE_SOURCE)
    asked, checked = None if wake else time.time(), time.time()
    while True:
        ready, _, _ = select.select([fd], [], [], 0.3)
        while not orders.empty():
            what, force = orders.get()
            {"on": lambda: talk.on(force), "off": lambda: talk.off(force), "look": talk.look}[what]()
        talk.tick()
        while ready:
            raw = pack(b"")
            try:
                fcntl.ioctl(fd, RECEIVE, raw)
            except BlockingIOError:
                break
            message = unpack(raw)
            if message[1:2] == bytes([ACTIVE_SOURCE]):
                asked = None
            talk.hear(message)
        if asked and time.time() - asked > 2:
            asked = None
            if not talk.active:
                talk.announce()
        if time.time() - checked > 5:  # the TV may have been unplugged or switched off at the wall
            checked, where = time.time(), bytearray(2)
            fcntl.ioctl(fd, G_PHYS_ADDR, where)
            if struct.unpack("=H", where)[0] != physical:
                return


def run(press, status, orders=None):
    """Keep listening for ever. status is a dict others can read, and orders has pairs: on, off or look, and whether to insist."""
    orders, wake = queue.Queue() if orders is None else orders, 0
    while True:
        fd, physical = connected()
        status["state"] = "no TV that shares its remote" if fd is None else "connecting"
        if fd is not None:
            try:
                attend(fd, physical, press, status, orders, time.time() - wake < 40)
            except OSError as problem:
                status["state"] = f"not working: {problem.strerror}"
            finally:
                os.close(fd)
        wake = 0 if fd is not None else wake
        if status.get("power") != "off":
            status["power"] = None
        for _ in range(10):  # a TV that isn't there may only be asleep
            while not orders.empty():
                what, force = orders.get()
                if what == "on" and (force or status.get("power") == "off"):
                    status["answer"] = "waking" if knock() else "not there"
                    wake = time.time()
                else:
                    status["answer"] = "not there"
            time.sleep(0.5)
            if wake:
                break
