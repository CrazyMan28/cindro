"""ActionCanon (E08.02) — the Python twin of core/src/ActionCanon.cpp.

canonical = RFC 8785 JSON Canonicalization Scheme of the action object;
action_hash = hex SHA-256 of the canonical UTF-8 bytes. Both languages must
reproduce every vector in core/tests/fixtures/action_canon_vectors.json, so an
approval the engine shows and the hash the daemon checks are the same bytes.
"""

from __future__ import annotations

import hashlib
import math

_ESC = {'"': '\\"', "\\": "\\\\", "\b": "\\b", "\f": "\\f", "\n": "\\n", "\r": "\\r", "\t": "\\t"}


def _string(s: str) -> str:
    out = ['"']
    for ch in s:
        if ch in _ESC:
            out.append(_ESC[ch])
        elif ord(ch) < 0x20:
            out.append("\\u%04x" % ord(ch))
        else:
            out.append(ch)
    out.append('"')
    return "".join(out)


def format_number(d: float) -> str:
    """ECMAScript Number.prototype.toString (shortest round-trip digits)."""
    if isinstance(d, bool):
        raise TypeError("bool is not a number")
    d = float(d)
    if math.isnan(d) or math.isinf(d):
        return "null"
    if d == 0:
        return "0"
    neg = d < 0
    r = repr(abs(d))  # Python repr is the shortest round-trip form
    if "e" in r:
        mant, e = r.split("e")
        exp10 = int(e)
    else:
        mant, exp10 = r, 0
    if "." in mant:
        ip, fp = mant.split(".")
    else:
        ip, fp = mant, ""
    if fp == "0":
        fp = ""
    digits = (ip + fp).lstrip("0")
    # position of the decimal point relative to the start of `digits`
    lead_zeros = len(ip + fp) - len((ip + fp).lstrip("0"))
    n = len(ip) - lead_zeros + exp10
    digits = digits.rstrip("0") or "0"
    k = len(digits)
    if k <= n <= 21:
        out = digits + "0" * (n - k)
    elif 0 < n <= 21:
        out = digits[:n] + "." + digits[n:]
    elif -6 < n <= 0:
        out = "0." + "0" * (-n) + digits
    else:
        e = n - 1
        out = (digits if k == 1 else digits[0] + "." + digits[1:]) + "e" + ("+" if e >= 0 else "-") + str(abs(e))
    return ("-" if neg else "") + out


def canonicalize(v) -> str:
    if v is None:
        return "null"
    if v is True:
        return "true"
    if v is False:
        return "false"
    if isinstance(v, (int, float)):
        return format_number(v)
    if isinstance(v, str):
        return _string(v)
    if isinstance(v, (list, tuple)):
        return "[" + ",".join(canonicalize(x) for x in v) + "]"
    if isinstance(v, dict):
        keys = sorted(v.keys(), key=lambda k: k.encode("utf-16-be"))
        return "{" + ",".join(_string(k) + ":" + canonicalize(v[k]) for k in keys) + "}"
    raise TypeError(f"not JSON: {type(v).__name__}")


def action_hash(v) -> str:
    return hashlib.sha256(canonicalize(v).encode("utf-8")).hexdigest()
