"""The TV's own remote, heard through the HDMI cable (HDMI-CEC).

TV makers call it Anynet+, SimpLink, Bravia Sync, VIERA Link and so on, and it may need turning on in the TV's
settings. Fidelity announces itself as a player; while the TV shows it, the TV passes the remote's buttons along.
Talks to the kernel directly (see linux/cec.h), so there is nothing to install.
"""
import errno
import fcntl
import glob
import os
import select
import struct
import time

G_PHYS_ADDR, S_LOG_ADDRS, TRANSMIT, RECEIVE, S_MODE = 0x80026101, 0xC05C6104, 0xC0386105, 0xC0386106, 0x40046109
INITIATOR_AND_FOLLOWER = 0x11
TV, EVERYONE = 0, 15
ACTIVE_SOURCE, REQUEST_ACTIVE_SOURCE, SET_STREAM_PATH, ROUTING_CHANGE = 0x82, 0x85, 0x86, 0x80
GIVE_POWER, REPORT_POWER, MENU_REQUEST, MENU_STATUS, GIVE_DECK, DECK_STATUS = 0x8F, 0x90, 0x8D, 0x8E, 0x1A, 0x1B
PRESSED, RELEASED, STANDBY, ABORT = 0x44, 0x45, 0x36, 0x00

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

    def __init__(self, address, physical, send, press):
        self.address, self.physical, self.send, self.press = address, physical, send, press
        self.active = False

    def say(self, to, *body):
        self.send(bytes([self.address << 4 | to, *body]))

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
            self.announce() if rest[:2] == self.physical else setattr(self, "active", False)
        elif code == ROUTING_CHANGE:
            self.announce() if rest[2:4] == self.physical else setattr(self, "active", False)
        elif code == ACTIVE_SOURCE:
            self.active = False  # something else is on the TV now
        elif code == REQUEST_ACTIVE_SOURCE:
            if self.active:
                self.say(EVERYONE, ACTIVE_SOURCE, *self.physical)
        elif code == GIVE_POWER:
            self.say(sender, REPORT_POWER, 0)
        elif code == MENU_REQUEST:
            self.say(sender, MENU_STATUS, 0)
        elif code == GIVE_DECK:
            self.say(sender, DECK_STATUS, 0x11)
        elif to != EVERYONE and code not in (RELEASED, STANDBY, ABORT, MENU_STATUS):
            self.say(sender, ABORT, code, 0)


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


def attend(fd, physical, press, status):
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
            fcntl.ioctl(fd, TRANSMIT, pack(message))
        except OSError:
            pass  # a TV that is off doesn't answer
        finally:
            os.set_blocking(fd, False)

    def pressed(key):
        status["pressed"] = time.time()
        press(key)

    talk = Conversation(given[0], physical.to_bytes(2, "big"), send, pressed)
    status["state"] = "connected"
    # Is something else on the TV? If nobody answers, we are. This never switches the TV on.
    talk.say(EVERYONE, REQUEST_ACTIVE_SOURCE)
    asked, checked = time.time(), time.time()
    while True:
        ready, _, _ = select.select([fd], [], [], 1)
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


def run(press, status):
    """Keep listening for ever. status is a dict others can read."""
    while True:
        fd, physical = connected()
        status["state"] = "no TV that shares its remote" if fd is None else "connecting"
        if fd is not None:
            try:
                attend(fd, physical, press, status)
            except OSError as problem:
                status["state"] = f"not working: {problem.strerror}"
            finally:
                os.close(fd)
        time.sleep(5)
