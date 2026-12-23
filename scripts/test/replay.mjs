// Archive replay: every archived story goes through the word rules again, as
// the daily run would mark it, and the result is measured and checked. No
// network: fetch is replaced before anything else runs (archive.mjs).
//
//   node scripts/test/replay.mjs                 table + checks, exit 1 on a failed check
//   node scripts/test/replay.mjs --from 2026-10-01
//   node scripts/test/replay.mjs --archive <dir>
//   node scripts/test/replay.mjs --senses <file>   as if those senses were approved
import { net, loadArchive, archiveDir, LEVELS } from "./archive.mjs";
import * as words from "../lib/words.js";
import { loadDict, loadSenses } from "../lib/dict.js";
import { firstSentences, splitSentences, stripMarkers } from "../summary.js";
import { measure, measureHeadlines, listedPairs, parse, quant, PAST_ACTIVE_LOOSE, passiveBefore, capitalModal } from "./metrics.mjs";
import { resolve } from "path";
import { pathToFileURL } from "url";

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const { dir, files, stories } = loadArchive({ dir: archiveDir(args), from: opt("--from", "2026-09-11") });
const sensesFile = opt("--senses", null);
const dict = sensesFile ? { ...loadDict(), senses: loadSenses(pathToFileURL(resolve(sensesFile))) } : loadDict();

let failed = false;
const fail = msg => { failed = true; console.log(`FAIL ${msg}`); };
if (!stories.length) fail(`no stories found in ${dir}`);
console.log(`Archive ${files[0]?.slice(0, 10)} to ${files.at(-1)?.slice(0, 10)}: ${files.length} days, ${stories.length} unique stories`);

// The inputs processStory used: `summary` holds the article text.
const inputs = stories.map(({ story }) => {
  const text = story.summary || "";
  return { title: story.title || "", text, rss: story.rssSummary || firstSentences(stripMarkers(text)), ctx: words.storyContext(story) };
});
const marked = inputs.map(input => words.markStory(input, dict));

// ---- The table ----

const FIELDS = { levels: "Article text", summaryLevels: "Summaries (apps)" };
const NAMES = { 10: "Beginner", 25: "Foundation", 50: "Intermediate" };
const results = {};
for (const field of Object.keys(FIELDS)) {
  results[field] = {};
  for (const pct of LEVELS) {
    results[field][pct] = measure(marked.map((r, i) => ({ text: r[field][pct], pct, topic: inputs[i].ctx.topic })), { dict });
  }
}
const headlines = measureHeadlines(marked, { dict });
const density = r => 100 * r.markers / Math.max(1, r.words);
const pc = (a, b) => (b ? `${(100 * a / b).toFixed(1)}%` : "0%");
const row = (label, cells) => console.log(`| ${[label, ...cells].join(" | ")} |`);
for (const [field, label] of Object.entries(FIELDS)) {
  const each = fn => LEVELS.map(p => fn(results[field][p]));
  console.log("");
  row(label, LEVELS.map(p => NAMES[p]));
  row("---", LEVELS.map(() => "---"));
  row("Irish words per 100", each(r => density(r).toFixed(1)));
  row("Irish words a text", each(r => (r.markers / r.texts).toFixed(1)));
  row("From Joe's words, places and senses", each(r => pc(r.verified, r.markers)));
  row("From the extra list", each(r => pc(r.extra, r.markers)));
  row("From the checked list", each(r => pc(r.markers - r.verified - r.extra, r.markers)));
  row("Longest gap, median / p90", each(r => `${quant(r.longest, 0.5)} / ${quant(r.longest, 0.9)}`));
  row("Share in each third", each(r => r.thirds.map(t => Math.round(100 * t / Math.max(1, r.markers))).join("/")));
  row("Texts with no Irish", each(r => String(r.zero)));
}
console.log(`\nHeadlines with no Irish: ${pc(headlines.none, headlines.n)}`);

// ---- The checks ----

// L1: the amount of Irish. These are the figures from 23 December 2026, when
// the checked list took over; a change of more than 15% either way needs a look
// (Beginner may rise).
const EXPECTED = { levels: { 10: 4.3, 25: 8.6, 50: 15.4 }, summaryLevels: { 10: 5.1, 25: 8.6, 50: 15.5 } };
for (const field of Object.keys(FIELDS)) {
  for (const pct of LEVELS) {
    const r = results[field][pct], rules = words.LEVEL_RULES[pct];
    const ratio = density(r) / EXPECTED[field][pct];
    if (ratio < 0.85 || (pct !== 10 && ratio > 1.15)) {
      fail(`${field}[${pct}]: ${density(r).toFixed(2)} Irish words per 100, expected about ${EXPECTED[field][pct]} (L1)`);
    }
    if (r.tooClose) fail(`${field}[${pct}]: ${r.tooClose} marker pairs closer than ${rules.minBetween} words (P2)`);
    if (r.overCap) fail(`${field}[${pct}]: ${r.overCap} repeats over the cap of ${rules.repeatCap} (P5)`);
    if (r.knownWrong) fail(`${field}[${pct}]: known wrong pairs: ${[...r.knownWrongPairs.keys()].join(", ")}`);
  }
  const beginner = results[field][10];
  if (beginner.verified + beginner.extra !== beginner.markers) fail(`${field}[10]: Beginner used the checked list (W3)`);
  if (beginner.edWords) fail(`${field}[10]: ${beginner.edWords} -ed words at Beginner (W8)`);
}
if (headlines.sideBySide) fail(`${headlines.sideBySide} headlines with side-by-side markers (H2)`);
if (headlines.nameParts) fail(`${headlines.nameParts} name parts marked in headlines (B5): ${headlines.nameExamples.join(", ")}`);

