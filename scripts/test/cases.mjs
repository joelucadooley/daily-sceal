// Fixture tests for the word rules. No network: fetch is stubbed (archive.mjs).
//
//   node scripts/test/cases.mjs
import { net } from "./archive.mjs";
import { loadDict, loadSenses, loadExtra, loadChecked, CHECKED_KINDS, verifiedKeys, focailLists } from "../lib/dict.js";
import { writeFileSync, mkdtempSync, readFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { pathToFileURL } from "url";
import * as words from "../lib/words.js";
import { parse as parseMarked, listedPairs, KNOWN_WRONG } from "./metrics.mjs";
import { catInfo } from "../categories.js";

const dict = loadDict();
// The dictionary with a small checked list of its own, for one test:
// { visit: "noun|cuairt", told: ["past|d'inis", "done|inste"] }.
const withChecked = (table, from = dict) => {
  const checked = { words: {}, phrases: {} };
  for (const [en, uses] of Object.entries(table)) {
    checked[/[\s-]/.test(en) ? "phrases" : "words"][en] = [uses].flat().map(use => {
      const [kind, irish] = use.split("|");
      return { kind, irish: irish ?? null };
    });
  }
  return { ...from, checked };
};
const SPORT = { feed: "gaa", section: "sport", topic: "sport" };
const NEWS = { feed: "news", section: "eire", topic: "eire" };
const EILE = { feed: "ents", section: "eile", topic: "eile" };
const WORLD = { feed: "news", section: "domhan", topic: "domhan" };

let failed = 0, passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
  } catch (err) {
    failed++;
    console.log(`FAIL ${name}\n     ${err.message}`);
  }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }
const markers = text => [...text.matchAll(/\[\[([^|\]]+)\|([^\]]+)\]\]/g)].map(m => ({ ga: m[1], en: m[2] }));
const level = (text, pct, ctx = NEWS) => words.buildLevel(text, pct, dict, { ctx });
const all = (text, ctx = NEWS) => [10, 25, 50].map(p => level(text, p, ctx));

// ---- Places ----

await test("'Minister steps down' gives no marker on down", async () => {
  for (const text of ["The Minister steps down after the report into the hospital was published today.",
    "He said he would step down soon."]) {
    for (const out of all(text)) assert(!markers(out).some(m => /^down$/i.test(m.en)), out);
  }
  assert(!/\|down\]\]/i.test(words.markHeadline("Minister steps down after report", dict, NEWS)), "headline");
});

await test("'Down win Ulster title' gives [[An Dún|Down]]", async () => {
  const h = words.markHeadline("Down win Ulster title", dict, SPORT);
  assert(h.includes("[[An Dún|Down]]"), h);
});

await test("'Clare O'Mahony' stays English", async () => {
  const text = "The singer Clare O'Mahony said the concert in the city was a great success for the band.";
  for (const out of all(text)) assert(!/\|Clare\]\]/.test(out), out);
  assert(!/\|Clare\]\]/.test(words.markHeadline("Clare O'Mahony wins award", dict, NEWS)), "headline");
});

await test("'Down Under' stays English", async () => {
  const text = "The family moved Down Under last year and the children started school in the new town.";
  for (const out of all(text)) assert(!/\|Down\]\]/.test(out), out);
});

await test("a lowercase place word is an ordinary word, never the place", async () => {
  // "trim" is on the risky list (Trim, Co Meath); try it with a place entry.
  const d = { ...dict, places: { ...dict.places, trim: "Baile Átha Troim" } };
  const lv = (t, p) => words.buildLevel(t, p, d, { ctx: NEWS });
  for (const p of [10, 25, 50]) {
    const out = await lv("They plan to trim the budget and cut the waiting lists at the hospital this year.", p);
    assert(!out.includes("Baile Átha Troim"), out);
  }
  assert(words.shouldTranslate("Trim", 10, "", d), "capital Trim is a place candidate");
  assert(!words.shouldTranslate("down", 50, "", dict), "lowercase down");
});

// ---- Phrases ----

await test("'the cost of living crisis' gives one phrase marker", async () => {
  const text = "Families say the cost of living crisis is the main issue as the election campaign gets under way.";
  const outs = all(text);
  for (const out of outs) assert(!markers(out).some(x => /^(cost|living)$/i.test(x.en)), out);
  for (const out of outs.slice(1)) {
    assert(markers(out).some(x => x.en === "cost of living" && x.ga === dict.overrides["cost of living"]), out);
  }
  const hy = level("Rising cost-of-living pressures were raised by every party at the meeting in the town.", 25);
  assert(markers(hy).some(x => x.en === "cost-of-living"), hy);
});

await test("a phrase that is a name keeps its capitals; a capitalised ordinary phrase stays English", async () => {
  const out = level("Talks on the Good Friday Agreement resumed in the city yesterday with all parties present.", 50);
  assert(out.includes("[[Comhaontú Aoine an Chéasta|Good Friday Agreement]]"), out);
  const name = level("The charity Mental Health Ireland said the report showed a sharp rise in demand.", 50);
  assert(!/\|Mental Health\]\]/.test(name), name);
});

// ---- Senses ----

// The dictionary with some senses approved, as Joe would tick them.
const withSenses = senses => ({ ...dict, senses });

await test("senses.json holds only entries Joe approved, and each loads", async () => {
  const raw = JSON.parse(readFileSync(new URL("../senses.json", import.meta.url), "utf-8"));
  assert(JSON.stringify(Object.keys(dict.senses).sort()) === JSON.stringify(Object.keys(raw).sort()), JSON.stringify(dict.senses));
});

await test("a section sense never lands on a verb: 'can match' in sport stays English", async () => {
  for (const pct of [10, 25, 50]) {
    const out = words.buildLevel("Ireland can match anyone on their day, and the first match of the series is on Friday at home.", pct, dict, { ctx: SPORT });
    assert(!/\|match\]\] anyone/.test(out), out);
  }
  const outs = [10, 25, 50].map(p => words.buildLevel("The first match of the series is on Friday evening at the ground in Dublin.", p, dict, { ctx: SPORT }));
  assert(outs.some(o => o.includes("[[cluiche|match]]")), outs.join("\n"));
});

await test("race meeting is one marker, rásaí, in text and headlines", async () => {
  const out = words.buildLevel("The jockey rode two winners at the race meeting in Listowel on Sunday afternoon.", 10, dict, { ctx: SPORT });
  assert(out.includes("[[rásaí|race meeting]]"), out);
  assert(words.markHeadline("Race meeting called off", dict, SPORT).includes("[[Rásaí|Race meeting]]"), "headline");
});

await test("loadSenses: a missing file is {}, a bad entry is skipped", async () => {
  const dir = mkdtempSync(join(tmpdir(), "senses-"));
  assert(JSON.stringify(loadSenses(pathToFileURL(join(dir, "none.json")))) === "{}", "missing");
  const f = join(dir, "senses.json");
  writeFileSync(f, JSON.stringify({ Pitch: { sport: "páirc" }, bad: { weather: "x" }, empty: { sport: "" }, former: { default: null } }));
  const warned = [];
  const got = loadSenses(pathToFileURL(f), m => warned.push(m));
  assert(JSON.stringify(got) === JSON.stringify({ pitch: { sport: "páirc" }, former: { default: null } }), JSON.stringify(got));
  assert(warned.length === 2, warned.join("; "));
});

await test("'a show' gives seó with an approved sense, English without one", async () => {
  const text = "She starred in a show at the theatre last night and the crowd loved every minute of it.";
  const d = withSenses({ show: { noun: "seó" } });
  const out = words.buildLevel(text, 50, d, { ctx: EILE });
  assert(out.includes("[[seó|show]]"), out);
  assert(!/léiríonn\|show/.test(out), out);
  // Without the sense there is no noun Irish for "show": it stays English
  // (the W9 check lands with the tiered ranking).
});

await test("'match' in an eile story is not marked once the null sense is approved", async () => {
  const d = withSenses({ match: { sport: "cluiche", default: null } });
  const text = "Officials will match the funding raised by the community group for the new playground.";
  for (const p of [10, 25, 50]) {
    const out = words.buildLevel(text, p, d, { ctx: EILE });
    assert(!/\|match\]\]/.test(out), out);
  }
  const sport = words.buildLevel("The match was played in heavy rain before a big crowd in the stadium.", 50, d, { ctx: SPORT });
  assert(sport.includes("[[cluiche|match]]"), sport);
});

