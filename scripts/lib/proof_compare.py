#!/usr/bin/env python3
"""Compare two output folders of scripts/ios-sim-proof.sh: the same set shot at two revisions.

  proof_compare.py <base-dir> <head-dir> [--stills FILE] [--tolerance N]
                   [--allow-new PREFIX,...] [--ignore PATTERN,...] [--json OUT]

Layout reports (`layout/**/<shot>.json`) are compared on stable fields only (see STABLE and
NOTES_IGNORE). Stills (`shots/**/<shot>.png`) are compared pixel for pixel: a pixel differs when any
channel differs by more than CHANNEL_DELTA; `--tolerance N` lets N such pixels through.

One line a difference: `DIFF <shot> <field>: <base> -> <head>`, then a summary line.
Exit 0 equal, 1 different, 2 a bad call or nothing paired (a run that judged nothing never passes).
Python 3.9, standard library only (PNG decoded with zlib).
"""
from __future__ import annotations

import argparse
import fnmatch
import json
import os
import struct
import sys
import zlib
from typing import Any, Dict, List, Optional, Tuple

# Top-level report fields held equal. Everything else in a report is a clock, a counter or a run's own
# measurement: `t` (ms since launch), `writes` (report write count), `fps` (screen refresh, not layout),
# `rowInits` / `counts` / `transcriptAtBottom` (timing of what streamed in).
STABLE = ("window", "screen", "scale", "hSize", "vSize", "idiom", "orientation", "pose", "classified",
          "hinge", "safeArea")
# `route` keeps tab, depth and segment. `route.thread` is dropped: a thread's id is made by the run
# (an environment id, a minted key), so only whether a thread is on screen is compared.
ROUTE_KEYS = ("tab", "depth", "segment")
# Notes (`notes.<key>`) a view leaves that change between two runs of one build: clocks, counters, ids,
# and the state of a live stream. Found by reading LayoutProbe.swift's callers and the values across
# the 138 reports of the 2026-11-28 baselines (each value set listed in the proof-tools report).
NOTES_IGNORE = (
    "t", "writes", "fps", "rowInits.*",
    "bornOpenedAt",   # ms the first rows were born after open
    "web.instance",   # hash of a web view's instance
    "web.loads", "videoFrames", "videoPhase", "videoDriving",   # counters and phases of live media
    "write",          # "<n> <cause>": the transcript's write counter
    "work.route",     # Swift's description of the route, with environment ids and the run's temp paths
    "turnLine",       # working/closed: where a streaming turn was when the shot fell
    "revealedUnits",  # the streaming reveal's progress
)
CHANNEL_DELTA = 2


# ---------------------------------------------------------------------------------------------- PNG

class PngError(Exception):
    pass


class Png:
    """Header and the still-filtered rows of an 8-bit, non-interlaced PNG."""

    def __init__(self, data: bytes) -> None:
        if data[:8] != b"\x89PNG\r\n\x1a\n":
            raise PngError("not a PNG")
        pos, idat, header = 8, [], None
        while pos + 8 <= len(data):
            length, kind = struct.unpack(">I4s", data[pos:pos + 8])
            body = data[pos + 8:pos + 8 + length]
            if kind == b"IHDR":
                header = struct.unpack(">IIBBBBB", body)
            elif kind == b"IDAT":
                idat.append(body)
            elif kind == b"IEND":
                break
            pos += 12 + length
        if header is None:
            raise PngError("no IHDR")
        self.width, self.height, depth, ctype, _, _, interlace = header
        channels = {0: 1, 2: 3, 4: 2, 6: 4}.get(ctype)
        if channels is None or depth != 8 or interlace:
            raise PngError("only 8-bit, non-interlaced gray, RGB, gray+alpha and RGBA are read")
        self.bpp = channels
        self.stride = self.width * channels
        try:
            raw = zlib.decompress(b"".join(idat))
        except zlib.error as error:
            raise PngError("bad image data: %s" % error)
        if len(raw) != (self.stride + 1) * self.height:
            raise PngError("image data is the wrong length")
        self.raw = raw

    def filtered(self, y: int) -> bytes:
        start = y * (self.stride + 1)
        return self.raw[start:start + self.stride + 1]


def unfilter(kind: int, line: bytes, prev: bytes, bpp: int) -> bytes:
    if kind == 0:
        return line
    out = bytearray(line)
    n = len(out)
    if kind == 1:
        for i in range(bpp, n):
            out[i] = (out[i] + out[i - bpp]) & 255
    elif kind == 2:
        for i in range(n):
            out[i] = (out[i] + prev[i]) & 255
    elif kind == 3:
        for i in range(n):
            left = out[i - bpp] if i >= bpp else 0
            out[i] = (out[i] + ((left + prev[i]) >> 1)) & 255
    elif kind == 4:
        for i in range(n):
            if i >= bpp:
                a, c = out[i - bpp], prev[i - bpp]
            else:
                a = c = 0
            b = prev[i]
            p = a + b - c
            pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
            pred = a if (pa <= pb and pa <= pc) else (b if pb <= pc else c)
            out[i] = (out[i] + pred) & 255
    else:
        raise PngError("unknown filter %d" % kind)
    return bytes(out)


