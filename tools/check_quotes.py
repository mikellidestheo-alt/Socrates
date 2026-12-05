#!/usr/bin/env python3
"""Check that every quotation in content/sources/key-passages.md (or any file
given) appears word for word in one of the source texts.

Quotations are text inside straight or curly double quotes, at least 6 words.
An ellipsis ("...") splits a quotation into parts; each part must be found.

Usage:  python3 tools/check_quotes.py [file ...]
Exit code 1 if any quotation is not found.
"""
from __future__ import annotations

import re
import sys
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "content" / "sources"


def norm(s: str) -> str:
    s = unicodedata.normalize("NFKD", s)
    s = s.replace("æ", "ae").replace("Æ", "Ae")
    s = "".join(c for c in s if not unicodedata.combining(c))
    s = re.sub(r"[“”\"‘’'`]", "", s)
    s = re.sub(r"[—–-]", " ", s)
    s = re.sub(r"\([^)]*\)", " ", s)  # translator's parenthetical notes
    s = re.sub(r"[^\w\s]", " ", s.lower())
    return re.sub(r"\s+", " ", s).strip()


def corpus() -> str:
    texts = [p.read_text(encoding="utf-8") for p in SRC.glob("*.txt")]
    return norm("\n".join(texts))


QUOTE_RE = re.compile(r"[\"“]([^\"”]{20,}?)[\"”]")


def check(path: Path, body: str) -> int:
    text = path.read_text(encoding="utf-8")
    bad = 0
    total = 0
    for m in QUOTE_RE.finditer(text):
        q = m.group(1)
        parts = [p for p in re.split(r"\.\.\.|…", q) if len(norm(p).split()) >= 4]
        for p in parts:
            total += 1
            if norm(p) not in body:
                bad += 1
                print(f"NOT FOUND in {path.name}: {p.strip()[:110]}")
    print(f"{path.name}: {total - bad}/{total} quotation parts verified")
    return bad


def main(argv: list[str]) -> int:
    files = [Path(a) for a in argv] or [SRC / "key-passages.md"]
    body = corpus()
    bad = sum(check(f, body) for f in files)
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
