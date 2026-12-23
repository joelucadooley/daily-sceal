// The curated dictionaries: overrides.json (english -> trusted Irish),
// places.json (english -> properly capitalised Irish place name) and
// senses.json (english -> Irish by part of the paper, approved by Joe),
// extra-words.json (english -> Irish the translators agreed on, not checked
// by Joe: a second list that sits alongside overrides.json, never in it) and
// checked-words.json (the everyday words of the news, each pair looked up in
// a dictionary, with where in a sentence it fits). A word on none of them
// stays in English.
//
// Paths are resolved from this file, not the current folder, so the generator
// and the tests load the same files wherever they are run from.
import { readFileSync } from "fs";

const OVERRIDES_URL = new URL("../overrides.json", import.meta.url);
const PLACES_URL = new URL("../places.json", import.meta.url);
const SENSES_URL = new URL("../senses.json", import.meta.url);
const EXTRA_URL = new URL("../extra-words.json", import.meta.url);
const CHECKED_URL = new URL("../checked-words.json", import.meta.url);
const TOWNS_URL = new URL("../places-logainm.json", import.meta.url);

function readJson(url) {
  return JSON.parse(readFileSync(url, "utf-8"));
}

// No prototype: a key such as "constructor" must find nothing, not
// Object.prototype.constructor (which would print as broken Irish).
const bare = obj => Object.assign(Object.create(null), obj);

// Overrides are the backbone of every level. A missing or empty file would
// quietly publish a day with hardly any Irish, so it stops the run instead.
export function loadOverrides(url = OVERRIDES_URL, warn = msg => console.warn(msg)) {
  const overrides = readJson(url);
  if (!overrides || typeof overrides !== "object" || !Object.keys(overrides).length) {
    throw new Error(`No overrides loaded from ${url.pathname}`);
  }
  // An entry with no Irish, or with a [ ] or | in it, would print a broken
  // [[irish|english]] marker and a focail.json the apps cannot read. It is
  // skipped with a warning; the file itself is left as it is.
  const out = bare({});
  for (const [en, ga] of Object.entries(overrides)) {
    if (typeof ga !== "string" || !ga.trim() || /[[\]|]/.test(ga) || !en.trim() || /[[\]|]/.test(en)) {
      warn(`overrides.json: skipped "${en}" (empty Irish or English, or a bracket or |)`);
      continue;
    }
    out[en] = ga;
  }
  if (!Object.keys(out).length) throw new Error(`No usable overrides in ${url.pathname}`);
  return out;
}

// Places stay optional, as before: without them place names are left in English.
export function loadPlaces(url = PLACES_URL) {
  try {
    return bare(readJson(url));
  } catch {
    return bare({});
  }
}

// Logainm names left out: ordinary English words (Park, Street, Rush), names
// of people (Craig, Tara, Connolly, Corry), places abroad with the same name
// (Newcastle, Hollywood, Baltimore), the Ballon d'Or, Mount Temple school
// and the river Shannon. Everything else in
// places-logainm.json is used, with the rules in words.js (townFor).
export const TOWN_SKIP = new Set([
  "abbey", "acton", "america", "ashfield", "ashford", "ballon", "balmoral", "baltimore", "barry",
  "blackpool", "bloomfield",
  "boho", "boyle", "brandon", "bree", "bright", "broadway", "burnside", "caddy", "callan", "callow",
  "camp", "camus", "carney", "carrick", "carrigan", "causeway", "caw", "clash", "clough", "coa",
  "commons", "connolly", "convoy", "coon", "corry", "costelloe", "craig", "craigs", "cranny", "creagh",
  "crilly", "cross", "curr", "curran", "currans", "curry", "darragh", "diamond", "douglas",
  "downhill", "dually", "eden", "elton", "emo", "esker", "evergreen", "fahy", "feeny", "finny",
  "fore", "garrison", "glen", "glynn", "golden", "grange", "granville", "greenan", "greystone", "hillsborough",
  "hollywood", "hospital", "inch", "jonesborough", "kilbride", "kill", "knock", "laban", "lack",
  "lattin", "leap", "letter", "lyre", "mantua", "mayfield", "maze", "midfield", "milestone",
  "milford", "moira", "mossley", "moy", "muff", "newcastle", "newmarket", "newquay", "northlands",
  "ovens", "ower", "owning", "palace", "palatine", "palmerston", "park", "poles", "poll", "pontoon",
  "prosperous", "quin", "ray", "recess", "reens", "rock", "roebuck", "ross", "rush", "rutland", "sandpit",
  "saul", "screen", "shannon", "skull", "slade", "sooey", "spa", "stonewall", "strand", "stratford",
  "street", "sutton", "swan", "sydenham", "tang", "tara", "tawny", "tempo", "tooms", "tower", "toy",
  "tynan", "upton", "virginia", "ward", "waterfall", "wells", "whitehead",
  "black bull", "black hills", "bridge end", "cross roads", "five points", "four roads", "green island",
  "halfway house", "horse and jockey", "laurel hill", "lower colony", "model farm", "mount temple", "mountain lodge",
  "new buildings", "old town", "stone bridge", "sugar island", "upper colony", "victoria bridge",
  "west end", "white house", "willow grove",
]);

