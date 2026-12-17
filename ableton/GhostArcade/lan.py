# Signed datagrams for the Ghost Arcade bridge over a network (LAN mode).
# The same as electron/ableton-lan-auth.cjs in Ghost Arcade:
#
#   {"ga":1,"t":<ms since 1970>,"n":<nonce>,"b":"<the message as JSON>","s":"<hex HMAC-SHA256>"}
#
# The signature covers "ga1|t|n|b" with the key from config.json. A datagram
# more than 30 s from this clock, or one seen before, is dropped.
# Works on Live 10 (Python 2.7) through Live 12 (Python 3.11).

import binascii
import collections
import hashlib
import hmac
import json
import os
import time

VERSION = 1
WINDOW_MS = 30000
SEEN_LIMIT = 8192


def valid_key(key):
    try:
        return isinstance(key, ("".__class__, u"".__class__)) and len(key) == 64 and len(binascii.unhexlify(key)) == 32
    except Exception:
        return False


def _signature(key, t, n, body):
    text = "ga%d|%s|%s|%s" % (VERSION, _num(t), n, body)
    return hmac.new(binascii.unhexlify(key), text.encode("utf-8"), hashlib.sha256).hexdigest()


def _num(t):
    # Match JavaScript's number formatting for whole milliseconds.
    return "%d" % int(t) if float(t) == int(t) else repr(t)


def _same(a, b):
    if hasattr(hmac, "compare_digest"):
        return hmac.compare_digest(a, b)
    if len(a) != len(b):
        return False
    result = 0
    for x, y in zip(a, b):
        result |= ord(x) ^ ord(y)
    return result == 0


_counter = [0]


def seal(key, message, now=None):
    body = json.dumps(message, separators=(",", ":"))
    t = int(now if now is not None else time.time() * 1000)
    _counter[0] = (_counter[0] + 1) % 0x7FFFFFFF
    n = binascii.hexlify(os.urandom(6)).decode("ascii") + ("%x" % _counter[0])
    return json.dumps({"ga": VERSION, "t": t, "n": n, "b": body, "s": _signature(key, t, n, body)}, separators=(",", ":"))


class ReplayGuard(object):
    """Signatures seen in the last window, oldest first: each packet costs O(1) on Live's thread."""

    def __init__(self):
        self._seen = collections.OrderedDict()

    def first(self, sig, t, now):
        seen = self._seen
        # Forget the oldest: past the window, or past the limit.
        while seen:
            oldest = next(iter(seen))
            if len(seen) < SEEN_LIMIT and abs(now - seen[oldest]) <= WINDOW_MS:
                break
            seen.pop(oldest)
        if sig in seen:
            return False
        seen[sig] = t
        return True


def _finite_number(value):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return False
    return value == value and value not in (float("inf"), float("-inf"))


def _is_long(value):
    # Python 2's json gives big whole numbers as long.
    try:
        return isinstance(value, long)  # noqa: F821 (Python 2 only)
    except NameError:
        return False


def open_packet(key, text, guard=None, now=None):
    """(message, None) or (None, why it was dropped)."""
    try:
        packet = json.loads(text)
    except Exception:
        return None, "not JSON"
    if not isinstance(packet, dict) or packet.get("ga") != VERSION or "b" not in packet or "s" not in packet or "n" not in packet or "t" not in packet:
        return None, "unsigned"
    if not valid_key(key):
        return None, "no key"
    # A time that is not a number would throw in the signature.
    if not _finite_number(packet["t"]) and not _is_long(packet["t"]):
        return None, "bad time"
    expected = _signature(key, packet["t"], packet["n"], packet["b"])
    if not _same(str(packet["s"]), str(expected)):
        return None, "bad signature"
    now = now if now is not None else time.time() * 1000
    if abs(now - float(packet["t"])) > WINDOW_MS:
        return None, "stale"
    if guard is not None and not guard.first(packet["s"], packet["t"], now):
        return None, "replayed"
    try:
        return json.loads(packet["b"]), None
    except Exception:
        return None, "bad body"


def is_loopback(address):
    return address in ("127.0.0.1", "::1", "::ffff:127.0.0.1") or str(address).startswith("127.")


def load_config(folder):
    """config.json beside the script, cleaned; None when there is none (one computer, loopback)."""
    try:
        with open(os.path.join(folder, "config.json")) as handle:
            raw = json.load(handle)
    except Exception:
        return None
    if not isinstance(raw, dict) or not valid_key(raw.get("key")) or not raw.get("app_host"):
        return None

    def port(value, fallback):
        try:
            value = int(value)
            return value if 0 < value < 65536 else fallback
        except Exception:
            return fallback

    return {
        "app_host": str(raw.get("app_host")),
        "app_port": port(raw.get("app_port"), 11050),
        "bind_host": str(raw.get("bind_host") or "0.0.0.0"),
        "script_port": port(raw.get("script_port"), 11051),
        "key": str(raw.get("key")),
        "pairing_code": str(raw.get("pairing_code") or "")[:12],
    }