await test("a sense wins over the dictionary in its section, and the feed wins over the topic", async () => {
  const d = withSenses({ title: { sport: "craobh", gaa: "corn" } });
  assert(words.dictionaryFor("title", { ctx: SPORT }, d).irish === "corn", "gaa feed");
  assert(words.dictionaryFor("title", { ctx: { feed: "rugby", topic: "sport" } }, d).irish === "craobh", "sport topic");
  assert(words.dictionaryFor("title", { ctx: NEWS }, d).irish === dict.overrides.title, "news falls to overrides");
});

await test("storyContext: a sport feed is sport whatever the category", async () => {
  const c = words.storyContext({ feed: "sport", section: "eile" });
  assert(c.topic === "sport", JSON.stringify(c));
  assert(words.storyContext({ feed: "news", section: "domhan" }).topic === "domhan", "domhan");
});

// ---- Tokens ----

await test("'Séamus' stays whole and is not marked", async () => {
  assert(words.tokenize("Séamus Ó Sé").join("|") === "Séamus| |Ó| |Sé", words.tokenize("Séamus Ó Sé").join("|"));
  for (const out of all("Séamus Coleman said the club had a great season and the squad was ready.")) {
    assert(out.startsWith("Séamus "), out);
    assert(!/amas|\|amus/.test(out), out);
  }
});

await test("gardaí, tánaiste and dáil match the never-translate list", async () => {
  for (const w of ["gardaí", "tánaiste", "dáil"]) assert(!words.shouldTranslate(w, 50, "", dict), w);
});

await test("apostrophes inside words stay, a trailing one is punctuation", async () => {
  assert(words.tokenize("O'Mahony's workers' café").join("|") === "O'Mahony's| |workers|'| |café",
    words.tokenize("O'Mahony's workers' café").join("|"));
});

// ---- Words never marked ----

await test("'year's' is not marked", async () => {
  for (const out of all("Last year's festival drew a big crowd and this year's event will be bigger again.")) {
    assert(!/\|[^\]]*['’]s\]\]/.test(out), out);
  }
});

await test("number words and particles are never marked", async () => {
  const text = "Two men and the first woman set off up the hill, then came back down and went away for three days.";
  for (const out of all(text)) {
    assert(!markers(out).some(m => /^(two|first|three|off|up|back|down|away)$/i.test(m.en)), out);
  }
});

await test("grammar words wait for Foundation", async () => {
  assert(!words.shouldTranslate("during", 10, "", dict), "during at 10");
  assert(words.shouldTranslate("during", 25, "", dict), "during at 25");
});

// ---- Ranking ----

await test("nouns first: Beginner marks bank and money, not accused", async () => {
  const text = "The bank had accused the men of stealing money from the project over several years.";
  const out = level(text, 10);
  const m = markers(out);
  assert(m.length > 0, out);
  assert(!m.some(x => /^(accused|stealing)$/.test(x.en)), out);
  assert(m.every(x => ["bank", "money", "men", "project", "years"].includes(x.en)), out);
});

await test("at Beginner no -ed words, even from the dictionary", async () => {
  const text = "The minister announced the plan and confirmed that the hospital opened a new ward. " +
    "Two people were injured and the road was closed for the day while crews worked on it.";
  const out = level(text, 10);
  assert(!markers(out).some(x => /ed$/.test(x.en)), out);
});

await test("a noun gets a noun: 'the show' and 'their return' never get verb Irish", async () => {
  for (const out of all("The show opened to good reviews and fans cheered their return to the stage after the break.", EILE)) {
    assert(!/(léiríonn|fill)\|(show|return)\]\]/.test(out), out);
    assert(!/\|return\]\]/.test(out) || out.includes("[[filleadh|return]]"), out);
  }
});

await test("'to help' is not given the noun cabhair; 'the help' can be", async () => {
  for (const out of all("Volunteers came to help families in the town after the flood damaged their homes.")) {
    assert(!/\|help\]\]/.test(out), out);
  }
  const ok = level("Families said the help from volunteers after the flood made a huge difference to them.", 50);
  assert(/\[\[cabhair\|help\]\]/.test(ok), ok);
});

await test("root verb forms are skipped (question 9): rises, spans, reflects", async () => {
  for (const out of all("Inflation rises again as the report reflects a crisis that spans the whole economy.")) {
    assert(!markers(out).some(x => /^(rises|reflects|spans)$/.test(x.en)), out);
  }
});

await test("short dictionary nouns count: 'pay' can be marked at Beginner (W4)", async () => {
  assert(words.shouldTranslate("pay", 10, "", dict), "pay is a Beginner candidate");
  assert(!words.shouldTranslate("yak", 25, "", dict), "a short word on no list is left out");
  const out = level("Staff voted to accept the offer on pay late on Thursday after a long debate.", 10);
  assert(/\[\[pá\|pay\]\]/.test(out), out);
});

await test("a word on none of the lists stays in English, at every level", async () => {
  const text = "The flibbet and the wozzle met the snorkle committee near the grobble, and a quimby sang.";
  const bare = withChecked({}, { ...dict, overrides: {}, extra: {}, senses: {} });
  for (const p of [10, 25, 50]) assert(words.buildLevel(text, p, bare, { ctx: NEWS }) === text, `marked at ${p}`);
});

// ---- Spacing ----

const LONG_TEXT = "The government said the budget would help families with the cost of housing this winter. " +
  "Officials expect the plan to reduce prices for workers and farmers across the country. " +
  "The minister told the meeting in the town that the hospital and the school would get more money. " +
  "Critics argued the measures were too small for people struggling with bills, rent and energy costs. " +
  "The report into the economy found that the year had been hard for every family and every business. " +
  "A spokesperson for the union said its members would vote on the offer at a meeting next week.";
const wordGaps = text => {
  const { markers: ms, words: n } = parseMarked(text);
  const gaps = [];
  let a = -1;
  for (const m of ms) { gaps.push(m.start - a - 1); a = m.end; }
  gaps.push(n - a - 1);
  return { ms, gaps };
};

await test("spacing: fewest words between markers and the repeat cap hold at every level", async () => {
  for (const p of [10, 25, 50]) {
    const out = level(LONG_TEXT, p);
    const { ms, gaps } = wordGaps(out);
    const r = words.LEVEL_RULES[p];
    assert(gaps.slice(1, -1).every(g => g >= r.minBetween), `${p}: ${gaps.join(",")} ${out}`);
    const seen = {};
    for (const m of ms) seen[m.en.toLowerCase()] = (seen[m.en.toLowerCase()] || 0) + 1;
    assert(Object.values(seen).every(n => n <= r.repeatCap), `${p}: ${JSON.stringify(seen)}`);
  }
});

await test("Beginner: one marker per sentence under 20 words, and dictionary Irish only", async () => {
  const out = level(LONG_TEXT, 10);
  const { ms } = wordGaps(out);
  assert(ms.length >= 4, out);
  for (const m of ms) {
    const key = m.en.toLowerCase().split(/[\s-]+/).join(" ");
    assert(dict.overrides[key] !== undefined || Object.values(dict.places).includes(m.ga) || Object.values(dict.towns).includes(m.ga), `${m.en}=${m.ga} not from the dictionary`);
  }
  for (const sentence of LONG_TEXT.split(/(?<=\.) /)) {
    const marked = level(sentence, 10);
    assert(markers(marked).length <= 1, marked);
  }
});

await test("no long gaps: the longest stretch with no marker stays under the level limit here", async () => {
  for (const p of [10, 25, 50]) {
    const { gaps } = wordGaps(level(LONG_TEXT, p));
    assert(Math.max(...gaps) <= words.LEVEL_RULES[p].maxGap, `${p}: ${gaps.join(",")}`);
  }
});

await test("a word that does not fit gives way to another word nearby", async () => {
  const text = "Residents of the valley said the pylon and the turbine were built near the lake without any warning.";
  const out = words.buildLevel(text, 50, withChecked({ pylon: "verb|piolónaigh", turbine: "noun|tuirbín" }), { ctx: NEWS });
  assert(out.includes("[[tuirbín|turbine]]"), out);
  assert(!out.includes("|pylon]]"), out);
});

