import { readdirSync, readFileSync, writeFileSync } from "node:fs";

// Trigger-jump span rebuild redactor.
// The three passes run in the brief's order (keys, then emails on the
// key-redacted text, then cards on the result), but the first two passes
// never scan position by position: every key contains "k_" and every
// email contains "@", so indexOf jumps straight to the only places a
// match can start or end, a packed byte-class table validates the span
// around each trigger, and the output is rebuilt once per pass from
// slices. Cards keep the native regex, which beats a JS digit loop.
// Input is read as latin1 so every byte maps to one char and back:
// non-ASCII UTF-8 bytes pass through untouched, byte for byte.

// Packed character classes: 1 = key tail, 2 = email local, 4 = email
// domain, 8 = ASCII letter. Bytes >= 128 belong to no class.
const cls = new Uint8Array(256);
for (let c = 0; c < 128; c++) {
  const alnum =
    (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || (c >= 48 && c <= 57);
  const alpha = (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
  if (alnum || c === 95 || c === 45) cls[c] |= 1; // [A-Za-z0-9_-]
  if (alnum || c === 46 || c === 95 || c === 37 || c === 43 || c === 45)
    cls[c] |= 2; // [A-Za-z0-9._%+-]
  if (alnum || c === 46 || c === 45) cls[c] |= 4; // [A-Za-z0-9.-]
  if (alpha) cls[c] |= 8; // [A-Za-z]
}

// Pass 1: /(sk|pk|mfk)_[A-Za-z0-9_-]{12,}/g -> [KEY]
// Each prefix ends in "k_", so jump between "k_" occurrences, check the
// one or two chars before it, then take the maximal tail run.
function redactKeys(s: string): string {
  let parts: string[] | null = null;
  let last = 0;
  let pos = 0;
  const n = s.length;
  for (;;) {
    const k = s.indexOf("k_", pos);
    if (k < 0) break;
    let start = -1;
    const prev = k >= 1 ? s[k - 1] : "";
    if (prev === "s" || prev === "p") start = k - 1;
    else if (prev === "f" && k >= 2 && s[k - 2] === "m") start = k - 2;
    if (start < 0) {
      pos = k + 2;
      continue;
    }
    let end = k + 2;
    while (end < n && (cls[s.charCodeAt(end)] & 1) !== 0) end++;
    if (end - k >= 14) {
      // "k_" plus at least 12 tail characters
      if (!parts) parts = [];
      parts.push(s.slice(last, start), "[KEY]");
      last = end;
      pos = end;
    } else {
      pos = k + 2;
    }
  }
  if (!parts) return s;
  parts.push(s.slice(last));
  return parts.join("");
}

// Pass 2: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g -> [EMAIL]
// Jump between "@" signs. The local part is the maximal local-class run
// ending at the "@" (never reaching back before the previous match);
// the domain is the maximal domain-class run after it, and the match
// ends where the regex's greedy backtracking would put it: the
// rightmost dot that still has a domain char before it and at least
// two letters after it, extended over those letters.
function redactEmails(s: string): string {
  let parts: string[] | null = null;
  let last = 0;
  let pos = 0;
  const n = s.length;
  for (;;) {
    const at = s.indexOf("@", pos);
    if (at < 0) break;
    let ls = at;
    while (ls > last && (cls[s.charCodeAt(ls - 1)] & 2) !== 0) ls--;
    if (ls === at) {
      pos = at + 1;
      continue;
    }
    let de = at + 1;
    while (de < n && (cls[s.charCodeAt(de)] & 4) !== 0) de++;
    let matchEnd = -1;
    for (let d = de - 3; d > at + 1; d--) {
      if (s.charCodeAt(d) !== 46) continue; // '.'
      let e = d + 1;
      while (e < de && (cls[s.charCodeAt(e)] & 8) !== 0) e++;
      if (e - d >= 3) {
        matchEnd = e;
        break;
      }
    }
    if (matchEnd < 0) {
      pos = at + 1;
      continue;
    }
    if (!parts) parts = [];
    parts.push(s.slice(last, ls), "[EMAIL]");
    last = matchEnd;
    pos = matchEnd;
  }
  if (!parts) return s;
  parts.push(s.slice(last));
  return parts.join("");
}

const inDir = process.env.MAKEFUN_INPUT_DIR || "/input";
const outDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
const name = readdirSync(inDir).find((f) => f.endsWith(".in"));
if (name) {
  const text = readFileSync(inDir + "/" + name, "latin1");
  const out = redactEmails(redactKeys(text)).replace(
    /\b(?:\d{4}[- ]?){3}\d{4}\b/g,
    "[CARD]",
  );
  writeFileSync(outDir + "/" + name.slice(0, -3) + ".out", out, "latin1");
}
