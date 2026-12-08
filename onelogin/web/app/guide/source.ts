import {readFileSync} from "node:fs";
import path from "node:path";

// The guide quotes the real source instead of copies, so it cannot drift from the code.
// A missing marker throws, which fails the build and forces the guide to be updated with the code.
const POC_ROOT = path.resolve(process.cwd(), "..", "..");

export interface Snippet { file: string; line: number; code: string }

function dedent(lines: string[]): string {
  const indent = Math.min(...lines.filter(l => l.trim()).map(l => l.length - l.trimStart().length));
  return lines.map(l => l.slice(indent)).join("\n");
}

// Returns the block that starts at the first line containing `start`. Without `end`, the block runs until the
// braces opened on or after that line are balanced again; with `end`, it runs to the first later line containing it.
// `leading` also includes that many lines above the start marker (for blocks whose opener line is not unique).
export function snippet(file: string, start: string, end?: string, leading = 0): Snippet {
  const lines = readFileSync(path.join(POC_ROOT, file), "utf8").split("\n");
  const first = lines.findIndex(l => l.includes(start));
  if (first < 0) throw new Error(`Guide marker not found in ${file}: ${start}`);
  let last = first;
  if (end) {
    last = lines.findIndex((l, i) => i > first && l.includes(end));
    if (last < 0) throw new Error(`Guide end marker not found in ${file}: ${end}`);
  } else {
    let depth = 0, opened = false;
    for (let i = first; i < lines.length; i++) {
      for (const ch of lines[i]!) {
        if (ch === "{") { depth++; opened = true; } else if (ch === "}") depth--;
      }
      last = i;
      if (opened && depth <= 0) break;
    }
  }
  const from = Math.max(0, first - leading);
  return {file, line: from + 1, code: dedent(lines.slice(from, last + 1))};
}

export function wholeFile(file: string): Snippet {
  return {file, line: 1, code: readFileSync(path.join(POC_ROOT, file), "utf8").trimEnd()};
}