def diff_pixels(base: Png, head: Png) -> Tuple[int, Optional[Tuple[int, int, int, int]]]:
    """(count of pixels with a channel off by more than CHANNEL_DELTA, their bounding box)."""
    if base.raw == head.raw:
        return 0, None
    bpp, width = base.bpp, base.width
    zero = bytes(base.stride)
    prev_a = prev_b = zero
    count = 0
    box: Optional[List[int]] = None
    for y in range(base.height):
        fa, fb = base.filtered(y), head.filtered(y)
        # Identical filtered bytes over identical rows above rebuild identical pixels: decode once.
        same_in = prev_a == prev_b
        row_a = unfilter(fa[0], fa[1:], prev_a, bpp)
        if same_in and fa == fb:
            row_b = row_a
        else:
            row_b = unfilter(fb[0], fb[1:], prev_b, bpp)
        prev_a, prev_b = row_a, row_b
        if row_a == row_b:
            continue
        for x in range(width):
            o = x * bpp
            if row_a[o:o + bpp] == row_b[o:o + bpp]:
                continue
            if any(abs(row_a[o + c] - row_b[o + c]) > CHANNEL_DELTA for c in range(bpp)):
                count += 1
                if box is None:
                    box = [x, y, x, y]
                else:
                    box[0], box[1] = min(box[0], x), min(box[1], y)
                    box[2], box[3] = max(box[2], x), max(box[3], y)
    return count, (tuple(box) if box else None)  # type: ignore[return-value]


# ------------------------------------------------------------------------------------------ gathering

def files_under(root: str, sub: str, ext: str) -> Dict[str, str]:
    """{relative path without the extension: file path}, skipping macOS `._*` droppings."""
    found: Dict[str, str] = {}
    top = os.path.join(root, sub)
    for here, dirs, names in os.walk(top):
        dirs[:] = [d for d in dirs if not d.startswith("._")]
        for name in names:
            if name.startswith("._") or not name.endswith(ext):
                continue
            rel = os.path.relpath(os.path.join(here, name), top)
            found[rel[: -len(ext)].replace(os.sep, "/")] = os.path.join(here, name)
    return found


def ignored(key: str, patterns: Tuple[str, ...]) -> bool:
    return any(fnmatch.fnmatchcase(key, p) for p in patterns)


def stable_view(report: Dict[str, Any], ignore: Tuple[str, ...]) -> Dict[str, Any]:
    view: Dict[str, Any] = {}
    for key in STABLE:
        if key in report and not ignored(key, ignore):
            view[key] = report[key]
    route = report.get("route")
    if isinstance(route, dict):
        for key in ROUTE_KEYS:
            if key in route:
                view["route." + key] = route[key]
        if route.get("thread"):
            view["route.thread"] = "set"
    notes = report.get("notes")
    if isinstance(notes, dict):
        for key, value in notes.items():
            if not ignored(key, ignore):
                view["notes." + key] = value
    return view


def show(value: Any) -> str:
    if value is None:
        return "absent"
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def compare_layout(shot: str, base: Dict[str, Any], head: Dict[str, Any], allow_new: Tuple[str, ...],
                   ignore: Tuple[str, ...]) -> List[Dict[str, str]]:
    a, b = stable_view(base, ignore), stable_view(head, ignore)
    out = []
    for key in sorted(set(a) | set(b)):
        if a.get(key) == b.get(key) and (key in a) == (key in b):
            continue
        if key not in a and key.startswith("notes.") and any(key[6:].startswith(p) for p in allow_new):
            continue
        # `None` stands for absent except where the report holds a real null (hinge, classified).
        base_text = show(a[key]) if key in a else "absent"
        head_text = show(b[key]) if key in b else "absent"
        if key in a and a[key] is None:
            base_text = "null"
        if key in b and b[key] is None:
            head_text = "null"
        out.append({"shot": shot, "field": key, "base": base_text, "head": head_text})
    return out


def read_json(path: str) -> Any:
    with open(path, "r", encoding="utf-8") as handle:
        return json.load(handle)


def read_png(path: str) -> Png:
    with open(path, "rb") as handle:
        return Png(handle.read())


def stills_wanted(arg: Optional[str]) -> Optional[List[str]]:
    if arg is None:
        return None
    names = []
    with open(arg, "r", encoding="utf-8") as handle:
        for line in handle:
            line = line.strip()
            if not line or line.startswith("#"):
                continue
            if line.endswith(".png"):
                line = line[:-4]
            if line.startswith("shots/"):
                line = line[6:]
            names.append(line)
    return names


# ----------------------------------------------------------------------------------------------- main