await test("Foundation uses the checked list only where the dictionary leaves a gap", async () => {
  const nouns = { families: "noun|teaghlaigh", officials: "noun|oifigigh", critics: "noun|criticeoirí", bills: "noun|billí",
    members: "noun|baill", squad: "noun|painéal", beach: "noun|trá", ball: "noun|liathróid", coach: "noun|traenálaí", energy: "noun|fuinneamh" };
  // Without the extra list, which would help both texts.
  const d = withChecked(nouns, { ...dict, extra: {} }), none = withChecked({}, { ...dict, extra: {} });
  // Dictionary words all through: the checked list adds nothing.
  assert(words.buildLevel(LONG_TEXT, 25, d, { ctx: NEWS }) === words.buildLevel(LONG_TEXT, 25, none, { ctx: NEWS }), "used on a dictionary-rich text");
  // A long stretch with no dictionary word: checked nouns may close it.
  const sparse = "The squad trained on the beach with the ball before the visit, and the result was a deal on the pitch, " +
    "said the coach, who praised the squad for their life and energy over the long months of preparation.";
  const out = words.buildLevel(sparse, 25, d, { ctx: SPORT });
  assert(markers(out).some(m => nouns[m.en]), out);
  // Verbs wait for Intermediate.
  const verb = withChecked({ trained: "past|thraenáil" }, { ...dict, extra: {} });
  assert(!/\|trained\]\]/.test(words.buildLevel(sparse, 25, verb, { ctx: SPORT })), "a verb at Foundation");
});

await test("Beginner never uses the checked list", async () => {
  for (const [t, ctx] of [[LONG_TEXT, NEWS], ["The squad trained on the beach with the ball before the visit.", SPORT]]) {
    assert(words.buildLevel(t, 10, withChecked({}), { ctx }) === level(t, 10, ctx), t);
  }
});

// ---- Headlines ----

await test("headlines: never side by side, nouns only", async () => {
  const h = words.markHeadline("Four people killed in Kyiv", dict, NEWS);
  assert(!/maraíodh/.test(h), h);
  const vw = words.markHeadline("VW profit warning hits shares", dict, NEWS);
  assert(!/\]\] \[\[/.test(vw), vw);
  assert(/\[\[/.test(vw), vw);
});

await test("headlines: a capital mid-headline is a name (Katie Price, Fair City, White House)", async () => {
  for (const t of ["Katie Price to appear in court", "Fair City star leaves soap", "White House says talks to continue",
    "Culture Night events across the country"]) {
    const h = words.markHeadline(t, dict, EILE);
    assert(!/\|(Price|City|House|Night)\]\]/.test(h), h);
  }
  const ok = words.markHeadline("Analysis: Budget brings little for renters", dict, NEWS);
  assert(ok.includes("[[Buiséad|Budget]]"), ok);
});

