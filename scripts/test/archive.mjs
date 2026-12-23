// Shared test setup: network off, and the archive.
//
// Import this module FIRST (before anything from scripts/), so the fetch stub
// is in place before any code that might call the network is loaded. Every
// call throws and is recorded in `net.blocked`.
import { readFileSync, readdirSync } from "fs";
import { fileURLToPath } from "url";

export const net = { blocked: [] };
globalThis.fetch = async (input) => {
  net.blocked.push(String(input));
  throw new Error(`Network blocked in tests: ${input}`);
};

export const LEVELS = [10, 25, 50];
export const MARKER = /\[\[([^|\]]+)\|([^\]]+)\]\]/g;

export function archiveDir(args = process.argv.slice(2)) {
  const i = args.indexOf("--archive");
  return i >= 0 && args[i + 1]
    ? args[i + 1]
    : fileURLToPath(new URL("../../public/data/archive/", import.meta.url));
}

// Every archived story from a day on, once each by its link (the first day wins).
export function loadArchive({ dir = archiveDir(), from = "2026-09-11" } = {}) {
  const files = readdirSync(dir).filter(f => /^\d{4}-\d{2}-\d{2}\.json$/.test(f) && f.slice(0, 10) >= from).sort();
  const stories = [];
  const seen = new Set();
  for (const f of files) {
    for (const story of JSON.parse(readFileSync(`${dir}/${f}`, "utf-8")).stories || []) {
      if (!story.link || seen.has(story.link)) continue;
      seen.add(story.link);
      stories.push({ day: f.slice(0, 10), story });
    }
  }
  return { dir, files, stories };
}