def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Compare two ios-sim-proof.sh output folders.")
    parser.add_argument("base")
    parser.add_argument("head")
    parser.add_argument("--stills", help="file naming the stills to compare, one shot a line")
    parser.add_argument("--tolerance", type=int, default=0, help="differing pixels allowed per still")
    parser.add_argument("--allow-new", default="", help="comma list of note-key prefixes the head may add")
    parser.add_argument("--ignore", default="", help="comma list of extra note keys (globs) to ignore")
    parser.add_argument("--json", dest="json_out", help="write the result as JSON here")
    args = parser.parse_args(argv)

    if args.tolerance < 0:
        print("proof_compare: --tolerance must be 0 or more", file=sys.stderr)
        return 2
    for side in (args.base, args.head):
        if not os.path.isdir(side):
            print("proof_compare: not a folder: %s" % side, file=sys.stderr)
            return 2
    try:
        wanted = stills_wanted(args.stills)
    except OSError as error:
        print("proof_compare: cannot read --stills: %s" % error, file=sys.stderr)
        return 2

    allow_new = tuple(p for p in args.allow_new.split(",") if p)
    ignore = NOTES_IGNORE + tuple(p for p in args.ignore.split(",") if p)
    diffs: List[Dict[str, str]] = []
    notes_out: List[str] = []

    # Layout reports.
    base_layouts, head_layouts = files_under(args.base, "layout", ".json"), files_under(args.head, "layout", ".json")
    layouts_paired = 0
    for shot in sorted(set(base_layouts) | set(head_layouts)):
        if shot not in base_layouts or shot not in head_layouts:
            diffs.append({"shot": shot, "field": "layout",
                          "base": "present" if shot in base_layouts else "missing",
                          "head": "present" if shot in head_layouts else "missing"})
            continue
        try:
            base_report, head_report = read_json(base_layouts[shot]), read_json(head_layouts[shot])
            if not isinstance(base_report, dict) or not isinstance(head_report, dict):
                raise ValueError("not an object")
        except (OSError, ValueError) as error:
            diffs.append({"shot": shot, "field": "layout", "base": "unreadable", "head": str(error)})
            continue
        layouts_paired += 1
        diffs.extend(compare_layout(shot, base_report, head_report, allow_new, ignore))

    # Stills.
    base_stills, head_stills = files_under(args.base, "shots", ".png"), files_under(args.head, "shots", ".png")
    stills_paired = 0
    if wanted is None:
        names = sorted(set(base_stills) & set(head_stills))
        for shot in sorted(set(base_stills) ^ set(head_stills)):
            notes_out.append("NOTE %s: a still on %s only (not compared without --stills)"
                             % (shot, "the base" if shot in base_stills else "the head"))
    else:
        names = wanted
    for shot in names:
        in_base, in_head = shot in base_stills, shot in head_stills
        if not (in_base and in_head):
            diffs.append({"shot": shot, "field": "still",
                          "base": "present" if in_base else "missing",
                          "head": "present" if in_head else "missing"})
            continue
        try:
            base_png, head_png = read_png(base_stills[shot]), read_png(head_stills[shot])
        except (OSError, PngError) as error:
            diffs.append({"shot": shot, "field": "still", "base": "unreadable", "head": str(error)})
            continue
        stills_paired += 1
        if (base_png.width, base_png.height) != (head_png.width, head_png.height):
            diffs.append({"shot": shot, "field": "size",
                          "base": "%dx%d" % (base_png.width, base_png.height),
                          "head": "%dx%d" % (head_png.width, head_png.height)})
            continue
        if base_png.bpp != head_png.bpp:
            diffs.append({"shot": shot, "field": "channels", "base": str(base_png.bpp), "head": str(head_png.bpp)})
            continue
        count, box = diff_pixels(base_png, head_png)
        if count > args.tolerance:
            where = "" if box is None else " in x%d-%d y%d-%d" % (box[0], box[2], box[1], box[3])
            diffs.append({"shot": shot, "field": "pixels", "base": "0 differing",
                          "head": "%d differing%s (tolerance %d)" % (count, where, args.tolerance)})

    for line in notes_out:
        print(line)
    for d in diffs:
        print("DIFF %s %s: %s -> %s" % (d["shot"], d["field"], d["base"], d["head"]))

    if layouts_paired == 0 and stills_paired == 0:
        print("SUMMARY nothing paired: no layout report and no still on both sides; this judges nothing")
        verdict, code = "nothing", 2
    elif diffs:
        verdict, code = "different", 1
    else:
        verdict, code = "equal", 0
    if code != 2:
        print("SUMMARY %s: %d layout reports and %d stills paired, %d differences"
              % (verdict, layouts_paired, stills_paired, len(diffs)))
    if args.json_out:
        with open(args.json_out, "w", encoding="utf-8") as handle:
            json.dump({"verdict": verdict, "layouts": layouts_paired, "stills": stills_paired,
                       "diffs": diffs, "notes": notes_out}, handle, indent=2)
    return code


if __name__ == "__main__":
    sys.exit(main())