await test("headlines: three-letter dictionary nouns count, verbs and months do not", async () => {
  const h = words.markHeadline("Pay deal agreed for nurses after long talks", dict, NEWS);
  assert(h.includes("[[Pá|Pay]]"), h);
  const v = words.markHeadline("Government announced plan to show new rules", dict, NEWS);
  assert(!/d'fhógair|léiríonn/.test(v), v);
  const m = words.markHeadline("February rents rise again", dict, NEWS);
  assert(!/Mí Feabhra/.test(m), m);
});

await test("headlines: an approved sense comes before the dictionary", async () => {
  const d = { ...dict, senses: { title: { sport: "craobh" } } };
  const h = words.markHeadline("Kerry win the title in Croke Park", d, SPORT);
  assert(h.includes("[[craobh|title]]"), h);
});

// ---- Irish form ----

await test("matchCase keeps the Irish capitals and follows the English for the rest", async () => {
  assert(words.matchCase("january", "Mí Eanáir") === "Mí Eanáir", "Mí Eanáir");
  assert(words.matchCase("language", "Gaeilge") === "Gaeilge", "Gaeilge");
  assert(words.matchCase("Prices", "praghsanna") === "Praghsanna", "sentence start");
  assert(words.matchCase("prices", "praghsanna") === "praghsanna", "plain word");
});

// ---- The checked list ----

await test("the checked list loads with nothing skipped, and every kind has a rule", async () => {
  const warned = [];
  const checked = loadChecked(undefined, m => warned.push(m));
  assert(!warned.length, warned.slice(0, 3).join(" / "));
  assert(Object.keys(checked.words).length > 1500 && Object.keys(checked.phrases).length > 50, "the shipped list");
  for (const [en, uses] of [...Object.entries(checked.words), ...Object.entries(checked.phrases)]) {
    for (const e of uses) assert(CHECKED_KINDS.has(e.kind), `${en}: ${e.kind}`);
  }
});

await test("loadChecked: a missing file stops the run, a bad group or entry is skipped", async () => {
  const dir = mkdtempSync(join(tmpdir(), "checked-"));
  let stopped = false;
  try { loadChecked(pathToFileURL(join(dir, "none.json"))); } catch { stopped = true; }
  assert(stopped, "missing file");
  const f = join(dir, "checked.json"), warned = [];
  writeFileSync(f, JSON.stringify({
    _about: "notes", noun: { " Kettle ": "citeal", empty: " ", pipe: "a|b" }, "noun, in sport": { cup: "corn" },
    "noun, not in sport": { cup: "cupán" }, "noun, in weather": { rain: "báisteach" }, gerund: { x: "y" },
    phrase: { "under way": "ar siúl" }, "leave in English": { "used to": "" },
  }));
  const got = loadChecked(pathToFileURL(f), m => warned.push(m));
  assert(warned.length === 4, warned.join(" / "));
  assert(JSON.stringify(got.words) === JSON.stringify({ kettle: [{ kind: "noun", irish: "citeal" }],
    cup: [{ kind: "noun", irish: "corn", only: ["sport"] }, { kind: "noun", irish: "cupán", not: ["sport"] }] }), JSON.stringify(got.words));
  assert(got.phrases["under way"][0].irish === "ar siúl" && got.phrases["used to"][0].irish === null, JSON.stringify(got.phrases));
  const set = words.wordSetting(["the", " ", "cup"], 2, 2, "cup");
  assert(words.checkedFor("cup", set, { checked: got }, SPORT).irish === "corn", "sport");
  assert(words.checkedFor("cup", set, { checked: got }, NEWS).irish === "cupán", "news");
  assert(words.checkedFor("constructor", set, { checked: got }, NEWS) === undefined, "no prototype");
});

await test("wrong pairs that were once published are on none of the lists", async () => {
  const listed = listedPairs(dict);
  const back = KNOWN_WRONG.filter(([en, ga, topic]) => !topic && listed(en, ga));
  assert(!back.length, back.map(p => p.join("=")).join(", "));
});

await test("each kind of checked word is used only where it fits", async () => {
  const d = withChecked({
    harvest: "noun|fómhar", wins: "noun|buanna", writing: "noun|scríbhneoireacht", call: "clear noun|cinneadh",
    weak: "adjective|lag", clean: "adjective|glan", past: "before its noun|seo caite", build: "verb|tóg", hit: "verb after to|buail",
    allows: "present|ceadaíonn", works: "clear present|oibríonn", told: ["past|d'inis", "done|inste"],
    released: ["past|d'eisigh", "done|eisithe"], individual: "before its noun|aonair",
    "under way": "phrase|ar siúl", "used to": "leave in English",
  }, { ...dict, overrides: {}, extra: {}, senses: {} });
  const cases = [
    ["harvest", "The harvest was late.", "fómhar"], ["harvest", "They harvest barley.", null], ["harvest", "Crews will harvest barley.", null],
    ["wins", "It was one of many wins for them.", "buanna"], ["wins", "On Sunday Kerry wins again.", null], ["wins", "Whoever wins the cup.", null],
    ["writing", "The writing was clear.", "scríbhneoireacht"], ["writing", "She was writing plays.", null],
    ["call", "It was a tough call.", "cinneadh"], ["call", "Critics call it madness.", null], ["call", "The call centre shut.", null],
    ["weak", "The weak bridge fell.", "lag"], ["clean", "Volunteers want to clean beaches.", null],
    ["past", "In the past week.", "seo caite"], ["past", "He ran past defenders.", null],
    ["individual", "It was an individual prize.", "aonair"], ["individual", "The individual directly involved left.", null],
    ["build", "Officials want to build houses.", "tóg"], ["build", "The build took ages.", null],
    ["build", "On Friday they could not build houses.", "tóg"], ["build", "Crews couldn't quickly build houses.", "tóg"],
    ["harvest", "Crews won't harvest barley.", null],
    ["hit", "He tried to hit it.", "buail"], ["hit", "They hit the bar.", null],
    ["allows", "On Friday Brussels allows the merger.", "ceadaíonn"],
    ["works", "In Limerick she works hard.", "oibríonn"], ["works", "The works began.", null],
    ["told", "On Monday he told reporters.", "d'inis"], ["told", "The court was told lies.", "inste"],
    ["released", "Later they released songs.", "d'eisigh"], ["released", "Songs were quietly released.", "eisithe"],
    ["released", "Songs released by them.", "eisithe"], ["released", "The company's released songs.", null],
    ["released", "Later they had already released songs.", "eisithe"], ["released", "She sang a newly released Dylan song.", "eisithe"],
    ["released", "Newly released figures were grim.", "eisithe"], ["released", "The label in July released a song.", "d'eisigh"],
    ["under way", "The work is under way.", "ar siúl"], ["used", "They used to sing.", null],
  ];
  for (const [en, text, want] of cases) {
    const got = markers(words.buildLevel(text, 50, d, { ctx: NEWS })).find(m => m.en === en)?.ga ?? null;
    assert(got === want, `${en} in "${text}": ${got}, wanted ${want}`);
  }
});

await test("Joe's words come before the checked list", async () => {
  const d = withChecked({ hospital: "noun|spidéal", kettle: "noun|citeal" });
  const out = words.buildLevel("The hospital was closed. He put the kettle on a table beside the lamp.", 50, d, { ctx: NEWS });
  assert(out.includes("[[ospidéal|hospital]]") && !out.includes("spidéal|hospital]]".replace("sp", "[[sp")), out);
});

await test("A word stays in English where it means something else", async () => {
  // [word, sentence, marked?, topic]: real sentences from the archive.
  const cases = [
    ["hard", "It was hard work.", true], ["hard", "It is hard to see it working.", false], ["short", "It was a short meeting.", true], ["short", "They fell short in the final.", false],
    ["clear", "The rules are clear.", true], ["clear", "They are three points clear of Bohemians.", false, SPORT], ["common", "It is a common mistake.", true], ["common", "They have a lot in common.", false],
    ["further", "They need further help.", true], ["further", "They came from further afield.", false], ["old", "It was an old camera.", true], ["old", "The 23-year old midwife is from Cork.", false],
    ["meet", "He will meet Mr Putin.", true], ["meet", "The committee will meet on Tuesday.", false], ["meet", "The water failed to meet EPA standards.", false],
    ["appear", "He is due to appear before a sitting of the court.", true], ["appear", "The tower did not appear damaged.", false],
    ["look", "We need to look at the figures.", true], ["look", "You look so silly.", false], ["push", "It would only push up the price of homes.", false],
    ["opposition", "The opposition won the vote.", true], ["opposition", "They voiced their opposition to the visit.", false], ["order", "The order was signed.", true], ["order", "The band is last in the running order.", false],
    ["face", "He had injuries to his face.", true], ["face", "That is the problem Ireland face.", false], ["reflection", "It is a reflection of the mirror.", false],
    ["settle", "They had to settle for a point.", false], ["faith", "They spoke in good faith.", false], ["way", "And by the way they are here.", false],
    ["missing", "The child is missing.", true], ["missing", "He is missing out on the game.", false], ["high", "It was a high price.", true], ["high", "Shares hit a record high.", false], ["near", "The price is near the $85 mark.", false],
    ["scene", "Police are at the scene.", true], ["scene", "He burst onto the rap scene.", false], ["conditions", "The conditions were poor.", true], ["conditions", "She has two medical conditions.", false],
    ["players", "The players trained today.", true, SPORT], ["players", "He is one of the best traditional players of his time.", false, EILE],
    ["support", "They fully support the plan.", false], ["campaign", "He continues to campaign for change.", false], ["meeting", "She spoke after meeting for an hour.", false],
    ["broken", "The house was broken into.", false], ["start", "It was the start of the season.", true], ["start", "He made his first start since January.", false, SPORT],
    ["moment", "It was a great moment.", true], ["moment", "He is at home at the moment.", false], ["part of", "There was no malice on the part of the paper.", false], ["cloverhill", "He was taken to Cloverhill Prison.", false],
    ["challenge", "It is a big challenge.", true], ["challenge", "He was booked for a late challenge on Palmer.", false, SPORT],
    ["room", "She sat in her room.", true], ["room", "There is no room for doubt.", false], ["fashion", "She works in fashion.", true, EILE], ["fashion", "They won in dramatic fashion.", false, SPORT],
    ["hand", "He was hurt in the hand.", true], ["hand", "On the other hand, it is cheap.", false],
    ["full", "He read the full report.", true], ["full", "There is a full moon tonight.", false],
    ["live", "They live in Galway.", true], ["live", "These are the times we live in.", false],
    ["application", "She made a planning application.", true], ["application", "It is a childcare management application.", false],
    ["attacks", "There were attacks on the city.", true], ["attacks", "He has had two heart attacks.", false],
    ["agency", "The space agency said so.", true], ["agency", "He joined in free agency.", false],
    ["association", "The association said no.", true], ["association", "A similar festive association was seen among boys.", false],
    ["association", "He is against the association of buildings with injustice.", false],
    ["long", "It was a long day.", true], ["long", "It can go on as long as a deal is done.", false],
    ["many", "There were as many as 50 leaders there.", false],
    ["free", "The free concert is on Friday.", true], ["free", "It is now online for free.", false],
    ["connection", "There is a strong connection to home.", true], ["connection", "A man was charged in connection with the attack.", false],
    ["person", "One person was hurt.", true], ["person", "They met in person on Monday.", false],
    ["event", "It was a big event.", true], ["event", "He has a plan in the event of a win.", false],
    ["respect", "He spoke with great respect.", true], ["respect", "Orders were made in respect of three children.", false],
    ["cards", "He sent the cards by post.", true], ["cards", "A rematch could be on the cards.", false],
    ["points", "They won by two points.", true, SPORT], ["points", "There are different points of view.", false], ["points", "There are different points of view.", false, SPORT],
    ["learn", "He had to learn how to cook.", true], ["learn", "He was sad to learn of her death.", false],
    ["place", "It is a quiet place.", true], ["place", "Why was it said in the first place?", false], ["place", "The match is taking place in Namibia.", false],
    ["region", "It is a cold region.", true], ["region", "It cost in the region of €3,000.", false], ["region", "It is in the region of Valencia.", true],
    ["state", "He lives in the state of Maine.", true], ["state", "They declared a state of emergency.", false],
    ["close", "Prices rose to close to the level of last year.", false], ["large", "By and large, they are happy.", false],
    ["all", "He was tired after all the games.", true], ["all", "The building had after all kept its hopes.", false], ["all", "First of all, he is well.", false],
    ["company", "The company said no.", true], ["company", "We are in the company of a great writer.", false],
    ["hand", "He was on hand to help.", false], ["work", "She tried to work out what was wrong.", false], ["long", "It will be better in the long run.", false],
    ["denied", "He denied it was murder.", true], ["denied", "The keeper denied Tielemans with a leg.", false, SPORT], ["deny", "He was up to the mark to deny him.", false, SPORT],
    ["direction", "It is a step in the right direction.", true], ["direction", "They kept to the direction of the court.", false],
    ["direction", "The strikes came at President Donald Trump's direction.", false, WORLD],
    ["presentation", "He gave a presentation about the plan.", true], ["presentation", "He made a pre-match presentation to the star.", false, SPORT],
    ["never", "She has never lost a race.", false], ["nothing", "There is nothing to say.", false], ["no longer", "He is no longer part of the group.", false],
    ["bill", "The bill passed by 86 votes.", true], ["bill", "She played on the same bill as Bob Dylan.", false], ["bill", "He would certainly fit the bill.", false],
    ["poll", "The latest Gallup poll put the No side ahead.", true], ["poll", "He won his seat by topping the poll.", false], ["polls", "Israel heads to the polls today.", false],
    ["driver", "The driver of the van was hurt.", true], ["driver", "Food is the main driver of inflation.", false], ["drivers", "The drivers of homelessness have changed.", false],
    ["collection", "It is a collection of short stories.", true], ["collection", "Firms have problems with waste collection.", false],
    ["like", "It looked like a dream.", true], ["like", "It is all I'd like to do this year.", false], ["vote", "The vote was close.", true], ["vote", "People turned out and vote for him.", false],
    ["house", "It was built to temporarily house people.", false], ["visit", "He will soon visit China.", false],
    ["strike", "Workers plan to take strike action on Wednesday.", true], ["strike", "He scored with a stunning strike.", false, SPORT],
    ["strike", "Six people died in the strike.", false, WORLD], ["strike", "He was hurt in a drone strike.", false],
    ["goal", "The goal came late.", true, SPORT], ["goal", "The goal of the war is unclear.", false, WORLD],
    ["official", "The official report is out.", true], ["official", "A White House official has said so.", false],
    ["public", "It was a public meeting.", true], ["public", "Officers appealed to the public.", false],
    ["international", "It was an international crisis.", true], ["international", "The former Ireland international Jack Moylan is back.", false],
    ["south", "Snow fell in the south.", true], ["south", "He lives in south London.", true], ["south", "The trains crashed south of Madrid.", false],
    ["daily", "It has a daily service.", true], ["daily", "The bridge carries 160,000 vehicles daily.", false],
    ["open", "The door was open.", true], ["open", "The cinema will open in May.", false], ["open", "He wants to open a shop.", false],
    ["killed", "Two people were killed.", true], ["killed", "The strikes killed 16 people.", false],
    ["injured", "He was badly injured.", true], ["injured", "The blast shook homes and injured dozens.", false],
    ["determined", "She is determined to win.", true], ["determined", "The cause is yet to be determined.", false],
    ["critical", "It is a critical time.", true], ["critical", "He was critical of the plan.", false], ["critical", "She is in a critical condition.", false],
    ["patient", "The patient was moved.", true], ["patient", "The fans must be patient.", false],
    ["environment", "Peat is bad for the environment.", true], ["environment", "It is a safe environment for them.", false],
    ["capacity", "They have the capacity to win.", true], ["capacity", "The ground has a capacity of 4,500.", false],
    ["pair", "The pair spoke for an hour.", true], ["pair", "He wore a pair of jeans.", false],
    ["fire", "They put out the fire.", true], ["fire", "A gunman opened fire at a school.", false],
    ["break", "They led at the break.", true, SPORT], ["break", "He made a break of 92.", false, SPORT],
    ["bank", "The bank raised its rates.", true], ["bank", "He stood on the eastern bank of the river.", false],
    ["appeal", "He lost his appeal against the ban.", true], ["appeal", "They made an appeal for witnesses.", false],
    ["principal", "The principal was pleased.", true], ["principal", "She had a principal role.", false],
    ["quality", "The quality of the water is poor.", true], ["quality", "They want quality time together.", false],
    ["shares", "The shares fell.", true, EILE], ["shares", "On Monday Kate shares her tips.", false, EILE],
    ["meeting", "The meeting was short.", true], ["meeting", "He left without meeting Mr Kim.", false],
    ["published", "On Friday Munster published the findings.", true], ["published", "The study, published in a journal, is long.", false],
    ["published", "She read from her recently published memoir.", false], ["confirmed", "There were 10,000 confirmed cases.", false],
    ["runs", "The market runs from noon.", false], ["bond", "It hit government bond prices.", false],
    ["breakdown", "They won the ball at the breakdown.", false, SPORT],
    ["Monaghan", "They played in Monaghan last year.", true, SPORT], ["Monaghan", "She replaces the injured Sam Monaghan today.", false, SPORT],
    ["Ennis", "He told Mr Ennis about it.", false], ["Louth", "It happened in Co Louth last night.", true],
    ["job", "She left her job last week.", true], ["job", "He did a fabulous job on him.", false], ["job", "Haaland finished the job for City.", false],
    ["winner", "The winner of the prize is Irish.", true], ["winner", "Keegan scored a late winner.", false, SPORT],
    ["number", "The number of cars rose.", true], ["number", "He is the world number one.", false, SPORT],
    ["subject", "The subject of the film is love.", true], ["subject", "The deal is subject to approval.", false],
    ["all", "She saw them all.", true], ["all", "It rained all over the country.", false],
    ["through", "They walked through the park.", true], ["through", "Derry made it through to the final.", false, SPORT],
    ["paid", "The bill was paid in full.", true], ["paid", "Tributes have been paid to them.", false],
    ["track", "It is a new track.", true, EILE], ["track", "The plan is on track.", false, EILE],
    ["call", "He made a call.", true], ["call", "She made the call to retire.", false],
    ["class", "The class was full.", true], ["class", "There was a gulf in class.", false, SPORT],
    ["drive", "They have to drive a van.", true], ["drive", "It will drive me mad.", false],
    ["drop", "The drop was sudden.", true], ["drop", "It needs a drop of blood.", false],
    ["edge", "He stood at the edge of the box.", true], ["edge", "They lost their edge in the game.", false],
    ["free", "He was declared free.", true], ["free", "Mahony put over a late free.", false, SPORT],
    ["shot", "He heard the shot.", true], ["shot", "Two officials were among those shot.", false],
    ["degree", "She was given her degree in May.", true], ["degree", "There was a degree of hope.", false],
    ["novel", "Her novel is out now.", true], ["novel", "The birds are novel in that way.", false],
    ["changes", "The changes were small.", true], ["changes", "Now everything changes for them.", false],
    ["cost", "The cost was high.", true], ["cost", "Tickets cost €9 at the door.", false],
    ["pay", "Their pay was cut.", true], ["pay", "Students pay as much as they can.", false],
    ["support", "They need its support now.", true], ["support", "The gardaí support a work-to-rule.", false],
    ["country", "It is a small country.", true], ["country", "She is a country music star.", false],
    ["range", "They have a wide range of books.", true], ["range", "He scored from close range.", false, SPORT],
    ["treatment", "He is in hospital for treatment.", true], ["treatment", "They got preferential treatment.", false],
    ["cabinet", "The cabinet met today.", true], ["cabinet", "The club has a full trophy cabinet.", false, SPORT],
    ["balance", "They want a better balance.", true], ["balance", "The tie hangs in the balance.", false, SPORT],
    ["around", "They walked around the park.", true], ["around", "It is different this time around.", false],
    ["opened", "The shop opened its doors.", true], ["opened", "A gunman opened fire at them.", false],
    ["future", "They talked about the future.", true], ["future", "They fear for future generations.", false],
    ["absence", "There is an absence of evidence.", true], ["absence", "It is his first absence this year.", false],
    ["figures", "The figures rose in May.", true], ["figures", "Some senior Government figures disagree.", false],
    ["score", "The final score was 3-1.", true, SPORT], ["score", "Then Azaz score as Saints sink.", false, SPORT],
    ["party", "The party won 20 seats.", true], ["party", "There was a shooting at a block party.", false],
    ["Down", "He is from Down originally.", true], ["Down", "She has Down syndrome.", false],
  ];
  for (const [en, text, want, ctx = NEWS] of cases) {
    const key = en.toLowerCase(), tokens = words.tokenize(text);
    const got = words.rankedUnits(tokens, words.candidateUnits(tokens, 50, dict, ctx), 50, dict, ctx).find(u => u.key === key);
    assert(!!got === want, `${en} in "${text}": ${got ? got.hit.irish : "English"}`);
  }
  // Headlines follow the same rules.
  for (const [title, ctx] of [
    ["Russian drone strike on depot", WORLD], ["Shot putter injured south of Madrid", WORLD], ["Trump opens fire on critics", WORLD],
    ["Pope plans gradual return to duties", WORLD], ["Ahern questions logic over Commission", NEWS], ["Forde talks toughest opponent", SPORT],
    ["Medical scientists vote for industrial action", NEWS], ["PSNI arrest man in Newry", NEWS], ["City and Chelsea share spoils", SPORT],
    ["Last orders before final whistle", SPORT], ["Honesty cost him a penalty", SPORT], ["Lights up as U2 score a top 10 album", EILE],
  ]) {
    const marked = words.markHeadline(title, dict, ctx);
    assert(!/\|(strike|south|fire|plans|questions|talks|vote|arrest|city|final|cost|score)\]\]/i.test(marked), marked);
  }
});