// L2: going up a level only adds Irish. Every marker of a level is at each
// level above, the same Irish in the same place. F1: how many app summaries
// open with a sentence that has no Irish.
{
  let lost = 0;
  const lostExamples = [];
  const firstEmpty = Object.fromEntries(LEVELS.map(p => [p, 0]));
  for (const r of marked) {
    for (const field of Object.keys(FIELDS)) {
      for (const pct of LEVELS) {
        const lower = words.levelBelow(pct);
        if (!lower) continue;
        const above = new Set(words.markerSpans(r[field][pct]).map(m => `${m.s}:${m.marker}`));
        for (const m of words.markerSpans(r[field][lower])) {
          if (above.has(`${m.s}:${m.marker}`)) continue;
          lost++;
          if (lostExamples.length < 3) lostExamples.push(`${lower}→${pct} ${m.marker}`);
        }
      }
    }
    for (const pct of LEVELS) {
      const plain = words.plainText(r.summaryLevels[pct]);
      const first = splitSentences(plain)[0] || "";
      const end = plain.indexOf(first) + first.length;
      if (!words.markerSpans(r.summaryLevels[pct]).some(m => m.s < end)) firstEmpty[pct]++;
    }
  }
  console.log(`App summaries with no Irish in the first sentence: ${LEVELS.map(p => `${p}% ${firstEmpty[p]}`).join(", ")} of ${marked.length}`);
  if (lost) fail(`${lost} markers missing from the level above (L2), e.g. ${lostExamples.join("; ")}`);
}

// Every marker, one by one. Each problem keeps a few examples to print.
{
  const appStrip = t => t.replace(/\[\[([^\|]+)\|([^\]]+)\]\]/g, "$2");      // as App.jsx reads them
  const listed = listedPairs(dict);
  const problems = {
    unlisted: "a pair that is on none of the word lists",
    broken: "a text that does not strip back to its input (G5)",
    joined: "a marker inside a hyphenated word (W6)",
    possessive: "a marker on a plural possessive (W6)",
    grammar: "a marker on a grammar word, contraction or number (W6)",
    cueNoun: "noun Irish on a word used as a verb (W8)",
    beActive: "past active Irish on a passive -ed word (G3)",
  };
  const found = Object.fromEntries(Object.keys(problems).map(k => [k, []]));
  const CUES = new Set(["to", "will", "would", "can", "could", "should", "may", "might", "must", "did", "does", "do",
    "i", "we", "you", "they", "he", "she", "it", "who", "not"]);
  marked.forEach((r, i) => {
    const { title, text, rss } = inputs[i];
    for (const [out, input] of [[r.titleIr, title], ...LEVELS.flatMap(p => [[r.levels[p], text], [r.summaryLevels[p], rss]])]) {
      if (appStrip(out) !== input || out.includes("[[[")) found.broken.push(input.slice(0, 60));
      for (const m of out.matchAll(/\[\[[^|\]]+\|([^\]]+)\]\]/g)) {
        const before = out.slice(0, m.index), after = out.slice(m.index + m[0].length);
        if (/[\p{L}\p{N}]-$/u.test(before) || /^-[\p{L}\p{N}]/u.test(after)) found.joined.push(before.slice(-12) + m[0] + after.slice(0, 12));
        // Not a closing quote: no quote is still open before it in the sentence.
        const sentence = appStrip(before).split(/[.!?]\s/).at(-1);
        if (/s$/i.test(m[1]) && /^['’]\s+\p{Ll}/u.test(after) && !words.quoteOpen(sentence + m[1])) found.possessive.push(sentence.slice(-50) + m[0]);
      }
      for (const m of parse(out).markers) {
        const en = m.en.toLowerCase(), prev = m.prev.toLowerCase();
        if (!listed(m.en, m.ga)) found.unlisted.push(`${m.en}=${m.ga}`);
        if (words.FUNCTION_WORDS.has(en) || /\p{N}/u.test(en) || (/['’]/.test(en) && !Object.hasOwn(dict.overrides, en))) found.grammar.push(`${m.en}=${m.ga}`);
        // "to [[pá|pay]] a", "will [[cluiche|match]]", "has [[réamhaisnéis|forecast]]".
        const entry = words.dictWord(dict, en);
        const nounIrish = entry !== undefined && entry.irish === m.ga && !words.DICT_VERBS.has(en);
        // "due to changes" and "according to research" are nouns; "In May" is a month.
        const afterTo = prev === "to" && (/[^s]s$/.test(en) || /\baccording to\s*$/i.test(appStrip(out.slice(0, m.at))));
        const cue = CUES.has(prev) && !capitalModal(m.prev) && !afterTo;
        if (nounIrish && words.NOUN_VERB_WORDS.has(en) && (cue || (/^(has|have|had)$/.test(prev) && !/s$/.test(en)))) found.cueNoun.push(`${m.prev} ${m.en}=${m.ga}`);
        // "was [[d'fhógair|announced]]", also with adverbs between.
        const lead = appStrip(out.slice(0, m.at));
        if (/ed$/.test(en) && PAST_ACTIVE_LOOSE.test(m.ga) && passiveBefore(lead)) found.beActive.push(`${lead.slice(-25)}[[${m.ga}|${m.en}]]`);
      }
    }
  });
  for (const [k, list] of Object.entries(found)) if (list.length) fail(`${list.length} × ${problems[k]}, e.g. ${list.slice(0, 5).join(" | ")}`);
}

if (net.blocked.length) fail(`${net.blocked.length} network calls attempted, first: ${net.blocked[0]}`);
console.log(failed ? "\nReplay FAILED" : "\nReplay OK");
process.exit(failed ? 1 : 0);