// The towns and villages from Logainm (scripts/places-logainm.json, made by
// scripts/logainm.mjs), english -> Irish. Hand-made places.json wins, and a
// name that is in Joe's lists as an ordinary word, in TOWN_SKIP, or starts
// with "the" is left out. "Birr or Parsonstown" gives both names. Optional:
// without the file there are no towns.
export function loadTowns(dict, url = TOWNS_URL) {
  let raw;
  try { raw = readJson(url); } catch { return bare({}); }
  const words = new Set([dict.overrides, dict.senses, dict.extra].flatMap(t => Object.keys(t || {})).map(k => k.toLowerCase()));
  const out = bare({});
  for (const [key, value] of Object.entries(raw)) {
    const ga = Array.isArray(value) ? value[0] : value;
    if (typeof ga !== "string" || !ga.trim() || /[[\]|]/.test(ga)) continue;
    for (const en of key.split(" or ")) {
      if (/^the /.test(en) || TOWN_SKIP.has(en) || words.has(en) || Object.hasOwn(dict.places, en) || Object.hasOwn(out, en)) continue;
      out[en] = ga.trim();
    }
  }
  return out;
}

// Context keys a senses entry may use (rule S1): the sport feeds, the site
// sections, "noun" (after a determiner) and "default".
export const SENSE_KEYS = new Set(["gaa", "soccer", "rugby", "sport", "eire", "domhan", "eile", "noun", "default"]);

// senses.json: { "pitch": { "sport": "páirc" }, "former": { "default": null } }.
// A string is approved Irish, null means "leave in English here". Only
// entries Joe has ticked are ever written to the file. A missing file is {};
// a malformed entry is skipped with a warning rather than stopping the run.
export function loadSenses(url = SENSES_URL, warn = msg => console.warn(msg)) {
  let raw;
  try {
    raw = readJson(url);
  } catch (err) {
    if (err.code === "ENOENT") return bare({});
    throw new Error(`senses.json could not be read: ${err.message}`);
  }
  const senses = bare({});
  for (const [en, entry] of Object.entries(raw || {})) {
    const ok = entry && typeof entry === "object" && !Array.isArray(entry) &&
      Object.entries(entry).every(([k, v]) => SENSE_KEYS.has(k) && (v === null || (typeof v === "string" && v.trim())));
    if (!ok) {
      warn(`senses.json: skipped "${en}" (unknown key or empty Irish)`);
      continue;
    }
    senses[en.toLowerCase().trim()] = entry;
  }
  return senses;
}