await test("A surname that is also a place stays in English once the story names the person", async () => {
  const story = { title: "Bray on her new show", text: "Gemma Bray has a new show. It is on in Monaghan, says Bray.", rss: "Bray says it is on in Monaghan.", ctx: EILE };
  const all = JSON.stringify(words.markStory(story, dict));
  assert(!/\|Bray\]\]/.test(all) && /\|Monaghan\]\]/.test(all), all);
});

// ---- Categories ----

await test("categories match whole words: Darts is not arts, Stardust is not us", async () => {
  assert(catInfo("Darts") === null, JSON.stringify(catInfo("Darts")));
  assert(catInfo("Stardust") === null, JSON.stringify(catInfo("Stardust")));
  assert(catInfo("Agriculture") === null, JSON.stringify(catInfo("Agriculture")));
  assert(catInfo("World Cup 2026")?.[1] === "sport", JSON.stringify(catInfo("World Cup 2026")));
  assert(catInfo("USA")?.[1] === "domhan", JSON.stringify(catInfo("USA")));
  assert(catInfo("Northern Ireland")?.[0] === "Tuaisceart Éireann", JSON.stringify(catInfo("Northern Ireland")));
});

// ---- Review fixes (one case per confirmed defect) ----

// The text with every marker replaced by its English, as App.jsx reads it.
const appStrip = t => t.replace(/\[\[([^\|]+)\|([^\]]+)\]\]/g, "$2");

