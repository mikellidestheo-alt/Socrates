import type { FallbackGroup, FallbackLine, SetPiece } from "./types.ts";

/** Removes the leading HTML comment block (help text for editors; never sent to the model). */
export function stripComments(md: string): string {
  return md.replace(/<!--[\s\S]*?-->/g, "").trim();
}

export function parseSetPieces(md: string): SetPiece[] {
  const text = stripComments(md);
  const out: SetPiece[] = [];
  const parts = text.split(/^##\s+/m).slice(1);
  for (const part of parts) {
    const nl = part.indexOf("\n");
    const head = (nl < 0 ? part : part.slice(0, nl)).trim();
    const body = nl < 0 ? "" : part.slice(nl + 1);
    const [idRaw, labelRaw] = head.split("|").map((s) => s.trim());
    if (!idRaw) continue;
    const paragraphs = body.split(/\n\s*\n/).map((p) => p.replace(/\s*\n\s*/g, " ").trim()).filter(Boolean);
    if (paragraphs.length) out.push({ id: idRaw.toLowerCase(), label: labelRaw || idRaw, paragraphs });
  }
  return out;
}

export function parseFallbacks(md: string): FallbackGroup[] {
  const text = stripComments(md);
  const groups: FallbackGroup[] = [];
  for (const part of text.split(/^##\s+/m).slice(1)) {
    const nl = part.indexOf("\n");
    const head = (nl < 0 ? part : part.slice(0, nl)).trim();
    const [id, label] = head.split("|").map((s) => s.trim());
    const lines: FallbackLine[] = [];
    for (const raw of (nl < 0 ? "" : part.slice(nl + 1)).split("\n")) {
      const m = /^\s*[-*]\s+(.*\S)\s*$/.exec(raw);
      if (!m) continue;
      const tagM = /^(\[\[[^\]]*\]\])\s*(.*)$/.exec(m[1]);
      lines.push({ group: id, tag: tagM?.[1], text: (tagM ? tagM[2] : m[1]).trim() });
    }
    groups.push({ id, label: label || id, lines });
  }
  return groups;
}

/** Fills {prosecutor} and {presiding} placeholders. */
export function fillPlaceholders(text: string, vars: { prosecutor: string; presiding: string }): string {
  return text.replace(/\{prosecutor\}/g, vars.prosecutor).replace(/\{presiding\}/g, vars.presiding);
}
