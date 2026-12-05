#!/usr/bin/env python3
"""Download the public-domain source texts into content/sources/.

Rerunnable. Strips the Project Gutenberg header and licence footer (which the
Gutenberg licence permits for public-domain texts once the trademark is removed)
and writes a short provenance note at the top of each file.

Usage:  python3 tools/fetch_sources.py
"""
from __future__ import annotations

import re
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "content" / "sources"

SOURCES = [
    # (ebook id, output file, title, translator, optional (start_marker, end_marker))
    (1656, "plato-apology.txt", "Plato, Apology", "Benjamin Jowett", None),
    (1642, "plato-euthyphro.txt", "Plato, Euthyphro", "Benjamin Jowett", None),
    (1657, "plato-crito.txt", "Plato, Crito", "Benjamin Jowett", None),
    (1171, "xenophon-apology.txt", "Xenophon, The Apology (Defence of Socrates)", "H. G. Dakyns", None),
    (1177, "xenophon-memorabilia.txt", "Xenophon, The Memorabilia", "H. G. Dakyns", None),
    (
        57342,
        "diogenes-laertius-socrates.txt",
        "Diogenes Laertius, Lives of Eminent Philosophers, Book II, Life of Socrates (II.18-47)",
        "C. D. Yonge",
        ("LIFE OF SOCRATES.", "LIFE OF XENOPHON."),
    ),
]

START_RE = re.compile(r"\*\*\* ?START OF (THE|THIS) PROJECT GUTENBERG EBOOK[^\n]*\*\*\*", re.I)
END_RE = re.compile(r"\*\*\* ?END OF (THE|THIS) PROJECT GUTENBERG EBOOK", re.I)


def fetch(ebook_id: int) -> str:
    url = f"https://www.gutenberg.org/cache/epub/{ebook_id}/pg{ebook_id}.txt"
    req = urllib.request.Request(url, headers={"User-Agent": "socrates-trial-sources/1.0"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read().decode("utf-8-sig")


def strip_gutenberg(text: str) -> str:
    m = START_RE.search(text)
    if m:
        text = text[m.end():]
    m = END_RE.search(text)
    if m:
        text = text[: m.start()]
    return text.replace("\r\n", "\n").strip() + "\n"


def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    for ebook_id, name, title, translator, section in SOURCES:
        body = strip_gutenberg(fetch(ebook_id))
        if section:
            start, end = section
            i = body.find(start)
            j = body.find(end, i + 1)
            if i < 0 or j < 0:
                print(f"!! could not find section markers in {ebook_id}", file=sys.stderr)
                return 1
            body = body[i:j].strip() + "\n"
        header = (
            f"SOURCE: {title}\n"
            f"TRANSLATOR: {translator} (public domain)\n"
            f"FROM: Project Gutenberg eBook #{ebook_id}, https://www.gutenberg.org/ebooks/{ebook_id}\n"
            f"Gutenberg header and licence text removed; text otherwise unchanged.\n"
            f"{'=' * 72}\n\n"
        )
        (OUT / name).write_text(header + body, encoding="utf-8")
        print(f"wrote {name}: {len(body):,} chars")
    return 0


if __name__ == "__main__":
    sys.exit(main())