await test("G22: 'constructor' stays English, in text and headline", async () => {
  const text = "The constructor of the stadium said the new roof would be finished before the winter.";
  for (const out of all(text)) assert(!/native code|\|constructor\]\]/.test(out), out);
  const h = words.markHeadline("New constructor for stadium", dict, NEWS);
  assert(!/native code|\|constructor\]\]/.test(h), h);
  // A plain object dictionary (as the tests build them) is safe too.
  const plain = { ...dict, overrides: { ...dict.overrides }, places: { ...dict.places } };
  assert(words.dictionaryFor("constructor", {}, plain) === undefined, "plain object");
});

await test("G13: tokens with a digit and the currency 'won' are never marked", async () => {
  for (const tok of ["21st", "45pm", "75million", "1980s", "u003EWill", "16bn"]) {
    for (const p of [10, 25, 50]) assert(!words.shouldTranslate(tok, p, "", dict), `${tok} at ${p}`);
  }
  const text = "Samsung said profit reached 107.4 trillion won this year, and the 21st report starts at 7.45pm with £10.75million in sales.";
  for (const out of all(text)) assert(!/\|(won|21st|45pm|75million)\]\]/.test(out), out);
  const h = words.markHeadline("Samsung profit hits 100 trillion won", dict, NEWS);
  assert(!/\|won\]\]/.test(h), h);
  // Won as a verb still can be (Intermediate).
  assert(words.shouldTranslate("won", 50, "", dict, { prev: "Kerry" }), "Kerry won");
});

await test("G14: pronouns, auxiliaries, question words and contractions are never marked", async () => {
  const text = "What the council did for them was where both sides agreed, being careful, and it hasn't changed what they're doing.";
  for (const out of all(text)) {
    assert(!markers(out).some(m => /^(what|did|them|where|both|being|hasn't|they're)$/i.test(m.en)), out);
  }
  for (const w of ["him", "themselves", "does", "how", "why", "such", "isn't", "we'll"]) {
    assert(!words.shouldTranslate(w, 50, "", dict), w);
  }
});

await test("G19: a word in square brackets is never marked", async () => {
  const text = "Officials said [people] and [money] would follow, and the [team] at the margins [higher yields] would help the city.";
  for (const out of all(text)) {
    assert(!out.includes("[[["), out);
    assert(appStrip(out) === text, out);
  }
  const h = words.markHeadline("Club says [team] will play", dict, SPORT);
  assert(!h.includes("[[[") && appStrip(h) === "Club says [team] will play", h);
});

await test("G4: a word joined by a hyphen is never marked on its own", async () => {
  const text = "The club got a nine-month transfer ban and a two-year partnership deal, and the long-awaited " +
    "quarter-final stages of the All-Ireland title race start on a topsy-turvy day for the 28-year-old player.";
  for (const out of all(text)) {
    assert(!markers(out).some(m => /^(month|year|final|awaited|long|topsy|old|Ireland|two|nine)$/i.test(m.en)), out);
  }
  for (const t of ["All-Ireland title defence for Kerry", "Seanad bye-election date set", "Three-car crash on motorway"]) {
    const h = words.markHeadline(t, dict, NEWS);
    assert(!/\|(Ireland|election|car)\]\]/.test(h), h);
  }
  // A spaced dash does not join, and dictionary hyphen phrases still match.
  const sp = level("Rising cost-of-living pressures were raised by every party at the meeting in the town.", 25);
  assert(markers(sp).some(x => x.en === "cost-of-living"), sp);
});

await test("G15: a plural possessive is never marked; a word before a closing quote can be", async () => {
  for (const out of all("The members' bar reopened and staff with five years’ experience said the families' view mattered.")) {
    assert(!markers(out).some(m => /^(members|years|families)$/i.test(m.en)), out);
  }
  const t = words.tokenize("He said some 'individual players' are uncomfortable.");
  const i = t.indexOf("players");
  assert(!words.pluralPossessive(t, i), "closing quote");
  const p = words.tokenize("The players' union met.");
  assert(words.pluralPossessive(p, p.indexOf("players")), "possessive");
});

await test("Logainm towns: a capital, not after another capital, never in a world story", async () => {
  const WORLD = { feed: "world", section: "domhan", topic: "domhan" };
  assert(dict.towns.mallow === "Mala" && dict.towns.birr === "Biorra" && dict.towns.parsonstown === "Biorra", "towns loaded, X or Y split");
  assert(dict.towns.swords === undefined && dict.places.swords === "Sord", "places.json wins");
  for (const k of ["park", "rush", "hospital", "ballon", "newcastle", "the rock", "white house"]) assert(dict.towns[k] === undefined, `${k} is skipped`);
  assert(words.placeFor("Mallow", "", dict) === "Mala", "Mallow");
  assert(words.placeFor("mallow", "", dict) === undefined, "lowercase mallow");
  assert(words.placeFor("Mallow", "", dict, { ctx: WORLD }) === undefined, "not in a world story");
  assert(words.placeFor("Lucan", "said", dict, { before: "Mr" }) === undefined, "Mr Lucan");
  assert(words.placeFor("Lucan", "", dict, { before: "In" }) === "Leamhcán", "In Lucan");
  assert(words.placeFor("Lucan", "Road", dict) === undefined, "Lucan Road");
  const out = level("A new school will open in Mount Merrion and later in Mallow, the council said.", 50);
  assert(out.includes("[[Cnoc Mhuirfean|Mount Merrion]]") && out.includes("[[Mala|Mallow]]"), out);
  const world = level("Talks went on in the White House and in Kells, Minnesota.", 50, WORLD);
  assert(!/\|(White House|Kells)\]\]/.test(world), world);
  assert(words.markHeadline("Man charged after Mallow shop raid", dict, NEWS).includes("[[Mala|Mallow]]"), "headline");
});

await test("G2: a place followed by a capital is part of a name; a county word keeps it", async () => {
  const text = "Fans saw Drogheda United face Derry City and Sligo Rovers, while boxers Tyrone McKenna and others " +
    "met at Kildare Street and in Armagh City before Clare County Council spoke about Cork, Galway, Tyrone and Connacht.";
  for (const out of all(text, SPORT)) {
    assert(!/\|(Drogheda|Derry|Sligo|Kildare|Armagh)\]\]/.test(out), out);
    assert(!/Tír Eoghain\|Tyrone\]\] McKenna/.test(out), out);
  }
  assert(words.placeFor("Tyrone", "", dict) !== undefined, "Tyrone before a comma is the county");
  assert(words.placeFor("Clare", "County", dict) !== undefined, "Clare County Council");
  assert(words.placeFor("Derry", "City", dict) === undefined, "Derry City");
  for (const t of ["Galway United 0-2 Derry City", "Cork Jazz Festival returns", "Ulster Unionists pick leader"]) {
    const h = words.markHeadline(t, dict, SPORT);
    assert(!/\|(Galway|Derry|Cork|Ulster)\]\]/.test(h), h);
  }
});

await test("G3: the first word of a name at the start of a headline stays English", async () => {
  for (const t of ["Premier League: Man United 0-1 Man City recap", "World Cup play-off draw made",
    "South Africa power past Wales", "West Bank sanctions agreed", "Report released - Law Society"]) {
    const h = words.markHeadline(t, dict, SPORT);
    assert(!/\|(Man|World|South|West|Law)\]\]/.test(h), h);
  }
  const ok = words.markHeadline("Analysis: Budget brings little for renters", dict, NEWS);
  assert(ok.includes("[[Buiséad|Budget]]"), ok);
});

await test("G1: a noun/verb word after to, a modal, has or a pronoun keeps no noun Irish", async () => {
  const text = "Officials failed to pay a 1% rise and travelled to witness Marine One land. It plans to operate, " +
    "and the firm could flood the market, while Met Éireann has forecast rain. I will match it. " +
    "They hope to pressure Andy Burnham and look forward to meeting them to experience Donegal.";
  for (const out of all(text)) {
    assert(!markers(out).some(m => /^(pay|witness|plans|flood|forecast|match|pressure|meeting|experience)$/i.test(m.en)), out);
  }
  // Nouns stay nouns: "to hospital.", "the pay", "a meeting".
  const ok = level("He was taken to hospital. The pay rise was agreed at a meeting of the union in the city.", 10);
  assert(/\|(hospital|pay|meeting)\]\]/.test(ok), ok);
});

