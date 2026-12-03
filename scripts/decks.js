// The Focail folders in the apps: for each section (Éire, Spórt, Domhan, Eile),
// the hand-checked words most typical of it across every archived day's
// stories, each with a real sentence it was used in. Written each morning to
// data/decks.json, after the stories. The website doesn't use it.
//
//   node scripts/decks.js
import { readFileSync, writeFileSync, readdirSync, existsSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { isSad, sadWord } from "./game.js";
import { catInfo } from "./categories.js";

const DATA = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "data");

export const DECK_SIZE = 20;
export const DECKS = [
  { id: "eire", label: "Éire" },
  { id: "sport", label: "Spórt" },
  { id: "domhan", label: "Domhan" },
  { id: "eile", label: "Eile" },
];

const MARKER = /\[\[([^|\]]+)\|([^\]]+)\]\]/g;
const plain = s => s.replace(MARKER, "$2");
const sentences = text => text.split(/(?<=[.!?]["'’”)]?)\s+(?=[A-Z"'‘“(\d\[])/).map(s => s.trim()).filter(Boolean);
const sectionOf = s => s.section || (catInfo(s.category) || [])[1] || "eile";
// "player" and "players" are one word in a folder: the commoner one stays.
const stem = en => en.toLowerCase().replace(/ies$/, "y").replace(/(ch|sh|ss|x)es$/, "$1").replace(/s$/, "");

/**
 * The folders from a list of days (newest first). `checked` holds "irish|english"
 * pairs from the hand-checked list; `placeNames` English and Irish place names.
 * A word ranks by how often it appears in a section's stories, weighted by how
 * much of its use is in that section, so Spórt gets "final" before "year".
 * Everyday words used across every section (year, people, today) are left out.
 */
export function buildDecks(days, { checked, placeNames = new Set(), size = DECK_SIZE }) {
  const usable = (ga, en) => checked.has(`${ga}|${en}`.toLowerCase())
    && !placeNames.has(ga.toLowerCase()) && !placeNames.has(en.toLowerCase())
    && !sadWord(en) && en.split(" ").length <= 3 && ga.split(/\s+/).length <= 2;
  const counts = {};   // section -> key -> { ga, en, n, context, title }
  const totals = {};   // key -> n across every section
  for (const day of days) {
    for (const s of (day && day.stories) || []) {
      const text = ((s.levels || s.summaryLevels || {})["50"]) || "";
      if (!text || isSad({ ...s, headline: "", text })) continue;
      const sec = sectionOf(s);
      const seen = new Set();
      for (const sentence of sentences(text)) {
        for (const m of sentence.matchAll(MARKER)) {
          const ga = m[1].trim(), en = m[2].trim();
          const key = `${ga}|${en}`.toLowerCase();
          if (seen.has(key) || !usable(ga, en)) continue;
          seen.add(key);
          const bucket = (counts[sec] ??= {});
          // Days come newest first, so each word keeps its most recent sentence.
          bucket[key] ??= { ga, en, n: 0, context: plain(sentence), title: s.title || "" };
          bucket[key].n++;
          totals[key] = (totals[key] || 0) + 1;
        }
      }
    }
  }
  const everywhere = key => DECKS.every(({ id }) => (counts[id]?.[key]?.n || 0) >= 2);
  return DECKS.map(({ id, label }) => {
    const ranked = Object.entries(counts[id] || {})
      .filter(([key, w]) => w.n >= 3 && !(everywhere(key) && w.n / totals[key] < 0.6))
      .map(([key, w]) => ({ ...w, score: w.n * (w.n / totals[key]) ** 2 }))
      .sort((a, b) => b.score - a.score || b.n - a.n || a.ga.localeCompare(b.ga));
    const words = [], seen = new Set();
    for (const w of ranked) {
      if (seen.has(stem(w.en)) || seen.has(w.ga.toLowerCase())) continue;
      seen.add(stem(w.en)).add(w.ga.toLowerCase());
      words.push({ ga: w.ga, en: w.en, context: w.context, title: w.title });
      if (words.length === size) break;
    }
    return { id, label, words };
  });
}

/** Every archived day, newest first. */
export function readArchive(dir = join(DATA, "archive")) {
  return readdirSync(dir).filter(f => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort().reverse()
    .map(f => { try { return JSON.parse(readFileSync(join(dir, f), "utf8")); } catch { return null; } })
    .filter(Boolean);
}

export function makeDecks(dataDir = DATA) {
  const read = p => (existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : null);
  const focail = read(join(dataDir, "focail.json")) || { words: [] };
  const places = read(join(dataDir, "places.json")) || {};
  const checked = new Set(focail.words.map(w => `${w.ga}|${w.en}`.toLowerCase()));
  const placeNames = new Set([...Object.keys(places), ...Object.values(places),
    ...(focail.places || []).flatMap(p => [p.ga, p.en])].map(s => String(s).toLowerCase()));
  const days = readArchive(join(dataDir, "archive"));
  const today = read(join(dataDir, "today.json"));
  if (today && !days.some(d => d.date === today.date)) days.unshift(today);
  return { generated: new Date().toISOString(), days: days.length, decks: buildDecks(days, { checked, placeNames }) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = makeDecks();
  if (out.decks.every(d => d.words.length >= 8)) {
    writeFileSync(join(DATA, "decks.json"), JSON.stringify(out, null, 2) + "\n");
  } else {
    console.log("Too few words for a folder: decks.json left as it was");
  }
  for (const d of out.decks) console.log(`${d.label}: ${d.words.map(w => `${w.ga} (${w.en})`).join(", ")}`);
}
