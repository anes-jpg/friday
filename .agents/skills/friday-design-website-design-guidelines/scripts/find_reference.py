#!/usr/bin/env python3
"""
Portable lookup utility for bundled wireframe-to-UI visual reference carousels.

Usage:
    py find_reference.py --archetype hero
    py find_reference.py --post 171
    py find_reference.py --search mobile
    py find_reference.py --list-archetypes
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

SKILL_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_INDEX_PATH = SKILL_ROOT / "resources" / "reference-carousels" / "index.json"

CURATED_TAGS: dict[int, tuple[str, str]] = {
    15: ("media", "Streaming hub: left trailer/continue rail + spotlight hero + 4-up shelf"),
    25: ("mobile", "Smart-home mobile Before->After: full-bleed photo + frosted glass dock"),
    35: ("mobile", "Mobile commerce detail: category pills + hero photo + inline quantity stepper"),
    50: ("hero", "Brand hero Before->After: bold split display + ticker strip + 2x2 visual bento"),
    57: ("cockpit", "Modular smart-home cockpit: slim left rail + top pill tabs + wheel & tiles"),
    61: ("telemetry", "EV energy flow console: obsidian canvas + single orange accent + arc gauge"),
    64: ("mobile", "Multi-screen dark messaging & voice interface"),
    93: ("hero", "Luxury dark editorial serif bento hero with stacked mini-preview cards"),
    125: ("hero", "Dual-theme architectural hero: Daylight vs Obsidian rendered from one wireframe"),
    138: ("cockpit", "Light-mode smart-home bento console with clean cards and toggle pills"),
    152: ("cockpit", "Daylight IoT energy console with equalizer bar telemetry"),
    169: ("longform", "High-contrast multi-band landing page: bold polarity + 01/02/03 grid"),
    171: ("longform", "Full Desktop + Mobile responsive wireframe & landing page conversion"),
    173: ("longform", "Lighting studio Desktop + Mobile conversion with ticker strip and gallery"),
    181: ("longform", "High-energy crimson/cream brand landing page with Desktop + Mobile parity"),
    186: ("media", "10-slide anthology: tilted audio deck, streaming hub, furniture, travel"),
    188: ("longform", "Warm contrast hospitality page: hero strip, testimonials, map split, wordmark footer"),
}


def main() -> int:
    parser = argparse.ArgumentParser(description="Search bundled Friday Design visual reference carousels.")
    parser.add_argument("--index-file", type=Path, default=DEFAULT_INDEX_PATH, help="Path to reference index.json")
    parser.add_argument("--post", type=int, help="Show slide paths for a specific post index (1-188)")
    parser.add_argument(
        "--archetype",
        choices=("hero", "cockpit", "media", "longform", "telemetry", "mobile"),
        help="Filter curated reference studies by layout archetype",
    )
    parser.add_argument("--search", type=str, help="Keyword search across curated notes, shortcodes, and dates")
    parser.add_argument("--list-archetypes", action="store_true", help="List all curated reference carousels")
    args = parser.parse_args()

    if not args.index_file.exists():
        print(f"[-] Index file not found: {args.index_file}", file=sys.stderr)
        return 1

    records = {rec["index"]: rec for rec in json.loads(args.index_file.read_text(encoding="utf-8"))}
    base_dir = args.index_file.parent

    if args.post is not None:
        rec = records.get(args.post)
        if not rec:
            print(f"[-] Post #{args.post} not found in index.", file=sys.stderr)
            return 1
        tag, note = CURATED_TAGS.get(args.post, ("indexed", ""))
        print(f"Post #{rec['index']:03d} | {rec['date']} | {rec['shortcode']} | archetype={tag}")
        if note:
            print(f"Notes: {note}")
        for rel in rec["files"]:
            print(f"  {base_dir / rel}")
        return 0

    matches: list[int] = []
    if args.archetype:
        matches = [pid for pid, (tag, _) in CURATED_TAGS.items() if tag == args.archetype]
    elif args.search:
        q = args.search.lower()
        for pid, rec in records.items():
            tag, note = CURATED_TAGS.get(pid, ("", ""))
            haystack = f"{pid} {rec['date']} {rec['shortcode']} {rec['folder']} {tag} {note}".lower()
            if q in haystack:
                matches.append(pid)
    else:
        matches = sorted(CURATED_TAGS.keys())

    if not matches:
        print("No matching reference carousels found.")
        return 0

    for pid in sorted(matches):
        rec = records[pid]
        tag, note = CURATED_TAGS.get(pid, ("indexed", ""))
        summary = f" — {note}" if note else ""
        print(f"#{pid:03d} [{tag:9s}] {rec['folder']} ({rec['image_count']} slides){summary}")
        print(f"     cover: {base_dir / rec['files'][0]}")

    return 0


if __name__ == "__main__":
    sys.exit(main())