await test("G6: final, sound and capital before a noun stay English; the final itself can be marked", async () => {
  const text = "On the final day of play, in their final game, capital punishment and a sound foundation were discussed.";
  for (const out of all(text, SPORT)) assert(!/\|(final|capital|sound)\]\]/.test(out), out);
  const ok = level("Kerry beat Dublin in the final. Fans travelled to the capital for the game against Mayo.", 10, SPORT);
  assert(/\[\[cluiche ceannais\|final\]\]/.test(ok) || /\|capital\]\]/.test(ok), ok);
});

await test("G8: with the fine sense approved, 'a fine finish' stays English and 'a fine of' is fíneáil", async () => {
  const d = withSenses({ fine: { noun: "fíneáil", default: null } });
  for (const t of ["He scored with a fine finish late in the game at the stadium.",
    "He described his play as a \"fine, unusual, tragic comedy\" at the festival.",
    "She followed up a fine first try with another in the second half."]) {
    for (const p of [10, 25, 50]) {
      const out = words.buildLevel(t, p, d, { ctx: SPORT });
      assert(!/fíneáil/.test(out), out);
    }
  }
  const ok = words.buildLevel("The company was given a fine of €5,000 by the court in the city.", 10, d, { ctx: NEWS });
  assert(ok.includes("[[fíneáil|fine]]"), ok);
  assert(!/fíneáil/.test(words.markHeadline("The 'fine margins' that decided the final", d, SPORT)), "headline");
});

await test("G9: a noun/verb word that is the headline's verb stays English", async () => {
  for (const t of ["Escalation fears in Middle East as Houthis attack Riyadh",
    "Wheelchair basketball team plans Israel match gesture", "Casey Walsh talks Tall Tales & Murder"]) {
    const h = words.markHeadline(t, dict, NEWS);
    assert(!/\|(attack|plans|talks)\]\]/.test(h), h);
  }
  const ok = words.markHeadline("Drone attack on power station", dict, NEWS);
  assert(/\|attack\]\]/.test(ok), ok);
});

await test("G10: 'that' before a verb is not a determiner", async () => {
  const text = "Only parties that support Mr Putin took part, and a clip that stays with me shows a jar that sets four records.";
  for (const out of all(text)) assert(!/\|(support|stays|sets)\]\]/.test(out), out);
  for (const t of ["We all agreed that decision was right.", "Everyone said that year was hard."]) {
    const ok = level(t, 10);
    assert(/\|(decision|year)\]\]/.test(ok), ok);
  }
});

await test("G11: show in noun position never gets léiríonn, even two words after the determiner", async () => {
  for (const t of ["Fans gathered ahead of the launch show in the city on Friday night.",
    "This expansive show highlights the work of many artists from the country.",
    "It was the second season of the BBC show and the best TV show of the year.",
    "Crowds came to the Fashion Week show. Then she did not show it to anyone at the event.",
    "She had a career with the fashion house. That show now feels particularly significant, as it was her last."]) {
    for (const out of all(t, EILE)) assert(!/léiríonn/.test(out), out);
  }
  const d = withSenses({ show: { noun: "seó", default: null } });
  const out = words.buildLevel("Fans gathered ahead of the launch show in the city on Friday night.", 50, d, { ctx: EILE });
  assert(out.includes("[[seó|show]]"), out);
});

await test("G12 and G18: the Irish verb form matches the English (passive, participle, irregular past)", async () => {
  const text = "The Budget will be announced at 1pm, and the book will be published by Gill Books. " +
    "It was announced that the show is not to be missed. Power closed out his tournament in style.";
  for (const out of all(text)) {
    assert(!/d'fhógair\|announced|d'fhoilsigh\|published|chaill\|missed|dúnta\|closed/.test(out), out);
  }
  // An irregular past the same way: the active form after a subject, the participle after a be-form.
  const active = level("Siriano told the press, Vinnie found himself alone and sales slid while he wrote: a clip that stays with me.", 50);
  assert(!/(inste|aimsithe|scríofa)\|/.test(active), active);
  const passive = level("The court was told the man was found in the house and the letter was written by him.", 50);
  assert(!/(d'inis|fuair|scríobh)\|/.test(passive), passive);
  assert(!words.looksNoun("told") && !words.looksNoun("found"), "irregular pasts are not nouns");
  // Active past after a subject is fine.
  const spans = words.eligibleSpans("The minister announced a new plan for the hospital in the town yesterday.", 25, dict, NEWS);
  assert(spans.some(([, , k]) => k === "announced"), JSON.stringify(spans));
});

await test("G21: family, fish and prize are nouns; rise is a noun only after a determiner", async () => {
  assert(words.looksNoun("family") && words.looksNoun("fish") && words.looksNoun("prize"), "known nouns");
  const h = words.markHeadline("German, US scientists win Nobel prize for optogenetics", dict, NEWS);
  assert(h.includes("[[duais|prize]]"), h);
  assert(words.markHeadline("H&M founding family builds stake", dict, NEWS).includes("[[teaghlach|family]]"), "family");
  assert(!/ardú/.test(words.markHeadline("Breastfeeding rates rise to record high", dict, NEWS)), "rise as a verb");
  assert(/ardú/.test(words.markHeadline("Warning over a rise in rents", dict, NEWS)), "a rise");
  const out = level("The family said the fish was a prize catch for the town.", 10);
  assert(/\|(family|fish|prize)\]\]/.test(out), out);
});

await test("A capital May, Will or Can is not a modal: the noun after it is still marked", async () => {
  for (const out of all("In May hospital waiting lists rose again, the report said.")) {
    assert(out.includes("[[ospidéal|hospital]]"), out);
  }
  for (const p of [10, 25, 50]) {
    const spans = words.eligibleSpans("Since May housing costs rose sharply across the country.", p, dict, NEWS);
    assert(spans.some(([, , k]) => k === "housing"), `${p} ${JSON.stringify(spans)}`);
  }
  // A lowercase modal still makes a verb: "may help", "will match".
  for (const out of all("Staff said they may help the families, and the club will match the funding.")) {
    assert(!/\|(help|match)\]\]/.test(out), out);
  }
});

await test("W6: a plural possessive after a quote that has closed is still not marked", async () => {
  for (const t of ["The report called the plan “a disaster” and said the players’ union would meet the minister.",
    "He said the hospital's 'new wing' was opened, and the nurses' union welcomed the news.",
    "The editors write that this year's list \"reflects travellers' growing desire to slow down\"."]) {
    for (const out of all(t)) assert(!/\|(players|nurses|travellers)\]\]/.test(out), out);
    const tk = words.tokenize(t);
    const i = tk.findIndex(x => /^(players|nurses|travellers)$/.test(x));
    assert(words.pluralPossessive(tk, i), t);
  }
  assert(!words.quoteOpen("He said “a disaster” and the players") && words.quoteOpen("He said 'the players"), "quote balance");
  assert(words.quoteOpen("He said ‘individual players") && !words.quoteOpen("He said O’Brien's players"), "curly quotes");
});

await test("G3: up to two adverbs between a be-form and an -ed word still make it passive", async () => {
  const d = withChecked({ announced: "past|d'fhógair", called: "past|d'iarr" });
  for (const t of ["The project, which was first announced in 2019, is now called a failure by many in the town.",
    "The ground, which has been repeatedly called a disgrace, will close next year after the vote."]) {
    for (const p of [10, 25, 50]) {
      const out = words.buildLevel(t, p, d, { ctx: NEWS });
      assert(!/d'fhógair\|announced|d'iarr\|called/.test(out), out);
    }
  }
  const tk = words.tokenize("It was not first announced.");
  assert(words.wordSetting(tk, tk.indexOf("announced"), tk.indexOf("announced"), "announced").afterBe, "was not first announced");
});

await test("A known -ing noun after to, got or a be-form stays a noun unless an object follows", async () => {
  const out = level("The local club got funding from the council for the new pitch.", 50);
  assert(out.includes("[[maoiniú|funding]]"), out);
  for (const [t, k] of [["The problem is housing, he said.", "housing"], ["They want access to funding for the project.", "funding"],
    ["The local club got funding from the council for the new pitch.", "funding"]]) {
    for (const p of [10, 25, 50]) assert(words.eligibleSpans(t, p, dict, NEWS).some(([, , x]) => x === k), `${p} ${t}`);
  }
  for (const out of all("The minister is meeting Mr Burnham in the city, and the squad is training with the coach today.")) {
    assert(!/\|(meeting|training)\]\]/.test(out), out);
  }
});