// extra-words.json: { "season": "séasúr" }. Extra words count as dictionary
// words at every level (Beginner too), but overrides.json wins on a clash
// (words.js looks there first) and they never reach verified.json or
// focail.json. A missing file is {}; an unreadable file, or an entry with
// no Irish, is skipped with a warning rather than stopping the run.
export function loadExtra(url = EXTRA_URL, warn = msg => console.warn(msg)) {
  let raw;
  try {
    raw = readJson(url);
  } catch (err) {
    if (err.code !== "ENOENT") warn(`extra-words.json could not be read, no extra words used: ${err.message}`);
    return bare({});
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    warn("extra-words.json is not a list of english: Irish pairs, no extra words used");
    return bare({});
  }
  const extra = bare({});
  for (const [en, ga] of Object.entries(raw)) {
    const key = en.toLowerCase().trim();
    if (!key || typeof ga !== "string" || !ga.trim() || /[\[\]|]/.test(ga)) {
      warn(`extra-words.json: skipped "${en}" (empty English or Irish, or a bracket)`);
      continue;
    }
    extra[key] = ga.trim();
  }
  return extra;
}

// Where in a sentence a checked word fits (the rules are FITS in words.js).
export const CHECKED_KINDS = new Set([
  "anywhere", "noun", "clear noun", "adjective", "before its noun",
  "verb", "verb after to", "present", "clear present", "past", "done", "phrase", "leave in English",
]);
// The parts of the paper a group can be kept to, or kept out of with "not".
const CHECKED_TOPICS = new Set(["sport", "eire", "domhan", "eile"]);

// checked-words.json: { "noun": { "hospital": "ospidéal" }, ... }, one group
// for each kind above. A group can be kept to parts of the paper ("noun, in
// sport", "noun, not in sport domhan"). Gives { words, phrases }, each
// english -> [{ kind, irish, only, not }], tried in the order of the file.
// Like overrides.json it is needed for a full day, so a missing or unreadable
// file stops the run; one bad entry is skipped with a warning.
export function loadChecked(url = CHECKED_URL, warn = msg => console.warn(msg)) {
  const checked = { words: bare({}), phrases: bare({}) };
  for (const [name, group] of Object.entries(readJson(url))) {
    if (name === "_about") continue;
    const [kind, where = ""] = name.split(", ");
    const topics = where.replace(/^(not )?in /, "").split(" ").filter(Boolean);
    if (!CHECKED_KINDS.has(kind) || !topics.every(t => CHECKED_TOPICS.has(t))) {
      warn(`checked-words.json: skipped the group "${name}" (unknown kind or part of the paper)`);
      continue;
    }
    const limit = !topics.length ? {} : where.startsWith("not ") ? { not: topics } : { only: topics };
    for (const [en, ga] of Object.entries(group)) {
      const key = en.toLowerCase().trim();
      const leave = kind === "leave in English";
      if (!key || typeof ga !== "string" || (!ga.trim() && !leave) || /[[\]|]/.test(en + ga)) {
        warn(`checked-words.json: skipped "${en}" (empty English or Irish, or a bracket)`);
        continue;
      }
      const list = /[\s-]/.test(key) ? checked.phrases : checked.words;
      (list[key] ||= []).push({ kind, irish: leave ? null : ga.trim(), ...limit });
    }
  }
  return checked;
}

// { overrides, places, senses, extra, checked, towns }, the shape every
// function in words.js takes as `dict`.
export function loadDict() {
  const dict = { overrides: loadOverrides(), places: loadPlaces(), senses: loadSenses(), extra: loadExtra() };
  return { ...dict, checked: loadChecked(), towns: loadTowns(dict) };
}

// What generate.js publishes as hand-checked: Joe's overrides and places
// only. Extra and checked words are left out on purpose, so the app's
// verified list and the Focal an lae pool stay Joe's own words.
export function verifiedKeys(dict) {
  return Object.keys(dict.overrides);
}
export function focailLists(dict) {
  const placeKeys = new Set(Object.keys(dict.places));
  return {
    words: Object.entries(dict.overrides).filter(([en]) => !placeKeys.has(en)).map(([en, ga]) => ({ ga, en })),
    places: Object.entries(dict.places).map(([en, ga]) => ({ ga, en })),
  };
}