// ---- Extra words (X1 to X3) ----

await test("X1: extra-words.json loads; missing is {}, bad entries are skipped with a warning", async () => {
  assert(Object.keys(dict.extra).length > 100 && dict.extra.tournament === "comórtas", "shipped list");
  const dir = mkdtempSync(join(tmpdir(), "extra-"));
  const warned = [];
  const warn = m => warned.push(m);
  assert(Object.keys(loadExtra(pathToFileURL(join(dir, "none.json")), warn)).length === 0 && !warned.length, "missing file");
  writeFileSync(join(dir, "broken.json"), "{ not json");
  assert(Object.keys(loadExtra(pathToFileURL(join(dir, "broken.json")), warn)).length === 0 && warned.length === 1, "broken file");
  writeFileSync(join(dir, "mixed.json"), JSON.stringify({ " Kettle ": "citeal", empty: "  ", number: 4, list: ["a"], pipe: "a|b" }));
  const mixed = loadExtra(pathToFileURL(join(dir, "mixed.json")), warn);
  assert(JSON.stringify({ ...mixed }) === '{"kettle":"citeal"}', JSON.stringify({ ...mixed }));
  assert(warned.length === 5, warned.join(" / "));
  assert(words.dictionaryFor("constructor", {}, { ...dict, extra: mixed }) === undefined, "no prototype");
});

await test("X1: on a clash Joe's overrides.json wins over the extra list", async () => {
  const dir = mkdtempSync(join(tmpdir(), "extra-"));
  writeFileSync(join(dir, "clash.json"), JSON.stringify({ agreement: "socrú", council: "comhairle contae", kettle: "citeal" }));
  const d = { ...dict, extra: loadExtra(pathToFileURL(join(dir, "clash.json")), () => {}) };
  const hit = words.dictionaryFor("agreement", { ctx: NEWS }, d);
  assert(hit.irish === dict.overrides.agreement && hit.source === "dict", JSON.stringify(hit));
  assert(words.dictionaryFor("kettle", { ctx: NEWS }, d).source === "extra", "extra only");
  const text = "The council said the agreement would be signed next week, and the kettle in the hall was new.";
  for (const p of [10, 25, 50]) {
    const out = words.buildLevel(text, p, d, { ctx: NEWS });
    assert(!/socrú|comhairle contae/.test(out), out);
  }
  const out = words.buildLevel("Both sides said the agreement would be signed next week.", 10, d, { ctx: NEWS });
  assert(out.includes(`[[${dict.overrides.agreement}|agreement]]`), out);
});

await test("X1: an extra word is used at Beginner, with the same noun, spacing and repeat rules", async () => {
  const text = "The tournament began on a cold morning beside the river, and the tournament drew a large crowd of local people.";
  const out = level(text, 10, SPORT);
  const ms = markers(out);
  assert(ms.filter(m => m.en === "tournament" && m.ga === "comórtas").length === 1, out);   // repeat cap 1
  const plain = words.buildLevel(text, 10, { ...dict, extra: {} }, { ctx: SPORT });
  assert(!/comórtas/.test(plain), plain);
  // Noun only: "will visit" and "to change" are verbs; "the visit" is a noun.
  for (const t of ["The minister will visit the town and wants to change the plan for the new road.",
    "They will visit later, and want to change nothing.", "Officials hope to visit soon.", "He points out the obvious."]) {
    for (const p of [10, 25, 50]) {
      const v = level(t, p);
      assert(!/\|(visit|change|points)\]\]/.test(v), `${p}: ${v}`);
    }
  }
  const noun = level("They praised the visit, which lasted two days.", 10);
  assert(noun.includes("[[cuairt|visit]]"), noun);
  // Spacing: no two markers closer than Beginner's minimum.
  const gaps = parseMarked(out).markers;
  for (let k = 1; k < gaps.length; k++) assert(gaps[k].start - gaps[k - 1].end - 1 >= words.MIN_BETWEEN[10], out);
  // Headlines stay hand-checked only: the same with or without the extra
  // list, whether the extra word comes first (capitalised) or later.
  const noExtra = { ...dict, extra: {} };
  for (const h of ["Tournament draws large crowd", "Large crowd at tournament in Cork",
    "Crowd gathers as the tournament begins"]) {
    const head = words.markHeadline(h, dict, SPORT);
    assert(!/comórtas/i.test(head) && !/\|tournament\]\]/i.test(head), `headline: ${head}`);
    assert(head === words.markHeadline(h, noExtra, SPORT), `headline changed by the extra list: ${head}`);
  }
});

await test("X2: extra words never reach focail.json or verified.json", async () => {
  const verified = new Set(verifiedKeys(dict));
  const focail = focailLists(dict);
  const focailEn = new Set([...focail.words, ...focail.places].map(w => w.en));
  const focailGa = new Set(focail.words.map(w => w.ga));
  for (const [en, ga] of Object.entries(dict.extra)) {
    if (Object.hasOwn(dict.overrides, en)) continue;   // Joe's own word, not the extra one
    assert(!verified.has(en), `verified.json has ${en}`);
    assert(!focailEn.has(en), `focail.json has ${en}`);
  }
  assert(verified.size === Object.keys(dict.overrides).length, "verified.json is overrides only");
  assert(focail.words.every(w => dict.overrides[w.en] === w.ga) && focailGa.size > 0, "focail words are overrides only");
  // generate.js publishes through these two helpers and nothing else.
  const gen = readFileSync(new URL("../generate.js", import.meta.url), "utf-8");
  assert(/verified\.json`, JSON\.stringify\(verifiedKeys\(DICT\)/.test(gen) && /\.\.\.focailLists\(DICT\)/.test(gen), "generate.js");
});

await test("every Irish label the site shows has its English beside it", async () => {
  const { glossFinder } = await import("../../src/glossary.js");
  const { REGIONS, dayTabLabel } = await import("../../src/helpers.js");
  const { RTE_CAT } = await import("../categories.js");
  const places = JSON.parse(readFileSync(new URL("../places.json", import.meta.url), "utf-8"));
  const gloss = glossFinder(places);
  const labels = new Set([...Object.values(RTE_CAT).map(v => v[0]), ...REGIONS.map(r => r[0]).filter(Boolean),
    "Inniu", "Éire", "Spórt", "Domhan", "Eile", "Nuacht", "Spórt eile", "Focal an lae",
    // The first tab on an earlier day: Inné, then each weekday.
    ...[1, 2, 3, 4, 5, 6, 7, 8].map(n => dayTabLabel(`2026-11-${String(30 - n).padStart(2, "0")}`, "2026-11-30"))]);
  const missing = [...labels].filter(l => !gloss(l));
  assert(!missing.length, `no English for ${missing.join(", ")}`);
  assert(gloss("Corcaigh") === "Cork" && gloss("Doire") === "Derry" && gloss("CLG") === "GAA", "places and categories");
  assert(gloss("An Clár") === "Clare" && gloss("nothing here") === null && gloss(undefined) === null, "edges");
});

if (net.blocked.length) { failed++; console.log(`FAIL network calls: ${net.blocked[0]}`); }
// ---- Progressive levels and first sentences (rules L2, F1) ----

await test("going up a level only adds Irish, article and summary (L2)", async () => {
  const text = "The hospital opened a new ward in the city on Monday. The minister for health said the government " +
    "would build more homes and schools in the region next year. Workers at the hospital welcomed the plan.";
  const r = words.markStory({ title: "Hospital opens new ward", text, rss: text.split(". ")[0] + ".", ctx: NEWS }, dict);
  for (const field of ["levels", "summaryLevels"]) {
    for (const [lo, hi] of [[10, 25], [25, 50]]) {
      const above = new Set(words.markerSpans(r[field][hi]).map(m => `${m.s}:${m.marker}`));
      for (const m of words.markerSpans(r[field][lo])) assert(above.has(`${m.s}:${m.marker}`), `${field} ${lo}→${hi} lost ${m.marker}`);
    }
  }
});

await test("a first sentence with no noun to mark takes another dictionary word at Beginner (F1)", async () => {
  const out = level("Ireland's Daniel Wiffen has won silver in the 1500m freestyle in Beijing.", 10, SPORT);
  assert(markers(out).length === 1, out);
  const plain = level("Kielty says they are all watching it closely on Monday.", 10);
  assert(!markers(plain).length, `nothing from the dictionary to mark: ${plain}`);
});

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
