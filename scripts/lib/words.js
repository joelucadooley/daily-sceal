// Word selection and marking. No network and no file access: every word list
// comes in as `dict` ({ overrides, places, senses, extra, checked, towns }),
// so the same code runs in the daily job and in the tests. A word that is on
// none of the lists always stays in English.
import { splitSentences } from "../summary.js";

export const NEVER_TRANSLATE = new Set([
  "ireland", "irish", "dublin", "cork", "galway", "limerick", "belfast",
  "donegal", "kerry", "mayo", "wicklow", "wexford", "kilkenny", "tipperary",
  "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday",
  "january", "february", "march", "april", "june", "july", "august",
  "september", "october", "november", "december",
  "euro", "euros", "rte", "garda", "gardaí", "taoiseach", "tánaiste", "dáil",
  "leinster", "munster", "connacht", "ulster",
]);

// Only skipped at lower levels; at 75%+ these get included
export const FUNCTION_WORDS = new Set([
  "the","a","an","and","or","but","in","on","at","to","for","of","with",
  "is","are","was","were","be","been","has","have","had","will","would",
  "could","should","may","might","this","that","these","those","it","its",
  "he","she","they","we","you","his","her","their","our","my","your",
  "as","by","from","not","no","so","if","than","then","when","which","who",
  "over","into","after","before","about","up","out","also","just","more",
  "there","said","says","very","well","still","even","only","here","now",
  // Pronouns, auxiliaries and question words: their one-word Irish is wrong
  // out of context (them dóibh, where i gcás, being beith), rule W6.
  "him","them","us","me","himself","herself","itself","themselves","ourselves","yourself",
  "did","does","do","being","what","where","how","why","both","such",
]);

// Irish with a capital in it is a name or written that way on purpose (Mí
// Eanáir, Gaeilge, Béarla), so it is kept exactly as written (rule G4).
// Anything else takes a capital only where the English word has one.
export function matchCase(original, irish) {
  if (/\p{Lu}/u.test(irish) || !/^\p{Lu}/u.test(original)) return irish;
  return irish.charAt(0).toUpperCase() + irish.slice(1);
}

// ---- Tokens ----

// A word is letters, combining marks and digits in any script, with
// apostrophes allowed inside it (O'Mahony, year's, don't). JavaScript's \w is
// ASCII only, which split Séamus into S, é, amus and marked "amus".
// A trailing apostrophe (workers') or a closing quote stays punctuation.
const TOKEN = /([\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}\p{N}]+)*|[^\p{L}\p{M}\p{N}\s]|\s+)/gu;
const WORD_START = /^[\p{L}\p{M}\p{N}]/u;

export function tokenize(text) {
  return text.match(TOKEN) || [];
}

export function isWordToken(tok) {
  return WORD_START.test(tok);
}

// The next word after token i, skipping spaces; "" if punctuation comes first.
export function nextWord(tokens, i) {
  let j = i + 1;
  while (j < tokens.length && /^\s+$/.test(tokens[j])) j++;
  return j < tokens.length && isWordToken(tokens[j]) ? tokens[j] : "";
}

// The nearest word before token i, across any punctuation; "" at the start.
// The word just before token i, with only spaces between; "" otherwise, so
// at the start of a sentence it is "".
export function wordBefore(tokens, i) {
  let k = i - 1;
  while (k >= 0 && /^\s+$/.test(tokens[k])) k--;
  return k >= 0 && isWordToken(tokens[k]) ? tokens[k] : "";
}

export function prevWord(tokens, i) {
  for (let j = i - 1; j >= 0; j--) if (isWordToken(tokens[j])) return tokens[j];
  return "";
}

// ---- Places ----

// Place keys that are also ordinary English words. Matching these on a
// lowercase token turns "stepped down" into County Down, so they only count
// when the source text capitalised them as a proper noun.
export const RISKY_PLACE_KEYS = new Set([
  "down", "clare", "bray", "lu", "sord", "laois", "ennis", "naas",
  "meath", "mayo", "trim", "cork", "clones", "athlone", "cobh",
]);

// Words that can follow a county name and still mean the county:
// "Clare County Council", "Clare GAA", "Clare FM".
export const COUNTY_FOLLOWERS = new Set([
  "county", "co", "gaa", "fm", "council", "senior", "minor", "hurling", "football", "camogie", "ladies",
]);

// Teams on a sports page are not the town: "Cork City", "Galway United FC".
const CLUB_NEXT = /^(fc|afc|united|rovers|rangers|celtic|athletic|wanderers)$/i;

// A place name followed by a capital is part of a longer name (rule W6):
// "Clare O'Mahony" and "Tyrone McKenna" are people, "Derry City" and
// "Sligo Rovers" teams, "Kildare Street" a street, "Cork Jazz Festival" an
// event. "Down Under" and "Down syndrome" are not Co Down. A county word (Clare County Council,
// Clare GAA) keeps the place; a lowercase word or punctuation after it
// ("Cork, Galway and Tyrone") is left alone.
export function notAPlaceHere(key, next) {
  if (key === "down" && /^(under|syndrome)$/i.test(next)) return true;
  if (/^(von|van)$/.test(next)) return true;                       // "Malin von Euler"
  if (CLUB_NEXT.test(next)) return true;
  if (/^\p{Lu}/u.test(next) && !COUNTY_FOLLOWERS.has(next.toLowerCase().replace(/[^a-z]/g, ""))) return true;
  return false;
}

// A dictionary value by its own key only, so "constructor" or "toString"
// never finds a built-in function on a plain object (rule G5).
export function own(table, key) {
  return table && Object.hasOwn(table, key) ? table[key] : undefined;
}

// Joe's overrides first, then the extra list (rule X1): { irish, source }
// with source "dict" or "extra", or undefined. Overrides always win a clash.
// headline: true leaves the extra list out (headlines use hand-checked Irish only).
export function dictWord(dict, key, { headline = false } = {}) {
  const joe = own(dict.overrides, key);
  if (joe !== undefined) return { irish: joe, source: "dict" };
  const extra = headline ? undefined : own(dict.extra, key);
  if (extra !== undefined) return { irish: extra, source: "extra" };
  return undefined;
}
// Overrides or extra list: both are dictionary words to every rule below.
export const fromDictionary = source => source === "dict" || source === "extra";

// Words that can stand just before a town: "in Swords", "From Mallow".
const TOWN_LEADS = new Set([
  "in", "at", "from", "near", "to", "outside", "around", "of", "for", "and", "between", "by",
  "across", "through", "towards", "via", "into", "on", "with", "beyond", "about", "over",
]);
// And just before a county, with a capital: "Co Louth", "Former Clare hurler".
const COUNTY_LEADS = new Set([
  ...TOWN_LEADS, "co", "county", "counties", "former", "north", "south", "east", "west", "mid", "the",
  "while", "if", "when", "but", "as", "against", "after", "before", "both", "neighbours", "champions", "holders",
]);

// Places that are surnames too. Once a story has named the person ("Gemma
// Bray", "Sam Monaghan"), the name on its own is them and not the place.
const SURNAME_PLACES = new Set(["monaghan", "bray", "ennis", "kells", "tyrone", "clare", "cavan", "blaney", "dunmore"]);

export function peopleIn(text) {
  const tokens = tokenize(text);
  return new Set(tokens.filter((t, i) => /^\p{Lu}/u.test(t) && SURNAME_PLACES.has(t.toLowerCase()) &&
    /^\p{Lu}\p{Ll}/u.test(wordBefore(tokens, i)) && !COUNTY_LEADS.has(wordBefore(tokens, i).toLowerCase()) &&
    !/['’]s$/.test(wordBefore(tokens, i))).map(t => t.toLowerCase()));
}

export function placeFor(word, next = "", dict, { before = "", ctx = {} } = {}) {
  const key = word.toLowerCase();
  if (ctx.people?.has(key)) return undefined;
  if (own(dict.places, key) === undefined) return townFor(word, next, dict, { before, ctx });
  if (RISKY_PLACE_KEYS.has(key) && word[0] !== word[0].toUpperCase()) return undefined;
  if (notAPlaceHere(key, next)) return undefined;
  // A surname: "Sam Monaghan", "Mr Ennis", "Gemma Bray".
  if (/^\p{Lu}\p{Ll}/u.test(before) && !COUNTY_LEADS.has(before.toLowerCase()) && !/['’]s$/.test(before)) return undefined;
  return own(dict.places, key);
}

// ---- Towns from Logainm ----

// The Logainm towns and villages (dict.towns) are stricter than places.json:
// only with a capital, never in a world story (a Newport or a Hollywood
// abroad), and not after another capital ("Mount Merrion", "Mr Callan",
// "The Swords man"), except a capital In, At or From opening a sentence.
// `words` are the phrase's word tokens; for one word, just that word.
export function townHere(words, before, next, ctx = {}) {
  if (ctx.section === "domhan") return false;
  const small = /^(on|of|the|and|upon|na|an|in|le|by)$/i;
  if (!words.every(w => small.test(w) || /^\p{Lu}/u.test(w))) return false;
  if (!/^\p{Lu}/u.test(words[0])) return false;
  if (before && /^\p{Lu}/u.test(before) && !TOWN_LEADS.has(before.toLowerCase())) return false;
  return true;
}

export function townFor(word, next, dict, { before = "", ctx = {} } = {}) {
  const key = word.toLowerCase();
  const irish = own(dict.towns, key);
  if (irish === undefined) return undefined;
  if (!townHere([word], before, next, ctx) || notAPlaceHere(key, next)) return undefined;
  return irish;
}

// ---- Senses (rules S1 to S3) ----

export const SPORT_FEEDS = new Set(["sport", "gaa", "soccer", "rugby"]);

// The context processStory passes for a story. topic is "sport" for anything
// from a sport feed or in the sport section, whatever its RSS category said
// (so "Darts", which categories.js once mapped to arts, still reads as sport).
export function storyContext(story = {}) {
  const topic = story.section === "sport" || SPORT_FEEDS.has(story.feed) ? "sport" : story.section;
  return { feed: story.feed, section: story.section, topic };
}

// The approved sense of `key` here: a string (trusted Irish), null ("leave in
// English here") or undefined (no entry applies, fall through). Checked in
// order: the story's feed, its topic, "noun", "default".
// "noun" applies after a determiner (det: one up to three words back, as
// wordSetting finds it; default the word before) and only where the word
// ends its noun phrase, so "a fine of €500" is a noun but "a fine finish"
// falls to "default".
export function senseFor(key, ctx = {}, prev = "", dict, { next = "", det, end } = {}) {
  const entry = own(dict.senses, key.toLowerCase());
  if (!entry) return undefined;
  for (const k of [ctx.feed, ctx.topic]) {
    if (k && Object.hasOwn(entry, k)) return entry[k];
  }
  const governed = det ?? DETERMINERS.has(prev.toLowerCase());
  if (Object.hasOwn(entry, "noun") && governed && (end ?? endsNounPhrase(next))) return entry.noun;
  if (Object.hasOwn(entry, "default")) return entry.default;
  return undefined;
}

// ---- Lookup ----

// Trusted Irish for a word (rule S2): the place, then the approved sense for
// this story, then overrides, then the extra list. The checked list comes
// after all of these (checkedFor below).
// Returns { irish, source } with source "place", "sense", "dict" or "extra";
// { irish: null, source: "sense" } when a sense says to leave it in English;
// undefined when the dictionary has nothing.
export function dictionaryFor(word, { next = "", prev = "", before = "", ctx = {}, det, end, headline = false } = {}, dict) {
  const place = placeFor(word, next, dict, { before, ctx });
  if (place !== undefined) return { irish: place, source: "place" };
  const sense = senseFor(word, ctx, prev, dict, { next, det, end });
  if (sense !== undefined) return { irish: sense, source: "sense" };
  return dictWord(dict, word.toLowerCase(), { headline });
}

// ---- Candidates ----

// Never marked at any level (rules W6).
// The small words of phrasal verbs: "steps down", "set up", "called off".
export const PARTICLES = new Set(["down", "up", "off", "back", "away"]);
// Numbers and ordinals: the Irish changes with the noun that follows (dhá,
// an chéad), so on their own they come out wrong.
export const NUMBER_WORDS = new Set([
  "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
  "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen",
  "eighteen", "nineteen", "twenty",
  "first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth",
  "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety",
  "eleventh", "twelfth", "thirteenth", "fourteenth", "fifteenth", "sixteenth", "seventeenth",
  "eighteenth", "nineteenth", "twentieth",
]);
// The Korean currency after an amount: "107.4 trillion won" is not bhuaigh.
const AMOUNT = /^(\p{N}+|thousand|million|billion|trillion|korean)$/iu;
// An apostrophe inside a word that is not a possessive: a contraction
// (isn't, they're, we'll). Its Irish would be a whole clause (rule W6).
const CONTRACTION = /['’]/;
// Grammar words: taught from Foundation up, not at Beginner (question 8).
export const GRAMMAR_WORDS = new Set([
  "against", "around", "between", "through", "during", "among", "within", "without",
  "while", "whether", "across", "since", "until", "despite", "toward", "towards",
  "almost", "already", "always", "anymore", "together", "per", "shortly",
]);
export const GRAMMAR_WORDS_FROM = 25;
// Possessives: "year's", "country's". Marking them loses the 's.
const POSSESSIVE = /['’]s$/i;

export function shouldTranslate(tok, pct, next = "", dict, { prev = "", before = "", ctx = {}, det, end } = {}) {
  const lower = tok.toLowerCase();
  if (NEVER_TRANSLATE.has(lower)) return false;
  // A senses null: "leave this word in English here" (rule S3).
  const sense = senseFor(lower, ctx, prev, dict, { next, det, end });
  if (sense === null && placeFor(tok, next, dict, { before, ctx }) === undefined) return false;
  if (POSSESSIVE.test(tok)) return false;
  if (PARTICLES.has(tok)) return false;            // lowercase only: "Down" can be the county
  if (NUMBER_WORDS.has(lower)) return false;
  // Any digit: 21st, 45pm, 75million, 1980s, and escaped junk like u003EWill (W6).
  if (/\p{N}/u.test(tok)) return false;
  if (lower === "won" && AMOUNT.test(prev)) return false;
  if (CONTRACTION.test(tok) && dictWord(dict, lower) === undefined) return false;
  if (pct < GRAMMAR_WORDS_FROM && GRAMMAR_WORDS.has(lower)) return false;
  // Place names are proper nouns but we DO want to translate them (from PLACES)
  // when placeFor accepts them here: a capital where the word is risky, and not
  // a person or a phrase ("Clare O'Mahony", "Down Under"). Otherwise the word
  // carries on as an ordinary word (rule W11).
  if (placeFor(tok, next, dict, { before, ctx }) !== undefined) return true;
  if (/^\p{Lu}/u.test(tok)) return false;
  if (tok.length <= 1) return false;

  // Rule W4: the length limits are for words with no Irish on any list. Short
  // dictionary nouns (pay, tax, war, man, car, job, law, sea) count at every level.
  const inDictionary = dictWord(dict, lower) !== undefined || typeof sense === "string" ||
    (CHECKED_AT[pct] !== "none" && own(dict.checked?.words, lower) !== undefined);
  if (pct <= 25) {
    // Beginner and Foundation: content words only, no short words
    if (FUNCTION_WORDS.has(lower)) return false;
    if (tok.length <= 3 && !inDictionary) return false;
  } else if (pct <= 50) {
    // Intermediate: content words, allow slightly shorter
    if (FUNCTION_WORDS.has(lower)) return false;
    if (tok.length <= 2 && !inDictionary) return false;
  }
  // Advanced (75%) and above: translate everything including function words
  return true;
}

// ---- Ranking (rules W1 to W3, W8, W9, S4) ----

export const DETERMINERS = new Set(["the","a","an","its","their","his","her","this","that","these","those","our","some","any","each","every","no"]);

// Where the checked list (scripts/checked-words.json) is used at each level
// (questions 1 and 2). Joe's words, places and the extra list always come first.
//   "none"   not used
//   "gap"    nouns, adjectives and phrases, only to close a gap the others leave
//   "normal" any word on it, after the others
export const CHECKED_AT = { 10: "none", 25: "gap", 50: "normal" };

// Dictionary entries that are verbs. There is no part-of-speech tagger, so
// this list and the Irish endings in isVerbLike stand in for one.
export const DICT_VERBS = new Set([
  "announce", "announced", "broke", "confirmed", "died", "flew", "hurt", "killed", "launched",
  "lost", "missed", "opened", "operated", "publish", "published", "push", "reflects", "return",
  "rises", "runs", "said", "say", "says", "seek out", "show", "shows", "smashed", "spans", "wants",
  "won", "win", "called", "taking", "growing", "scoring", "comes", "means", "made", "take", "set",
]);

// Question 9: root verb forms whose Irish does not match the English form
// (rises éirigh, spans sín, reflects léirigh, return fill). Skipped
// everywhere until Joe changes the entries or approves a sense.
export const SKIP_ROOT_FORMS = true;
export const ROOT_FORMS = new Set(["rises", "spans", "reflects", "return"]);

// Dictionary entries that are adjectives: marked from Foundation, not at
// Beginner, which marks nouns only (rule W1).
export const DICT_ADJECTIVES = new Set([
  "annual", "big", "broken", "closed", "commercial", "critical", "daily", "dangerous", "dead",
  "determined", "digital", "enacted", "free", "good", "guilty", "high", "higher", "historic",
  "homeless", "huge", "illegal", "important", "injured", "innocent", "international", "legal",
  "linked", "local", "low", "national", "new", "official", "old", "open", "political", "private",
  "proposed", "public", "safe", "serious", "significant", "small", "standout", "unwell", "urgent",
  "weekly", "young", "abroad", "almost", "already", "always", "anymore", "shortly", "together",
  "today", "tomorrow", "tonight", "yesterday", "during", "among", "within", "per",
]);

// Words that are both a noun and a verb in English, with noun Irish in the
// dictionary: after "to", a modal or a pronoun they are verbs ("to help",
// "they work"), so the noun Irish would be wrong there (rule W9).
const NOUN_VERB_BASE = [
  "help", "work", "support", "increase", "vote", "attack", "appeal", "protest", "display",
  "arrest", "plan", "score", "strike", "study", "trade", "rise", "fund", "grant", "report",
  "rent", "collapse", "debate", "interview", "train", "push", "question", "balance", "award",
  "control", "travel", "change", "need", "use", "move", "face", "end", "call", "hold",
  "pay", "witness", "fire", "flood", "forecast", "murder", "bank", "match", "pressure",
  "experience", "shop", "sentence", "talk", "claim", "cut", "warn", "fear", "deal", "charge",
  // From extra-words.json (noun Irish too): the same rule holds them to nouns
  // ("will visit", "to search", "points out", "stars in").
  "visit", "search", "transfer", "release", "measure", "break", "sign", "damage", "impact",
  "assault", "extract", "picture", "process", "contract", "reference", "document", "pitch",
  "range", "source", "trip", "pace", "corner", "package", "pair", "effect", "force", "rule",
  "point", "share", "star", "result", "commission", "bill", "message", "programme", "structure",
  "place", "challenge", "race", "judge", "list", "tax", "profit", "film", "referee", "mortgage", "bond",
  "average", "bench", "border", "budget", "campaign", "clash", "coast", "contest", "cost", "crowd", "desire",
  "email", "farm", "fashion", "fish", "group", "hate", "journey", "loan", "market", "nurse", "phone", "pilot",
  "price", "progress", "project", "rain", "rate", "research", "risk", "service", "sound", "storm", "subject",
  "survey", "wind",
];
// With their -s forms (plans, talks, attacks): "team plans Israel match",
// "Casey Walsh talks Tall Tales". "meeting" is a verb after "to" or a be-form.
export const NOUN_VERB_WORDS = new Set([
  ...NOUN_VERB_BASE,
  ...NOUN_VERB_BASE.map(w => (/(sh|ch|ss|x)$/.test(w) ? `${w}es` : /[^aeiou]y$/.test(w) ? `${w.slice(0, -1)}ies` : `${w}s`)),
  "meeting",
]);
const VERB_CUES = new Set([
  "to", "will", "would", "can", "could", "should", "may", "might", "must", "did", "does", "do",
  "i", "we", "you", "they", "he", "she", "it", "who", "not", "also",
]);
// A word after one of these is a verb, never a noun: "will match", "could flood".
const MODALS = new Set(["will", "would", "can", "could", "should", "may", "might", "must", "did", "does", "do", "shall"]);
// has/have/had before a noun/verb word that is not a plural: "has forecast".
const PERFECT = new Set(["has", "have", "had", "having"]);
// The same two in their short forms: "couldn't", "we'll"; "hasn't", "they've", "he'd".
const MODAL_SHORT = /^((ca|wo|could|would|should|must|might|did|does|do)n['’]t|cannot)$|['’]ll$/;
const PERFECT_SHORT = /^(has|have|had)n['’]t$|['’](ve|d)$/;
// Be-forms (and "it's", "that's"): "is meeting", "was announced".
const BE_FORMS = new Set(["be", "been", "being", "is", "are", "was", "were", "am", "get", "gets", "got", "getting"]);
const BE_CONTRACTION = /^(it|he|she|that|there|what|who|here)['’]s$/;
const BE_NEGATIVE = /^(is|are|was|were)n['’]t$/;
// get/got make a passive ("got injured") but not an -ing verb ("got funding").
const GET_FORMS = new Set(["get", "gets", "got", "getting"]);
// Adverbs that may stand between a be-form and its verb, with any -ly word.
const BE_ADVERBS = new Set(["first", "now", "also", "still", "already", "later", "then", "not", "never", "recently",
  "just", "again", "once", "previously", "often", "always", "sometimes"]);
// Words that start an object after a verb: "to pay a", "to witness Marine", "meeting them".
const OBJECT_START = new Set(["a", "an", "the", "his", "her", "their", "its", "our", "your", "my", "them", "him", "us", "me", "it", "you"]);
// After "that X": an auxiliary makes X the subject noun ("that decision was").
const AUX = new Set(["is", "are", "was", "were", "has", "have", "had", "will", "would", "could", "can", "should", "may", "might", "must", "be"]);
// Verbs that take a "that" clause: "said that", "believes that".
const CLAUSE_VERBS = new Set(["said", "says", "say", "believe", "believes", "think", "thinks", "know", "knows",
  "show", "shows", "mean", "means", "hope", "hopes", "suggest", "suggests", "claim", "claims", "warn", "warns",
  "insist", "insists", "ensure", "argue", "argues", "admit", "admits", "add", "adds", "state", "states",
  "told", "found", "felt", "thought", "knew", "meant", "so", "is", "was", "now", "such", "fact", "clear"]);
// Prepositions and conjunctions: a word before one of these ends its noun phrase.
const LINKS = new Set(["against", "at", "in", "of", "on", "after", "and", "to", "for", "with", "from", "by", "as",
  "or", "but", "nor", "than", "into", "over", "under", "about", "before", "between", "during", "since", "until", "via",
  "inside", "outside", "near", "across", "through", "around", "within", "without", "like", "onto", "upon",
  "behind", "beyond", "below", "above", "beside", "among", "despite", "toward", "towards", "throughout", "alongside",
  "that", "which", "whose", "where", "when", "while"]);

// After one of these an -ly word belongs to what comes next: "of newly released figures".
const PREPOSITIONS = new Set(["in", "of", "on", "for", "with", "from", "by", "at", "into", "about", "over", "between", "among"]);

// -ing words that are nouns.
export const KNOWN_NOUN_ING = new Set([
  "building", "meeting", "funding", "housing", "hurling", "training", "spending", "warning",
  "wedding", "evening", "morning", "parking", "clothing", "ceiling", "farming", "fishing",
  "spring", "king", "ring", "thing", "string", "wing", "darling", "offspring",
]);
// The ones that are verbs too: "after meeting Mr Rubio", "without building a".
const VERB_ING = new Set(["building", "meeting", "funding", "housing", "training", "spending", "warning", "parking", "farming", "fishing"]);
const ED_NOUNS = new Set(["hundred", "need", "speed", "seed", "feed", "bed", "red", "shed", "greed", "creed", "breed", "deed", "reed", "weed"]);
// Irregular past forms. They end in neither -ed nor -ing, so without this
// list they look like nouns (told, wrote, found) and reach Foundation as
// nouns.
export const IRREGULAR_PAST = new Set([
  "told", "wrote", "written", "found", "slid", "took", "taken", "gave", "given", "came", "went", "gone",
  "knew", "known", "thought", "brought", "bought", "caught", "taught", "kept", "held", "met", "paid",
  "sent", "spent", "stood", "sold", "led", "ran", "began", "begun", "became", "chose", "chosen",
  "drove", "driven", "fell", "fallen", "flew", "flown", "grew", "grown", "rose", "risen", "shook",
  "spoke", "spoken", "stole", "stolen", "threw", "thrown", "struck", "sought", "fought", "built",
  "meant", "lost", "broke", "broken", "showed", "shown", "seen", "done", "beaten", "forgot", "forgotten",
  "hid", "hidden", "swore", "sworn", "tore", "torn", "drew", "drawn", "fled", "dealt", "hung", "laid",
  "lent", "sang", "sank", "slept", "sped", "spun", "stuck", "swept", "swung", "underwent", "undertook",
  "withdrew", "withdrawn", "overcame", "overtook", "oversaw", "upheld", "withheld", "won", "made", "said",
]);
// Dictionary nouns whose ending looks like an adverb or a verb (-ly, -ish,
// -ise, -ize): family teaghlach, fish iasc, prize duais. "rise" is in
// NOUN_VERB_WORDS and counts as a noun only after a determiner.
export const KNOWN_NOUNS = new Set(["family", "fish", "prize"]);
// Words whose dictionary Irish is the noun, though in news they are often an
// adjective before another noun: "the final day", "capital punishment", "sound
// foundation". Marked only where nothing but a link word or punctuation follows.
export const NOUN_ADJ_WORDS = new Set(["final", "future", "sound", "capital", "kind", "average", "potential", "novel",
  "principal", "quality"]);

const ABSTRACT_ENDINGS = /(tion|sion|ment|ness|ity|ance|ence|ship|hood|ism)$/;
const ADJ_ENDINGS = /(ous|ive|able|ible|ful|less|ish|ise|ize)$/;

// Irish that reads as a verb: d' past, lenited past for an English -ed,
// present endings for an English -s. englishList: false skips DICT_VERBS,
// for an approved sense, whose Irish was chosen for this use ("the show" seó).
export function isVerbLike(en, ga = "", { englishList = true } = {}) {
  const e = en.toLowerCase();
  if (englishList && DICT_VERBS.has(e)) return true;
  if (/^d['’]/.test(ga)) return true;
  if ((/ed$/.test(e) || IRREGULAR_PAST.has(e)) && /^(bh|ch|dh|fh|gh|mh|ph|sh|th)/i.test(ga)) return true;
  if (/[^s]s$/.test(e) && !/\s/.test(ga) && /(íonn|aíonn|eann|ann)$/.test(ga) && !/s$/.test(ga)) return true;
  return false;
}

// Irish verb forms by their shape (rule G3), from the first word only: used to
// turn dictionary Irish down, where a near miss should still count ("was
// [[d'fhógair sé|announced]]").
//   past active: d'fhógair, chaill, dheimhnigh, and a few irregulars
//   participle:  foilsithe, dúnta, gortaithe, scríofa
const LENITED = /^(bh|ch|dh|fh|gh|mh|ph|sh|th)/i;
const IRREGULAR_PAST_IRISH = /^(fuair|rinne|dúirt|chonaic|tháinig|chuaigh|thug|rug|bhí|chuala)$/i;
const firstWord = ga => String(ga).trim().split(/\s+/)[0] || "";
const pastActiveShape = ga => /^d['’]/i.test(ga) || LENITED.test(ga) || IRREGULAR_PAST_IRISH.test(firstWord(ga));
const participleShape = ga => /(ta|te|tha|the|fa|fe)$/i.test(firstWord(ga));
// English past form: -ed (not a noun like "hundred") or an irregular past.
export const pastEnglish = key => (/ed$/.test(key) && !ED_NOUNS.has(key)) || IRREGULAR_PAST.has(key);
// Subjects: a past verb after one is active ("he closed"), never a participle.
const SUBJECT_PRONOUNS = new Set(["i", "we", "you", "they", "he", "she", "it", "who"]);

// English that reads as a noun (or a phrase, which counts as one).
export function looksNoun(key) {
  if (/\s/.test(key)) return !DICT_VERBS.has(key);
  if (KNOWN_NOUNS.has(key)) return true;
  if (DICT_VERBS.has(key) || DICT_ADJECTIVES.has(key)) return false;
  if (/ly$/.test(key)) return false;
  if (/ing$/.test(key)) return KNOWN_NOUN_ING.has(key);
  if (/ed$/.test(key)) return ED_NOUNS.has(key);
  if (IRREGULAR_PAST.has(key)) return false;
  if (ADJ_ENDINGS.test(key)) return false;
  return true;
}

// The words around unit i..j that tell a noun from a verb. There is no
// part-of-speech tagger; these cues stand in for one.
//   afterDet   a determiner right before ("the show"); "that" counts only
//              when the phrase ends after the word ("that decision was")
//   detNear    a determiner up to three words back over plain words ("the
//              launch show", "the best TV show")
//   verbCue    "to", a modal, a pronoun, "not"; "that" before an -s/-ed or
//              noun/verb word with a word after it ("parties that support Mr")
//   nounEnd    nothing but punctuation, a link word or a verb follows
// True when the word before `next` ends its noun phrase: punctuation or the
// end of the text, a link word (of, in, and), an auxiliary or a verb.
export function endsNounPhrase(next) {
  const w = next.toLowerCase();
  return !next || LINKS.has(w) || AUX.has(w) || VERB_CUES.has(w) || (/ed$/.test(w) && !ED_NOUNS.has(w)) || DICT_VERBS.has(w);
}

// The index of the word right before token i, or -1 when punctuation or the
// start of the text comes first.
function wordIndexBefore(tokens, i) {
  let k = i - 1;
  while (k >= 0 && /^\s+$/.test(tokens[k])) k--;
  return k >= 0 && isWordToken(tokens[k]) ? k : -1;
}

const LY_NOUNS = /^(family|supply|reply|ally|rally|assembly|fly|bully|anomaly|monopoly|july|italy)$/i;
const LEAD_ADVERBS = /^(only|even|soon|both)$/i;   // "will only rise", "they both progress"
const isAdverb = w => BE_ADVERBS.has(w.toLowerCase()) || (/ly$/i.test(w) && !LY_NOUNS.test(w));

export function wordSetting(tokens, i, j, key) {
  const prev = prevWord(tokens, i).toLowerCase();
  const next = nextWord(tokens, j);
  const nextLower = next.toLowerCase();
  const nounEnd = endsNounPhrase(next);
  // For a senses "noun" entry: "a fine, unusual comedy" is a list of
  // adjectives, so a comma then a plain word does not end the noun phrase.
  let senseEnd = nounEnd;
  if (!next && tokens[j + 1] === ",") {
    const w = nextWord(tokens, j + 1);
    if (/^\p{Ll}/u.test(w) && !LINKS.has(w) && !FUNCTION_WORDS.has(w) && !DETERMINERS.has(w)) senseEnd = false;
  }
  const pastForm = pastEnglish(key);
  // "that" before an -s/-ed or noun/verb word with more of the clause after
  // it is a subject pronoun ("parties that support Mr Putin", "a clip that
  // stays with me"); after a reporting verb it opens a clause whose first
  // word is a noun ("noted that profits in", "decided that unions would").
  // A sentence that opens "That" + a word with no -s or -ed uses it as a
  // determiner ("That show now feels"): a relative "that" needs a noun
  // before it, and the pronoun takes a verb with -s ("That shows how").
  let thatOpens = false;
  if (prev === "that" && !/(s|ed)$/.test(key) && !pastForm) {
    let b = i - 1;
    while (b >= 0 && !isWordToken(tokens[b])) b--;
    thatOpens = b >= 0 && tokens[b] === "That";
  }
  let thatVerb = false;
  if (prev === "that" && !thatOpens && next && (/(s|ed)$/.test(key) || NOUN_VERB_WORDS.has(key))) {
    let b = i - 1;
    while (b >= 0 && !isWordToken(tokens[b])) b--;
    const beforeThat = prevWord(tokens, b).toLowerCase();
    const clause = /(ed|ing)$/.test(beforeThat) || CLAUSE_VERBS.has(beforeThat);
    thatVerb = !nounEnd || (LINKS.has(nextLower) && !clause);
  }
  const afterDet = DETERMINERS.has(prev) && (prev !== "that" || thatOpens || (nounEnd && !pastForm && !thatVerb));
  let detNear = afterDet;
  for (let k = i - 1, words = 0; !detNear && k >= 0 && words < 3; k--) {
    if (/^\s+$/.test(tokens[k])) continue;
    if (!isWordToken(tokens[k])) break;
    const w = tokens[k].toLowerCase();
    if (DETERMINERS.has(w)) detNear = w !== "that" || nounEnd;
    // A plural in between is more likely the subject: "the figures show".
    if (DETERMINERS.has(w) || FUNCTION_WORDS.has(w) || LINKS.has(w) || /ly$/.test(w) || /[^su]s$/.test(w)) break;
    words++;
  }
  // Up to two adverbs may stand between a be-form and its word: "was first
  // announced", "been repeatedly called", "is now meeting".
  let afterBe = false, afterCopula = false;
  {
    let b = i;
    for (let n = 0; n < 3; n++) {
      while (b > 0 && !isWordToken(tokens[b - 1]) && !/^[.!?;:]$/.test(tokens[b - 1])) b--;
      if (b <= 0 || !isWordToken(tokens[b - 1])) break;
      b--;
      const w = tokens[b].toLowerCase();
      if (BE_FORMS.has(w) || BE_CONTRACTION.test(w) || BE_NEGATIVE.test(w)) {
        afterBe = true;
        afterCopula = !GET_FORMS.has(w);
        break;
      }
      if (!BE_ADVERBS.has(w) && !(/ly$/.test(w) && !KNOWN_NOUNS.has(w))) break;
    }
  }
  // A capital May, Will or Can is a month or a name, not a modal ("In May
  // hospital lists rose"); at a sentence start it opens a question whose
  // next word is the subject ("Can hospitals cope?").
  const prevRaw = prevWord(tokens, i);
  const modal = MODALS.has(prev) && !/^\p{Lu}/u.test(prevRaw);
  const p = wordIndexBefore(tokens, i);
  const nameBefore = p >= 0 && /^\p{Lu}/u.test(tokens[p]) && !atSentenceStart(tokens, p);
  // The word that decides this one's form, past "not" and up to two adverbs:
  // "could not clear", "has already sold", "we also plan".
  let l = p;
  for (let n = 0; n < 2 && l >= 0 && (isAdverb(tokens[l]) || LEAD_ADVERBS.test(tokens[l])); n++) l = wordIndexBefore(tokens, l);
  const lead = l >= 0 ? tokens[l].toLowerCase() : "";
  // "the newly crowned champion", "a deeply divided country", "Recently
  // released figures": no subject before the -ly word, so what follows it
  // describes the next word.
  let describes = false;
  if (p >= 0 && /ly$/i.test(tokens[p]) && isAdverb(tokens[p])) {
    const w = wordBefore(tokens, p).toLowerCase();
    describes = atSentenceStart(tokens, p) || DETERMINERS.has(w) || POSSESSIVE.test(w) || PREPOSITIONS.has(w);
  }
  // Up to six words before this one in its sentence: "scored a late", "did a
  // fabulous".
  const run = [];
  for (let k = i - 1; k >= 0 && run.length < 6 && !/^[.!?;:]$/.test(tokens[k]); k--) {
    if (isWordToken(tokens[k])) run.unshift(tokens[k].toLowerCase());
  }
  // Up to four words after it, as written, until any punctuation: "for you", "to Sarah".
  const ahead = [];
  let after = j + 1;
  for (; after < tokens.length && ahead.length < 4 && (isWordToken(tokens[after]) || /^\s+$/.test(tokens[after])); after++) {
    if (isWordToken(tokens[after])) ahead.push(tokens[after]);
  }
  return {
    prev, next, before: wordBefore(tokens, i), word: tokens[i], run: run.join(" "), ahead: ahead.join(" "),
    moneyNext: !ahead.length && /^[€£$]$/.test(tokens[after] || ""), afterDet, detNear, nounEnd, senseEnd, thatVerb, afterBe, pastForm, nameBefore,
    subjectBefore: SUBJECT_PRONOUNS.has(prev) || nameBefore,
    // An object or a particle after a past form makes it active: "closed out", "closed the gap".
    objectAfter: OBJECT_START.has(nextLower) || PARTICLES.has(nextLower) || nextLower === "out",
    // "carried out", "set up", "turned down": another meaning, so checked verbs leave it.
    particleNext: PARTICLES.has(nextLower) || nextLower === "out",
    objectNext: OBJECT_START.has(nextLower),
    afterOwner: POSSESSIVE.test(prev),               // "the company's reported losses"
    afterCopula,
    verbCue: (VERB_CUES.has(prev) && (modal || !MODALS.has(prev))) || thatVerb,
    afterPerfect: PERFECT.has(prev),
    lead, describes,
    modalLead: (MODALS.has(lead) && !/^\p{Lu}/u.test(tokens[l])) || MODAL_SHORT.test(lead),
    perfectLead: PERFECT.has(lead) || PERFECT_SHORT.test(lead),
    opensObject: OBJECT_START.has(nextLower) || /^[\p{Lu}\p{N}]/u.test(next),
    modifies: !!next && /^\s$/.test(tokens[j + 1] || "") &&
      (/^\p{N}/u.test(next) || (/^\p{Ll}/u.test(next) && !LINKS.has(nextLower) && !FUNCTION_WORDS.has(nextLower) && !AUX.has(nextLower))),
  };
}

// A plain verb stands right after one of these: "to build", "they build".
const PLAIN_VERB_AFTER = new Set(["to", "i", "we", "you", "they", "who"]);
const plainVerbSpot = set => set.modalLead || PLAIN_VERB_AFTER.has(set.lead);

// Past forms that never follow "has" or "was" (gave, not given), so their
// Irish is right wherever a verb stands: "the club took legal advice".
const PAST_ONLY = new Set(["took", "gave", "came", "went", "knew", "saw", "wrote", "spoke", "began", "became", "ran",
  "chose", "drove", "fell", "flew", "grew", "rose", "shook", "stole", "threw", "sang", "drew", "withdrew", "underwent", "overcame"]);

// Past active Irish (d'fhoilsigh, chaill) needs someone doing it. True for
// "they lost", "Munster published the findings", "which opened in"; false for
// "a letter published in", "recently published memoir", "10,000 confirmed cases".
const activePast = (key, set) => key === "said" || key === "died" || PAST_ONLY.has(key) ||
  (!set.afterDet && !set.afterOwner && !set.describes && !/^\p{N}/u.test(set.prev) &&
    (set.subjectBefore || set.perfectLead || set.opensObject || /^(which|who)$/.test(set.lead) ||
      /^that$/i.test(set.next) || (set.detNear && set.modifies)));

// The Irish on our lists for these words has one meaning where the English has
// several, so each is marked only where the words beside it show that meaning.
const describing = set => set.modifies || (set.afterCopula && !set.detNear) ||   // "a public meeting", "it was public"
  (set.afterDet && /^\p{Lu}/u.test(set.next));                                   // "the official UEFA website"
const HALF_POINT = /^(north|south)$/;   // "north west" is one word in Irish, iarthuaisceart
const direction = set => !/^(east|west)$/i.test(set.next) && (set.afterDet || set.afterOwner || set.modifies || /^\p{Lu}/u.test(set.next));
const opinionPoll = set => /^(opinion|exit|reuters|gallup|thinks|tracker|yougov|ipsos|consensus)$/.test(set.prev) ||
  /^(of (\d+ )?(analysts|economists|voters)|show|shows|showed|suggests?|suggested|found|finds|puts?|estimates?|projections)\b/.test(set.ahead);
const atTheWheel = set => !/^(main|key|major|big|bigger|biggest|economic|growth|primary|real|important|strong|significant|chief|external|core)$/.test(set.prev) &&
  (set.next !== "of" || /^of (the|a|an|one|two|his|her|their|this|that|cars?|vans?|lorr|truck|bus|taxi|vehicle)/.test(set.ahead));
const A_HIGH = /^(record|day|week|month|year|time|decade|session|season|career|new|the|an?|all-time|lifetime|insane|considerable|historic|recent)$/;
const ofGames = set => !/^(traditional|session|flute|fiddle|piano|guitar|bass|trumpet|pipe|pipes|whistle|harp|accordion|concertina|banjo|violin|cello|drum|music|musical|record|cd|dvd|industry|market|global|tech|dominant)$/.test(set.prev) &&
  !/^in the (market|industry|sector|economy)\b/.test(set.ahead);
const DAY = /^(mon|tues|wednes|thurs|fri|satur|sun)day$|^(jan|febr)uary$|^(march|april|may|june|july|august|(sept|nov|dec)ember|october)$/i;
// "Pope plans gradual return", "Forde talks toughest opponent", "Minister
// questions solicitors": an object follows. After the noun comes a verb or a
// time: "talks began", "plans announced", "questions today".
const headlineVerb = set => !set.detNear && set.modifies && !/(ing|ed|ly)$/.test(set.next) &&
  !/^(begin|began|begun|come|came|fail|pass|follow|stop|remain|resume|continue|start|end|collapse|break|include|mean|show|make|go|get|take|need|held|set|put|led|due|today|tomorrow|tonight|yesterday|overnight|this|next|last|later|earlier|again|such|rather|more|amid|understood|aimed|even|once|alone|processes)$/.test(set.next);
// "deny Kevin Mahony", "denied them a clean sheet": a keeper stops a shot, no one says it isn't so.
const saysNo = set => !/^(him|her|them|us|me|you|\p{Lu}.*)$/u.test(set.next);
const ONE_MEANING = {
  // oifigiúil, not "a White House official"; poiblí, not "told the public"
  official: describing, public: describing, national: describing, international: describing,
  local: describing, private: describing, commercial: describing, legal: describing,
  // deisceart is the south of a place; "south of Madrid" and "further south" are not
  north: direction, south: direction,
  east: set => !HALF_POINT.test(set.prev) && direction(set), west: set => !HALF_POINT.test(set.prev) && direction(set),
  // laethúil, not "open daily"
  daily: set => set.modifies, weekly: set => set.modifies,
  // oscailte, not "open the door", "shops that open late"
  open: set => !plainVerbSpot(set) && !set.objectNext && !set.particleNext && set.prev !== "that",
  // dúnta, not "shares closed at"
  closed: set => set.afterBe || set.perfectLead || set.modifies || /^(remain|stay|keep|kept)/.test(set.lead),
  // maraíodh means "was killed", so not "the strikes killed 16"
  killed: set => set.afterBe,
  hurt: set => set.modalLead || set.lead === "to",
  // gortaithe, not "the blast injured dozens"
  injured: set => !/^(several|dozens|hundreds|thousands|many|scores)$/i.test(set.next),
  // diongbháilte, not "yet to be determined"
  determined: set => set.next === "to" || (set.modifies && !set.afterBe),
  // ríthábhachtach, not "critical of"
  critical: set => set.modifies || /^(to|for)$/i.test(set.next),
  // an t-othar, not "be patient"
  patient: set => !set.afterBe,
  // an comhshaol, not "a performance environment"
  environment: set => set.prev === "the",
  // cumas, not "a capacity of 4,500"
  capacity: set => set.afterDet && set.next === "to",
  // beirt is two people, not "a pair of jeans"
  pair: set => set.next !== "of",
  // dóiteán, not "opened fire"
  fire: set => (set.afterDet && !/\bpan\b/.test(set.run)) || /^(brigade|service|station|crews?|officers?|safety|alarms?|engines?|department|chief)$/i.test(set.next),
  // sos, not "a line break", "a break of 92"
  break: set => !/^(line|century|double|tax|or|\p{N}+)$/u.test(set.prev) && !/^(of|point)$/i.test(set.next),
  // banc, not "the eastern bank of the river"
  bank: set => !/^(eastern|western|northern|southern|river|opposite)$/.test(set.prev) && set.next !== "of",
  // post is a position, not a task: "did a great job", "finished the job"
  job: set => !/\b(do|does|did|doing|done)\b/.test(set.run) &&
    !/\b(finish\w*|get|gets|got|getting|up to) the$/.test(set.run) &&
    !/^(great|good|massive|simple|botched|fabulous|wonderful|impressive|brilliant|excellent|amazing|fantastic|superb|demolition|mop-up|first|primary|tough|hard|big|only|main|difficult|easy|brown)$/.test(set.prev) &&
    !/^(done|well|that|is|was)$/i.test(set.next),
  // buaiteoir is who won, not the goal that won it: "scored a late winner"
  winner: set => !/\b(minute|half|pointer|late|landmark|(injury|stoppage|extra) time)$/.test(set.run) &&
    !/\b(scor|notch|head|struck|strike|net|grab|hit|fire|push|find|found|snatch|slot|curl|kick|land|bag|away|over)\w*\b/.test(set.run),
  // ábhar, not "subject to"; líon is an amount, not "number one"
  subject: set => set.next !== "to" && set.prev !== "on", number: set => set.next === "of",
  numbers: set => !/^(show-stopping|musical|dance)$/.test(set.prev) && !/\bup the$/.test(set.run),
  // go léir, not "all over the country", "after all", "first of all"; trí, not "through to the final", "break through"
  all: set => !/^(over|about|right|intents)$/.test(set.next) &&
    !(/\b(after|above|first of)$/.test(set.run) && !/^(the|these|those|this|that|of|his|her|its|our|their|my|your)$/.test(set.next)),
  through: set => !!set.next && !/^(to|on|with|at|and|or|but|as|when|until|after)$/.test(set.next),
  // dúshlán, not a tackle: "a late challenge on Palmer"; codanna are pieces, not an actor's or a car's parts
  challenge: set => !/^(on|by|from)$/.test(set.next), stands: set => !/\bas (it|things)$/.test(set.run),
  parts: set => !/^(spare|quintessential|acting|leading|speaking|body|car|engine|their|his|her)$/.test(set.prev) && !/^suppliers?$/.test(set.next),
  // mór, not a major general; dhreap is climbing a wall, not "climbed 13%"
  major: set => !/^generals?$/i.test(set.next), climbed: set => !set.moneyNext && !/^(to|by|above|sharply|\p{N}.*)$/u.test(set.next),
  // seomra is in a house, not "room for doubt"; faisean is clothes, not "in dramatic fashion"
  room: set => !/^(for|to)$/.test(set.next) && !/^(no|more|enough|much|any|little|up|make|makes|making)$/.test(set.prev),
  fashion: set => !/\bin (the most |an? |such an? )?(?!(the|an?|his|her|their|its|this|our|my)$)\S+( enough)?$/.test(set.run) ||
    /^(irish|french|italian|british|sustainable|luxury|circular|street|fast|vintage|modern|contemporary|world|global|gothic|digital)$/.test(set.prev),
  // costas and pá are money, not "tickets cost €9", "it cost him", "pay tribute"
  cost: set => set.prev !== "to" && !set.moneyNext && !/^\p{N}|^(him|her|them|us|you|me|it|the|an?|their|his|its|taxpayers|anywhere|about|around|over|under|up|more|less|at|just|nothing)$/u.test(set.next),
  costs: set => !set.moneyNext && !/^\p{N}|^(him|her|them|us|you|me|it|the|an?|nothing|taxpayers)$/u.test(set.next),
  pay: set => !set.moneyNext && !/^(tributes?|attention|respects|homage|heed|off|out|back|up|dearly|for|to|more|less)$/.test(set.next),
  // scór is the tally, not "U2 score a hit", "settle an old score"
  score: set => !/^\p{Lu}/u.test(set.before) && !/['’]d$/.test(set.prev) && set.prev !== "old" && !/^\p{N}/u.test(set.next),
  // trádáil, not "trade threats", "trade-offs", "plies his trade"
  trade: set => !/^(offs?|threats|strikes|blows|barbs|insults|accusations|words|fire|places)$/.test(set.next) && !/\bpl(y|ies|ied|ying)\b/.test(set.run),
  // obair is a job of work, not "how will it work for you", "make light work of", "work out why"
  work: set => !/^for (you|me|us|them|him|her)\b/.test(set.ahead) && set.prev !== "light" && set.next !== "out",
  // ionsaí, not "heart attack"; gabháil, not "police arrest man"
  attack: set => !/^(heart|panic|asthma|anxiety)$/.test(set.prev), attacks: set => !/^(heart|panic|asthma|anxiety)$/.test(set.prev),
  // gníomhaireacht is an office, not "human agency" or a player's "free agency"
  agency: set => !/^(human|free)$/.test(set.prev),
  // cumann is a body of people, not a link: "a festive association", "the association between them"
  association: set => !/^(of|between)$/.test(set.next) && (set.afterDet || /^(football|housing|residents|condominium|trade|players|golf|teachers|farmers)$/.test(set.prev)),
  // fada is a length, go leor is plenty: not "as long as a deal is done", "in the long run", "as many as 50"
  long: set => !(set.prev === "as" && set.next === "as") && !(set.next === "run" && /\bin the$/.test(set.run)), many: set => !(set.prev === "as" && set.next === "as"),
  // saor, not "for free"
  free: set => set.prev !== "for" || /^(speech|movement|trade|elections?|kicks?|travel|transport|school)$/.test(set.next),
  // Set phrases. nasc is a link, not "charged in connection with"; duine, not "meet in person"; imeacht, not "in the
  // event of a win"; meas, not "in respect of"; cártaí, not "on the cards"; pointí are scored, not "points of view"
  connection: set => !(set.prev === "in" && /^(with|to)$/.test(set.next)), person: set => set.prev !== "in",
  event: set => !(set.next === "of" && /\bin the$/.test(set.run)), respect: set => !(/^(in|with)$/.test(set.prev) && /^(of|to)$/.test(set.next)),
  cards: set => !/\bon the$/.test(set.run), points: set => !/^of view\b/.test(set.ahead),
  // foghlaim is study, not "sad to learn of"; áit is a spot, not "in the first place", "taking place"; dún is to shut, not "rose to close to"
  learn: set => set.next !== "of", learned: set => set.next !== "of", close: set => set.next !== "to",
  place: set => !/\bin the first$/.test(set.run) && !/^(take|takes|taken|taking|took)$/.test(set.prev),
  // réigiún is on a map, not "in the region of €3,000"; stát is a country, not "a state of emergency"; mór, not "by and large"
  region: set => !(/\bin the$/.test(set.run) && /^of( \p{N}|$)/u.test(set.ahead)),
  state: set => !/^of (?!(their|our|its) own)\p{Ll}/u.test(set.ahead), large: set => !/\bby and$/.test(set.run),
  // séan is to say it isn't so; treo is a way to go, not a court's order; cur i láthair is a talk, not handing over a trophy
  deny: saysNo, denied: saysNo, denies: saysNo,
  direction: set => !/^(clear|clearer|artistic|musical|creative|stage)$/.test(set.prev) && !/^of the (court|judge)\b/i.test(set.ahead) &&
    !/\bunder the$|\bat (\S+ ){0,3}\S+['’]s$/.test(set.run),
  presentation: set => !/^(pre-match|match|trophy|medal|medals|award|awards|cup|cheque)$/.test(set.prev) && !/^of the \p{Lu}/u.test(set.ahead) && !/\bafter the$/.test(set.run),
  arrest: set => set.afterDet || !/^(\p{N}+|two|three|four|five|six|seven|eight|nine|ten|man|men|woman|women|teen\w*|suspects?|boys?|girls?|pair|trio|duo)$/u.test(set.next),
  // Headline verbs: "talks to Sarah Gilmartin", "EU plans to curb"
  talks: set => (set.detNear || !/^to \p{Lu}/u.test(set.ahead)) && !headlineVerb(set),
  plans: set => (set.detNear || !(set.next === "to" && /^\p{Lu}/u.test(set.before))) && !headlineVerb(set),
  questions: set => !headlineVerb(set),
  // réaltaí are people, not "Scott stars as", "the drama stars Scott"
  stars: set => set.next !== "as" && !(/^\p{Lu}/u.test(set.next) &&
    (/ as\b/.test(set.ahead) || /\b(drama|film|movie|series|show|comedy|thriller|play|musical|production|adaptation|biopic|sequel|it|which|that)$/.test(set.run))),
  // figiúirí are numbers, not "senior Government figures"
  figures: set => !/\b(senior|cabinet|political|leading|public|prominent|powerful|religious|father|party|military|historical|opposition|authority|sporting)( government| govt)?$/.test(set.run) &&
    !/^(who|whose)$/.test(set.next),
  // cruinniú, not "was meeting key allies", "after meeting privately"
  meeting: set => !/^(after|before|by|when|while|since|without|upon)$/.test(set.prev) && !(set.afterCopula && set.modifies && !set.detNear) && !/ly$/.test(set.next) && !(set.nameBefore && set.opensObject && !DAY.test(set.next)),
  // réamhaisnéis, not "rain is forecast"; teach, not "it houses the museum" or house music
  forecast: set => set.afterDet || !set.afterCopula,
  house: set => set.next !== "music" && (set.detNear || !set.afterCopula),
  houses: set => !set.objectNext && !/^(which|that|now|it|who)$/.test(set.prev),
  rents: set => set.next !== "out", lights: set => set.next !== "up", rain: set => set.prev !== "to",
  reports: set => set.next !== "being",
  // cúl goes in the net, not "the goal is to", "F1 still the goal"
  goal: set => !/^(is|was) to\b/.test(set.ahead) && !/\bstill the$/.test(set.run),
  goals: set => !/^(is|are|was|were) to\b/.test(set.ahead) && set.prev !== "remaining",
  // easpa is a lack, not someone being away: "the absence of evidence"
  absence: set => /^of (any|an?|war|peace|evidence|clear|real|proper|such|women)\b/.test(set.ahead),
  // Clubs, leagues and surnames: "City and Chelsea", "Championship wrap", "Drought chasing"
  city: set => set.word === "city", championship: set => set.word === "championship", drought: set => set.word === "drought",
  // seirbhís, not in tennis; eitleán flies, not "a higher plane"; páirtí is political, not "block party"
  service: set => !/^(rule|routine|games?|line|box|motion|return|winner)$/.test(set.next),
  plane: set => !/^(higher|chopping|astral|different|same|inclined)$/.test(set.prev),
  party: set => !/^(block|birthday|house|dinner|christmas|garden|search|launch|wedding|hen|stag|street|beach|after|watch|tea|dance|halloween|pool)$/.test(set.prev),
  // poist, not household jobs; earrach, not "spring chickens"
  jobs: set => !/^(household|cleaning|odd|diy|cooking|domestic|garden|gardening)$/.test(set.prev),
  spring: set => !/^(chickens?|clean\w*|to|into|up|from)$/.test(set.next),
  food: set => !/^for thought\b/.test(set.ahead), business: set => !/^(end|casual)$/.test(set.next),
  // guthán and saoire are things, not "asks firms to phone"; comhlacht is a business, not "parts company", "in the company of a writer"
  phone: set => set.prev !== "to", holiday: set => set.prev !== "to",
  company: set => !/^(part|parts|parted|parting|keep|keeps|kept|keeping|good|great)$/.test(set.prev) &&
    !(set.next === "of" && /\bin the$/.test(set.run)) && !/\btime in (his|her|their|your|our|my)$/.test(set.run),
  // riamh looks back, so not "all they'll ever need"
  ever: set => !/^(will|shall|would)$|['’](ll|d)$/.test(set.prev),
  // dálaí are circumstances, not illnesses or the terms of a deal
  conditions: set => !/^(medical|health|heart|skin|underlying|mental|limiting|chronic|cardiovascular|respiratory|neurological|other|certain|specific|these|those|its|our|bail|strict|two|three|several|new|key|following|and|includes|meet|accepts?)$/.test(set.prev) &&
    !/^(attached|are met|were met|being met|met|are clear|that must|to mediators|for calling|for a|on the|set|imposed|such as|of (sale|the (deal|agreement|contract|loan)))\b/.test(set.ahead),
  // láthair is where something happened, not "the rap scene", "a scene of joy"
  scene: set => !/^(rap|music|arts?|club|food|fashion|rock|indie|comedy|theatre|party|punk|jazz|folk|trad|dance|pop|film|opening|final|love|social|nightlife|cultural|political|international|local|domestic|global|world|sex|first|last)$/.test(set.prev) &&
    !(set.next === "of" && set.prev !== "the"),
  // páirteach is taking part: not "a crash that involved a jeep", "far more involved than"
  involved: set => !set.objectNext && !/ing$/.test(set.next) && !/^(which|that|has|have|had|also|and|it|more|most|so|very|quite|what['’]s)$/.test(set.prev),
  // ar iarraidh is lost, not "missing out", "missing his first three kicks"
  missing: set => !set.objectNext && !set.particleNext && !/^(on|most|such|one|two|three|four|five|six|seven|some|several|combatants)$/.test(set.next),
  // ard and íseal describe a thing: not "a record high", "a 13-year low"
  high: set => set.modifies || !A_HIGH.test(set.prev), low: set => set.modifies || !A_HIGH.test(set.prev),
  // in aice le is beside a place: not "near a 21-month high", "the near post", "nowhere near"
  near: set => !set.afterDet && !/^(nowhere|no|two|three|four|several|many)$/.test(set.prev) && !set.moneyNext && !/^\p{N}/u.test(set.next) &&
    !/^(term|post|miss|misses|future|sold|perfect|certain|total|fast|record|zero)$/.test(set.next) && !/^((the|an?)$|(the|an?) (\p{N}|record|all-time|end|start|top|bottom|peak))/u.test(set.ahead),
  // teacht is the coming, not the newcomer; tuarascáil is a written report, not "a report of a burglary"
  arrival: set => !/^(new|recent|latest|late|first|second|third|fourth|fifth|sixth|seventh)$/.test(set.prev), report: set => !/^of an? /.test(set.ahead),
  // briste: not "broken into", "broke down in tears"
  broken: set => !/^(into|up|down|out|off|through|away)$/.test(set.next), broke: set => !/^(into|up|down|out|off|through|away|back|ground|even|with)$/.test(set.next),
  // nóiméad is a minute, not "at the moment"; oighear, not "ice cream"; in aghaidh, not "per cent"
  moment: set => !/\bat the$/.test(set.run), ice: set => set.next !== "cream", per: set => set.next !== "cent",
  // imreoirí play games, not the fiddle
  player: ofGames, players: ofGames,
  // tús is a beginning, not a place in the team: "his first start of the season"
  start: set => !/(^(first|second|third|fourth|fifth|sixth|maiden|senior|competitive|test|international|consecutive|successive|\p{N}*(st|nd|rd|th)))$/u.test(set.prev),
  // cinnte, not "and sure I said"; bán, not "white hot"; dian, not "acting tough"; glan, not "a spring clean"
  sure: set => !(/^(and|but|ah|well|)$/.test(set.prev) && /^(i|he|she|they|it|we|you|look|that['’]s|it['’]s|what)$/i.test(set.next)), white: set => !/^(hot|house|paper|collar)$/i.test(set.next),
  tough: set => !/^(act|acts|acting|talk|talks|talking|get|gets|getting|got)$/.test(set.prev), clean: set => !/^(deep|spring|big|squeaky)$/.test(set.prev),
  outside: set => !/^(centre|half|back|chance)$/.test(set.next), wedding: set => !/^(rings?|bands?|vows|anniversary)$/.test(set.next), unions: set => set.prev !== "of",
  // vóta is the thing you cast, not "turn out and vote for"; pobalbhreith is an opinion poll, not an election
  vote: set => set.detNear || !/^(for|in favour|against|yes|no)\b/.test(set.ahead), poll: opinionPoll, polls: opinionPoll,
  // tiománaí is a person: not "a driver of inflation"
  driver: atTheWheel, drivers: atTheWheel,
  // bailiúchán is a set of things, not the bins being emptied; bille is a law or a sum to pay, not a concert line-up
  collection: set => !/^(waste|bins?|refuse|rubbish|litter|recycling|debt|data|tax|toll|fare|blood|sample|ticket|parcel|school|late|early|for)$/.test(set.prev),
  bill: set => !/\b(fits?|fitted|fitting|suits?|suited|tops?|topped|topping) (the|that|this)$|\bon (the|that|this|the same)$/.test(set.run),
  // cosúil le compares two things: not "I'd like to", "I was like, 'yeah'"
  like: set => !!set.next && !/^(would|to)$|['’]d$/.test(set.prev),
  // faoi bhun and os cionn need something after them: not "watch below", "listen back above"
  below: set => !!set.next && !LINKS.has(set.next), above: set => !!set.next && !LINKS.has(set.next),
  // timpeall, not "this time around"; oscail, not "opened fire", "opened up about"
  around: set => !/^(time|turn|turned|turning)$/.test(set.prev), opened: set => !set.particleNext && set.next !== "fire",
  // tír is a nation, not "country music" or "cross country"
  country: set => set.prev !== "cross" && !/^(music|house|club|roads?|lane|singer|star|life)$/.test(set.next),
  // iontach and margadh, not "a great deal of comfort"
  great: set => set.next !== "deal", deal: set => !(/^(great|good)$/.test(set.prev) && set.next === "of"),
  // íoctha is money, not "tributes have been paid"
  paid: set => !/\b(tributes?|attention|respects?)\b/.test(set.run) && !/^(tribute|an?|his|her|their)$/.test(set.next),
  // rian, not "on track"; glao is on the phone, not "made the call to retire", "a selection call"
  track: set => set.prev !== "on",
  call: set => !/^(to|for)$/.test(set.next) && !/\bma[dk]e (the|that)$/.test(set.run) && !/^(selection|unpopular|judgement)$/.test(set.prev),
  // réimse is a spread of things, not "from close range", "tickets range from"
  range: set => !/^(close|long|short|scoring)$/.test(set.prev) && set.next !== "from",
  // cóireáil is medical, not "preferential treatment"
  treatment: set => !/^(equal|preferential|special|favourable|poor|fair|unfair|cruel|harsh|better)$/.test(set.prev) && !/^(of|towards?)$/.test(set.next),
  // comh-aireacht is the government's, not "trophy cabinet"; scamall is in the sky
  cabinet: set => !/^(trophy|filing|kitchen|medicine|drinks|bathroom)$/.test(set.prev), cloud: set => !set.next || set.next === "of",
  // cothromaíocht, not "balance sheet", "hanging in the balance"
  balance: set => set.next !== "sheet" && !/\bin the$/.test(set.run),
  // tréimhse is a stretch of time, not "period poverty"
  period: set => !/^(poverty|products?|pains?|drama|property|properties|homes?|costume)$/.test(set.next),
  // French in English: "en route", "enfant terrible"
  route: set => set.prev !== "en", terrible: set => set.prev !== "enfant",
  // rang is a class at school, not "working class" or "a gulf in class"
  class: set => !/^(working|middle|upper|ruling|in)$/.test(set.prev),
  // tiomáin is a car, not "drive me mad"
  drive: set => !set.particleNext && !/^(on|me|you|him|her|it|us|them|home)$/.test(set.next),
  // titim is a fall, not "a drop of blood"
  drop: set => set.next !== "of",
  // imeall is the rim of a thing, not "a competitive edge"; malartú, not "an exchange with"
  edge: set => set.next === "of", exchange: set => set.next === "of",
  // cas, not "turn 18", "turn the heating on"
  turn: set => !set.particleNext && !/^(the|its) (heat|heating|lights?|back)\b/.test(set.ahead) && !/\p{N}/u.test(set.next) && !NUMBER_WORDS.has(set.next),
  // cothrom, not "fair to say"; fíneáil is money, not "fine form"
  fair: set => set.next !== "to" && !/\bthe \p{N}+$/u.test(set.run), fine: set => set.afterDet && set.nounEnd && !/ing$/.test(set.next),
  // crua is hard as a rock, not "hard to see"; gearr is a short length, not "fell short of"
  hard: set => !/^(to|for|on|hats?|shoulder|right|left|edge)$/.test(set.next),
  short: set => set.next !== "of" && !/^(f[ae]ll|falls|falling|fallen|stop|stops|stopped|stopping|cut|cutting|in|run|runs|running|ran|well|far|just|come|comes|coming|came|up|goals?|points?|seconds?|one|two|man)$/.test(set.prev),
  // soiléir, not "six points clear", "pulled clear"; coitianta, not "in common", "common ground"
  clear: set => set.next !== "of" && !/^(pull|pulls|pulled|pulling|points?|goals?|shots?|lengths|them|steer|steered|one|two|three|four|five|six|seven|eight|nine|ten|\p{N}+)$/u.test(set.prev),
  common: set => set.prev !== "in" && !/^(ground|thread|strength|sense|good|stock|market|currency|purpose|denominator)$/.test(set.next),
  // breise is extra, not "further afield"; sean, not "five months old", "a 23-year old"
  further: set => !/^(afield|away|back|up|down|into|along|behind|ahead|from|than|on|out|north|south|east|west|apart)$/.test(set.next),
  old: set => !/(^|-)(years?|months?|weeks?|days?|hours?)$/.test(set.prev),
  // buail le is meeting a person: not "meet on Tuesday", "meet EPA standards"
  meet: set => !!set.next && !/^(on|in|at|for|again|and|or|to|until|before|after|when|with|up|once|every|next|later|tomorrow|today|tonight|regularly|weekly|monthly)$/.test(set.next) &&
    !/\b(standards?|targets?|criteria|demands?|needs?|requirements?|deadlines?|obligations?|expectations?|projected|costs?|goals?|conditions|cross)\b/.test(set.ahead),
  // láithrigh is before a court or committee, not "did not appear damaged"; féach, not "you look so silly"
  appear: set => set.next === "before" || /^(in|at) .*\bcourt\b/i.test(set.ahead) || /\bmagistrates/i.test(set.ahead),
  look: set => /^(at|back|around|closely|through|inside|again)$/.test(set.next),
  // freasúra is the other side in parliament, not "their opposition to"; ordú is a command, not "running order"
  opposition: set => set.next !== "to", order: set => !/^(running|in|reverse|alphabetical|batting|pecking|working)$/.test(set.prev) && !/^of (acts|play|service|merit|business|events)\b/.test(set.ahead),
  // brú is a push, not to push; aghaidh, not "the challenges Ireland face"; lámh, not "hand over", "on hand to help"
  push: set => set.detNear, hand: set => !/^(to|on)$/.test(set.prev) && set.next !== "over" && !/\bgames? in$/.test(set.run),
  face: set => set.afterDet || (!set.nameBefore && !/^(sides?|teams?|that|which|who|we|they|you|i|all|also|now|could|and|to|will|may|must|can)$/.test(set.prev)),
  // machnamh is thinking, not "a reflection of"; creideamh is belief, not "in good faith"; seasta, not "fixed for 9 July"
  reflection: set => set.next !== "of", faith: set => set.prev !== "good", fixed: set => set.next !== "for",
  // socraigh, not "settle for a point"; cúisithe is in court, not "charged with monitoring"
  settle: set => !/^(for|claims|at|into|down)$/.test(set.next), charged: set => !/^with (monitor|address|oversee|find|lead|deliver|manag|ensur|protect|runn|mak|look|keep|bring|improv|develop)\w*ing\b/.test(set.ahead),
  // rug ar, not "caught my attention"; urchair, not golf: "five shots adrift"; cinnte, not "a certain try"
  caught: set => !/\b(attention|eye|surprise|off|out|up|on)\b/.test(set.ahead), certain: set => !/^(try|goal|defeat|death|win|victory)$/.test(set.next),
  shots: set => set.prev !== "dropped" && !/^(adrift|behind|ahead|back|clear|off|after|in|at|heading)$/.test(set.next),
  // ábhar, not "seemed content"; sliocht, not "to extract"; cóireáilte, not "treated so cruelly"
  content: set => !set.afterBe && set.next !== "with" && !/^(be|seem|seems|seemed|look|looks|looked|perfectly|quite|more)$/.test(set.prev), extract: set => set.prev !== "to",
  treated: set => !/^(so|like|as|with|badly|unfairly|fairly|differently|equally|to)$/.test(set.next),
  // glas is the colour, not a golf green; tinn, not "ill luck"; naisc, not a links golf course; gúna, not "dress code"
  green: set => !(set.prev === "the" && set.next !== "and" && (set.nounEnd || LINKS.has(set.next))), ill: set => !/^(luck|discipline|will|feeling|effects?|health|gotten|advised)$/.test(set.next),
  links: set => !/^(golf|course)$/.test(set.next), dress: set => !/^(codes?|rehearsals?)$/.test(set.next),
  // céad is a hundred years, not a snooker break; faoi, not golf's "26 under"; gníomh, not "a hard act to follow"
  century: set => !/\b(knock\w*( in)?|hit|scor\w*|compil\w*|made) a$/.test(set.run), under: set => !/^\p{N}+$/u.test(set.prev),
  act: set => !/^(each|every|opening|headline|support|musical|live|hard|tough|balancing)$/.test(set.prev) && !/\bin on the$/.test(set.run),
  // iarratas is a form you send in, not "its application of principles" or a computer program; bealach, not "by the way"
  application: set => set.next !== "of" && !/^(management|software|web|mobile|phone|dating|workplace|computer)$/.test(set.prev),
  applications: set => !/^(management|software|web|mobile|phone|dating|workplace|computer)$/.test(set.prev) && !/\bplatforms and$/.test(set.run), way: set => !/\b(by the|under)$/.test(set.run),
  // iomlán, not a full moon or "full swing"; cuid is a part, not a section of a law
  full: set => !/^(moon|throttle|swing|stretch|time|house|stop|circle|steam|back|backs|forward)$/.test(set.next),
  section: set => !/\b(act|bill|law|amendment|constitution)\b/i.test(set.ahead) && !/^comments?$/.test(set.prev),
  // cónaigh is to have a home somewhere, not "live in the moment" or "the times we live in"
  live: set => !/^(through|with|on|now|like|to|up|out|by|forever)$/.test(set.next) && !/\b(moment|life|lives)\b/.test(set.ahead) &&
    !(set.next === "in" && /\b(times?|world|era|age|society|that) (that )?we$/.test(set.run)),
  // oscailt, not "the opening set"
  opening: set => set.next === "of" || /^(grand|official)$/.test(set.prev),
  // scaireanna, not "Rihanna shares three children"
  shares: set => !set.objectNext && !NUMBER_WORDS.has(set.next),
  // urchar, not "among those shot"; gaoth, not "wind down"
  shot: set => set.prev !== "those", wind: set => !set.particleNext,
  // fuar describes, so not "the cold sets in"
  cold: set => !(set.prev === "the" && !/^(weather|water|war|snap|spell|air|front|months|winter|case)$/.test(set.next)),
  // céim is from college, not "a degree of vulnerability"
  degree: set => !/^(of|or)$/.test(set.next),
  // úrscéal is a book, not "novel in that"; fonn is music, not "to the tune of €90bn"
  novel: set => !set.afterBe, tune: set => set.next !== "of",
  // achomharc is in law, not "an appeal for witnesses" or "global appeal"
  appeal: set => set.prev === "on" || /^(court|legal|failed|final|unsuccessful|successful)$/.test(set.prev) ||
    /^(against|stage|board|outcome|bid|court|hearing|judges?|process|tribunal|dismissed|rejected|upheld)$/i.test(set.next),
};

const meaningFits = (key, set) => !Object.hasOwn(ONE_MEANING, key) || ONE_MEANING[key](set);

// A plain verb follows its plural subject: "tickets cost", "unions vote to",
// "gardaí support". Only for words that are often verbs in news.
const OFTEN_VERB = new Set(["pay", "vote", "cost", "work", "rent", "support", "protest", "measure", "flood", "question",
  "search", "result", "change", "report", "travel", "increase", "visit", "strike", "study", "move", "face", "call",
  "claim", "talk", "plan", "help", "need", "push", "rise", "appeal", "score", "trade", "share", "meeting"]);
const pluralNoun = w => /^(people|gardaí|men|women|children|police|fans)$/.test(w) ||
  (/[^siu'’]s$/.test(w) && !/^(as|has|was|does|gas|hamas|christmas|towards|always|sales|sports|news|earnings|sanctions)$/.test(w));

// An adverb in -ly, not an adjective: "fully support O'Neill", but "early support", "weekly review".
const LY_ADVERB = w => /ly$/.test(w) && isAdverb(w) &&
  !/^(early|only|daily|weekly|monthly|yearly|hourly|nightly|quarterly|likely|unlikely|elderly|friendly|lovely|ugly|costly|deadly|lonely|orderly|timely|lively|holy|silly|scholarly|motherly|cowardly|ghostly|heavenly|unruly|grisly|curly|chilly|hilly|stately|leisurely|homely|disorderly)$/.test(w);
const splitTo = set => set.lead === "to" && /ly$/.test(set.prev);
const ANY_THING = /^(every|some|any|no)(thing|one|body)$/;

// False when dictionary Irish would not suit the word here: another meaning
// (above), or a noun where the English is a verb or an adjective (rules W8,
// W9). `verb` is isVerbLike's answer.
export function nounFits(key, verb, set) {
  if (!meaningFits(key, set)) return false;
  if (verb) return true;
  const nv = NOUN_VERB_WORDS.has(key);
  const nounAfterTo = set.prev === "to" && (/[^s]s$/.test(key) || set.before === "according");   // "due to costs"
  if (nv && set.verbCue && !nounAfterTo) return false;                   // "to help", "it plans"
  if (nv && !/s$/.test(key) && (/['’]d$/.test(set.lead) || LY_ADVERB(set.prev))) return false; // "she'd sign up", "fully support"
  if (nv && set.afterPerfect && !/s$/.test(key)) return false;           // "has forecast"
  if (nv && /[^s]s$/.test(key) && ANY_THING.test(set.prev)) return false; // "everything changes"
  if (OFTEN_VERB.has(key) && !set.afterDet && pluralNoun(set.before.toLowerCase())) return false;   // "tickets cost", "unions vote"
  if ((nv || key === "forces") && key !== "stars" && /[^s]s$/.test(key) && !set.detNear && set.opensObject && !DAY.test(set.next)) return false; // "and forces ECB"
  if (nv && !/s$/.test(key) && /^(i|we|you|they)$/.test(set.lead)) return false;    // "you sometimes experience"
  if (nv && set.objectNext && !set.afterDet) return false;               // "Kate shares her tips", "help break the"
  if (set.modalLead && looksNoun(key)) return false;                     // "will match", "don't judge", "could not flood"
  if (set.prev === "to" && looksNoun(key) && set.opensObject) return false; // "to pay a", "to witness Marine"
  if ((nv || key === "house") && splitTo(set)) return false;             // "to deservedly score", "to temporarily house"
  // "is meeting Mr Burnham", "to meeting them", "is training with": a verb.
  // A known -ing noun with no object stays a noun: "access to funding",
  // "got funding from", "the problem is housing".
  if (/ing$/.test(key) && (set.afterCopula || set.prev === "to") &&
    (!KNOWN_NOUN_ING.has(key) || set.opensObject || /^with$/i.test(set.next))) return false;
  if (VERB_ING.has(key) && set.opensObject && !set.detNear && !set.nameBefore) return false;   // "after meeting Mr Rubio"
  if (NOUN_ADJ_WORDS.has(key) && set.modifies) return false;            // "the final day"
  if (/^(potential|future)$/.test(key) && /^\p{Lu}/u.test(set.next)) return false; // "potential World Cup opponents"
  return true;
}

// ---- The checked list (scripts/checked-words.json) ----

// Where each kind of checked word fits, from what wordSetting says about the
// words around it. A word that is not clearly used that way stays in English.
const FITS = {
  "leave in English": () => false,
  "anywhere": () => true,
  // Not where a verb belongs: "to access", "they plan", "trust him", "a shift
  // that shaped". A word ending in -s with a subject before it or an object
  // after it is a verb too ("Kerry wins", "wins the cup"), and so is an -ing
  // word after a be-form ("is writing").
  "noun": (set, key) => !set.verbCue && !set.modalLead && !splitTo(set) && !/^(i|we|they)$/.test(set.lead) && !set.objectNext && !(set.prev === "that" && !set.nounEnd) &&
    !(/[^s]s$/.test(key) && (set.subjectBefore || set.particleNext || set.opensObject)) &&
    !(/ing$/.test(key) && set.afterCopula),
  // Also a verb or an adjective in English, so only where nothing but a noun
  // can be: "the finish of", "a tough call", not "the Government aims to".
  "clear noun": (set, key) => !set.verbCue && !set.modalLead && set.detNear && set.nounEnd && !(/[^s]s$/.test(key) && set.next === "to"),
  "adjective": set => !plainVerbSpot(set),
  // "past" also means beyond: "the past week", not "ran past defenders". An
  // -ly word next is no noun: "the individual directly involved".
  "before its noun": (set, key) => !plainVerbSpot(set) && set.modifies && !/ed$/.test(set.next) && !isAdverb(set.next) && (key !== "past" || set.afterDet),
  "verb": set => !set.particleNext && plainVerbSpot(set),
  // The past is spelt the same (put, hit, read), so "they put" could be either.
  "verb after to": set => !set.particleNext && (set.modalLead || set.lead === "to"),
  "present": set => !set.particleNext && !set.afterDet && !set.afterOwner && !(plainVerbSpot(set) && set.lead !== "who") &&
    (set.subjectBefore || set.opensObject || set.modifies),
  // Only with a clear subject before it or an object after it, for a word
  // that is as often a plural noun: "she works for", not "the works".
  "clear present": set => FITS.present(set) && (set.subjectBefore || set.objectNext),
  // "The club announced plans" and "the announced plans" look alike, so the
  // past needs a subject before it or an object after it, and the form for
  // "was announced" needs a be-form, "has", "by" or "the newly".
  "past": (set, key) => !set.particleNext && !set.afterDet && !set.afterOwner && !set.afterBe && !set.perfectLead &&
    !set.modalLead && set.lead !== "to" && !set.describes && !/^by$/i.test(set.next) &&
    (PAST_ONLY.has(key) || set.subjectBefore || set.opensObject || /^that$/i.test(set.next)),
  "done": (set, key) => !set.particleNext && (set.afterBe || set.perfectLead || (set.describes && !!set.next) ||
    (/^by$/i.test(set.next) && !set.subjectBefore) || (set.afterDet && set.modifies && /(ed|wn)$/.test(key))),
};
const CHECKED_VERBS = new Set(["verb", "verb after to", "present", "clear present", "past", "done"]);
const CHECKED_NOUNS = new Set(["noun", "clear noun", "adjective", "before its noun"]);

const inTopic = (entry, { topic } = {}) =>
  (!entry.only || entry.only.includes(topic)) && !(entry.not && entry.not.includes(topic));

// True when the checked list says this word stays in English in this part of
// the paper, even with Irish on Joe's list: his "strike" is stailc, a
// stoppage, which is wrong for a drone strike or a shot at goal.
const staysEnglish = (key, dict, ctx) =>
  (own(dict.checked?.words, key) || []).some(e => e.irish === null && inTopic(e, ctx));

// The checked entry that fits this word here, or undefined.
export function checkedFor(key, set, dict, ctx = {}) {
  if (!meaningFits(key, set)) return undefined;
  return (own(dict.checked?.words, key) || []).find(e => inTopic(e, ctx) && FITS[e.kind](set, key));
}

// Tier and score for one unit, or null when it must not be marked here.
//   tier 3: dictionary, sense, place or phrase, and noun-like
//   tier 2: dictionary, other
//   tier 1: checked list, a noun or an adjective
//   tier 0: checked list, other
// Within a tier: +3 after a determiner, +1 plural, +1 for a plain (not
// abstract) noun, -4 for -ly, -ing or -ed.
export function rankUnit(unit, tokens, pct, dict, ctx = {}) {
  const key = unit.key;
  const set = wordSetting(tokens, unit.i, unit.j, key);
  const { prev, next, afterDet, verbCue } = set;
  let hit = unit.phrase ? { irish: unit.irish, source: unit.source } : dictionaryFor(unit.text, { next, prev, before: set.before, ctx, det: set.detNear, end: set.senseEnd }, dict);
  let tier, verb;
  if (hit) {
    if (hit.irish === null) return null;
    verb = hit.source !== "place" && isVerbLike(key, hit.irish, { englishList: fromDictionary(hit.source) });
    if (SKIP_ROOT_FORMS && fromDictionary(hit.source) && ROOT_FORMS.has(key)) return null;   // question 9
    if (hit.source !== "place" && !unit.phrase) {
      // W9: "the show", "the launch show", "a show." are nouns; present-tense
      // Irish (léiríonn) is also wrong after "to" or a modal ("to show").
      if (verb && (afterDet || (!/(ed|s)$/.test(key) && (set.detNear || (!verbCue && set.nounEnd))))) return null;
      if (verb && (set.modalLead || prev === "to" || prev === "not") && /(íonn|aíonn|eann|ann)$|^deir$/.test(hit.irish)) return null;
      // A section sense is noun Irish too: "can match" in a sport story is a verb.
      if ((fromDictionary(hit.source) || hit.source === "sense") && !nounFits(key, verb, set)) return null; // W8: "to help", "will match"
      // G3: the Irish verb form must match the English. After a be-form or
      // before "by" an -ed word is passive ("was announced", "published by"),
      // so past active Irish (d'fhógair) is wrong; after a subject it is
      // active, so a participle (dúnta) is wrong.
      if (set.pastForm && pastActiveShape(hit.irish) && (set.afterBe || /^by$/i.test(next) || !activePast(key, set))) return null;
      if (set.pastForm && participleShape(hit.irish) && !pastActiveShape(hit.irish) && !set.afterBe &&
        (set.subjectBefore || set.objectAfter)) return null;
    }
    const noun = looksNoun(key) || (NOUN_VERB_WORDS.has(key) && afterDet);
    tier = hit.source === "place" || (!verb && (noun || (hit.source === "sense" && afterDet))) ? 3 : 2;
  } else {
    const entry = CHECKED_AT[pct] === "none" ? undefined : checkedFor(key, set, dict, ctx);   // question 1
    if (!entry) return null;                                                          // on no list: stays in English
    hit = { irish: entry.irish, source: "checked" };
    verb = CHECKED_VERBS.has(entry.kind);
    tier = CHECKED_NOUNS.has(entry.kind) ? 1 : 0;
    if (CHECKED_AT[pct] !== "normal" && tier < 1) return null;                        // question 2
  }
  let score = 0;
  if (unit.phrase) score += 3;          // a whole dictionary phrase is prime vocabulary (W5)
  if (afterDet) score += 3;
  if (/[^s]s$/.test(key) && !/(ss|us|is)$/.test(key)) score += 1;
  if (!ABSTRACT_ENDINGS.test(key)) score += 1;
  if (!unit.phrase && (/ly$/.test(key) || (/ing$/.test(key) && !KNOWN_NOUN_ING.has(key)) || (/ed$/.test(key) && !ED_NOUNS.has(key)))) score -= 4;
  return { tier, score, hit };
}

// Tiers each level may use (the table in rule section 1). Tier 1 at
// Foundation is gap repair only.
export function tierAllowed(tier, pct, { gapRepair = false } = {}) {
  if (tier >= 3) return true;
  if (tier === 2) return pct >= 25;
  if (CHECKED_AT[pct] === "normal") return true;
  if (CHECKED_AT[pct] === "gap") return tier === 1 && gapRepair;
  return false;
}

// ---- Phrases (rule W5) ----

// Multi-word keys of the dictionary (senses, overrides, extra and checked lists, places),
// indexed by their first word, longest first. Keys match case-insensitively
// across single spaces or hyphens, so "cost of living", "Cost of Living" and
// "year-on-year" all find their entry.
const PHRASE_INDEX = new WeakMap();
const splitKey = key => key.toLowerCase().split(/[\s-]+/).filter(Boolean);

export function phraseIndex(dict) {
  let idx = PHRASE_INDEX.get(dict);
  if (idx) return idx;
  idx = new Map();
  const keys = new Set([
    ...Object.keys(dict.senses || {}), ...Object.keys(dict.overrides), ...Object.keys(dict.extra || {}),
    ...Object.keys(dict.checked?.phrases || {}), ...Object.keys(dict.places), ...Object.keys(dict.towns || {}),
  ]);
  for (const key of keys) {
    const words = splitKey(key);
    if (words.length < 2) continue;
    if (!idx.has(words[0])) idx.set(words[0], []);
    idx.get(words[0]).push({ key, words });
  }
  for (const list of idx.values()) list.sort((a, b) => b.words.length - a.words.length);
  PHRASE_INDEX.set(dict, idx);
  return idx;
}

// The last token index of `entry` when it starts at token i, else -1.
function matchPhraseAt(tokens, i, entry) {
  let k = i;
  for (let w = 1; w < entry.words.length; w++) {
    const sep = tokens[k + 1], word = tokens[k + 2];
    if (sep !== " " && sep !== "-") return -1;
    if (!word || word.toLowerCase() !== entry.words[w]) return -1;
    k += 2;
  }
  return k;
}

// True when token i opens a sentence (or the text), so a capital there is
// not a sign of a name.
export function atSentenceStart(tokens, i) {
  for (let j = i - 1; j >= 0; j--) {
    if (/^\s+$/.test(tokens[j])) continue;
    return /^[.!?:"“‘(\[]$/.test(tokens[j]);
  }
  return true;
}

// Dictionary phrases in the text, left to right, longest match first, never
// overlapping. Each is { i, j, text, key, irish, source } where i..j are the
// token indices it covers; `irish === null` means "leave these words in
// English" (a senses null).
//   body: true for story text, where NEVER_TRANSLATE place words stay
//   English as before (question 5); false for headlines.
//   checked: true to use the checked list's phrases too (never in headlines).
export function findPhrases(tokens, dict, ctx = {}, { body = true, headline = false, checked = false } = {}) {
  const idx = phraseIndex(dict);
  const found = [];
  for (let i = 0; i < tokens.length; i++) {
    if (!isWordToken(tokens[i])) continue;
    const list = idx.get(tokens[i].toLowerCase());
    if (!list) continue;
    for (const entry of list) {
      const j = matchPhraseAt(tokens, i, entry);
      if (j < 0) continue;
      const text = tokens.slice(i, j + 1).join("");
      const next = nextWord(tokens, j);
      const prev = prevWord(tokens, i);
      const hit = phraseIrish(entry.key, { ctx, prev, next, body, dict, headline, checked });
      if (hit === undefined) continue;
      if (hit.town && !townHere(tokens.slice(i, j + 1).filter(isWordToken), wordBefore(tokens, i), next, ctx)) continue;
      // A capital inside the phrase, or at its start mid-sentence, means a
      // name ("Mental Health Ireland") unless the entry itself is a name.
      const caps = tokens.slice(i, j + 1).filter((t, n) => isWordToken(t) && /^\p{Lu}/u.test(t) && !(n === 0 && atSentenceStart(tokens, i)));
      if (hit.irish && caps.length && hit.source !== "place" && !/\p{Lu}/u.test(hit.irish)) continue;
      const { town, ...use } = hit;
      found.push({ i, j, text, key: entry.words.join(" "), ...use });
      i = j;
      break;
    }
  }
  return found;
}

// Irish for a phrase key: place, then approved sense, then overrides, then
// the extra list (not in headlines), then the checked list. undefined when it
// should not be used here.
function phraseIrish(key, { ctx, prev, next, body, dict, headline, checked }) {
  const lower = key.toLowerCase();
  if (own(dict.places, lower) !== undefined) {
    const first = splitKey(lower)[0];
    const clubOrName = ctx.topic === "sport" || CLUB_NEXT.test(next) || /^\p{Lu}/u.test(next);
    if (!clubOrName && !(body && NEVER_TRANSLATE.has(first))) return { irish: own(dict.places, lower), source: "place" };
  } else if (own(dict.towns, lower) !== undefined) {
    const first = splitKey(lower)[0];
    const clubOrName = ctx.topic === "sport" || CLUB_NEXT.test(next) || /^\p{Lu}/u.test(next);
    if (!clubOrName && !(body && NEVER_TRANSLATE.has(first))) return { irish: own(dict.towns, lower), source: "place", town: true };
  }
  const sense = senseFor(lower, ctx, prev, dict, { next });
  if (sense !== undefined) return { irish: sense, source: "sense" };
  const hit = dictWord(dict, lower, { headline });
  if (hit) return hit;
  // A phrase the checked list leaves in English stays so everywhere.
  const entry = (own(dict.checked?.phrases, lower) || []).find(e => inTopic(e, ctx) && (checked || e.irish === null));
  return entry && { irish: entry.irish, source: "checked" };
}

// ---- Units ----

// A word joined by a hyphen to another word (nine-month, think-in,
// All-Ireland): its own Irish is wrong for the compound. A spaced dash
// ("word - TD") does not join. Dictionary hyphen phrases (year-on-year)
// are matched whole before this.
const HYPHEN = /^[-‐‑]$/;
export function inCompound(tokens, i, j) {
  return (HYPHEN.test(tokens[i - 1] || "") && isWordToken(tokens[i - 2] || "")) ||
    (HYPHEN.test(tokens[j + 1] || "") && isWordToken(tokens[j + 2] || ""));
}

// True when a single quote opened in `text` is still open at its end, so a
// ' or ’ after the next plural closes it ('the players' are) rather than
// marking a possessive. ‘ pairs with ’, and a ' after a space, a bracket or
// a double quote (or at the start) with the next ' followed by a space,
// punctuation or the end. A ' or ’ inside a word (hospital's, O’Brien) or
// after a plural with nothing open (nurses') is an apostrophe. Double
// quotes never close with a single one, so “a disaster” or "reflects
// travellers' desire" leave nothing open.
export function quoteOpen(text) {
  let curly = false, straight = false;
  const opens = k => k === 0 || /[\s(\[“‘"]/.test(text[k - 1]);
  const closes = k => k === text.length - 1 || !/[\p{L}\p{M}\p{N}]/u.test(text[k + 1]);
  for (let k = 0; k < text.length; k++) {
    const c = text[k];
    if (c === "‘") curly = true;
    else if (c === "’") { if (curly && closes(k)) curly = false; }
    else if (c === "'") {
      if (straight && !opens(k) && closes(k)) straight = false;
      else if (!straight && opens(k)) straight = true;
    }
  }
  return curly || straight;
}

// A plural possessive: "members' bar", "five years’ experience". The
// apostrophe is its own token, so POSSESSIVE does not see it. A closing
// quote ('the players' are) is told apart by a quote still open earlier in
// the same sentence; a quote that has closed ("a disaster”) does not count.
export function pluralPossessive(tokens, i) {
  const tok = tokens[i];
  if (!/s$/i.test(tok) || !/^['’]$/.test(tokens[i + 1] || "")) return false;
  if (!/^\s+$/.test(tokens[i + 2] || "") || !isWordToken(tokens[i + 3] || "")) return false;
  let s = i;
  while (s > 0 && !/^[.!?]$/.test(tokens[s - 1])) s--;
  return !quoteOpen(tokens.slice(s, i + 1).join(""));
}

// A word right inside square brackets ("[money]"): a marker there would
// read as "[[[airgead|money]]]" and break the app's [[irish|english]] parser.
export function inBrackets(tokens, i, j) {
  return tokens[i - 1] === "[" || tokens[j + 1] === "]";
}

// Everything that could carry a marker in this text at this level: the
// dictionary phrases plus every single word that passes shouldTranslate and
// is not inside a phrase. Sorted by position. Each unit:
//   { i, j, text, key, phrase, irish?, source?, start, end }
// where start..end are word positions (a phrase spans several).
export function candidateUnits(tokens, pct, dict, ctx = {}) {
  const wordPos = new Map();
  let n = 0;
  tokens.forEach((tok, i) => { if (isWordToken(tok)) wordPos.set(i, n++); });

  const phrases = findPhrases(tokens, dict, ctx, { checked: CHECKED_AT[pct] !== "none" });
  const covered = new Set();
  for (const p of phrases) for (let k = p.i; k <= p.j; k++) covered.add(k);

  const units = [];
  for (const p of phrases) {
    if (p.irish === null) continue;
    if (inBrackets(tokens, p.i, p.j) || inCompound(tokens, p.i, p.j) || pluralPossessive(tokens, p.j)) continue;
    units.push({ ...p, phrase: true, start: wordPos.get(p.i), end: wordPos.get(p.j) });
  }
  tokens.forEach((tok, i) => {
    if (!isWordToken(tok) || covered.has(i) || staysEnglish(tok.toLowerCase(), dict, ctx)) return;
    if (inBrackets(tokens, i, i) || inCompound(tokens, i, i) || pluralPossessive(tokens, i)) return;
    const ws = wordSetting(tokens, i, i, tok.toLowerCase());
    if (!shouldTranslate(tok, pct, nextWord(tokens, i), dict, { prev: prevWord(tokens, i), before: ws.before, ctx, det: ws.detNear, end: ws.senseEnd })) return;
    units.push({ i, j: i, text: tok, key: tok.toLowerCase(), phrase: false, start: wordPos.get(i), end: wordPos.get(i) });
  });
  return units.sort((a, b) => a.i - b.i);
}

// ---- Spacing (rules P1 to P5) ----

// Question 10: the longest run of English words allowed with no marker,
// wherever a word that can be marked exists.
export const MAX_GAP = { 10: 40, 25: 25, 50: 12 };
// Question 11: how many times one English word may be marked in a text.
export const REPEAT_CAP = { 10: 1, 25: 2, 50: 3 };
// Fewest words between two markers (P2).
export const MIN_BETWEEN = { 10: 4, 25: 3, 50: 2 };
// Most markers in one sentence, and in a sentence of LONG_SENTENCE+ words.
export const SENTENCE_CAP = { 10: [1, 2], 25: [2, 3], 50: [Infinity, Infinity] };
// Tuned from the draft's 30 words to 20 at Beginner and Foundation: with
// one marker per sentence up to 30 words, Beginner (dictionary only) fell
// 25% below today's density and Foundation 30% (rule L1 allows 15%).
export const LONG_SENTENCE = { 10: 20, 25: 20, 50: 30 };
// Foundation's gap repair (question 2): a gap of this many words with no
// dictionary word left in it may take a noun from the checked list. Half of Foundation's
// maxGap: at 25 (repair only over-long gaps) Foundation fell 31% below
// today's density; at 12 it stays within 10%.
export const GAP_REPAIR_FROM = 12;

// Everything about a level in one place (the replay reads this too).
export const LEVEL_RULES = Object.fromEntries([10, 25, 50].map(p => [p, {
  maxGap: MAX_GAP[p], minBetween: MIN_BETWEEN[p], repeatCap: REPEAT_CAP[p],
  sentenceCap: SENTENCE_CAP[p], longSentence: LONG_SENTENCE[p], checked: CHECKED_AT[p],
}]));

// Sentence number of every word position (summary.js's split, as the app
// and the metrics use) and the length of each sentence in words.
export function sentenceMap(text) {
  const ofWord = [];
  const lengths = [];
  splitSentences(text).forEach((sentence, n) => {
    const count = tokenize(sentence).filter(isWordToken).length;
    lengths.push(count);
    for (let k = 0; k < count; k++) ofWord.push(n);
  });
  return { ofWord, lengths };
}

// Ranked units that may be marked at this level: rankUnit says yes and the
// tier is allowed (the checked list at Foundation only for gap repair,
// flagged gapOnly).
export function rankedUnits(tokens, units, pct, dict, ctx = {}, { prefer } = {}) {
  const out = [];
  for (const u of units) {
    const r = rankUnit(u, tokens, pct, dict, ctx);
    if (!r) continue;
    const allowed = tierAllowed(r.tier, pct);
    if (!allowed && !tierAllowed(r.tier, pct, { gapRepair: true })) continue;
    // Checked words ending -ly, -ing or -ed (score below 0) wait for Intermediate.
    if (r.tier <= 1 && r.score < 0 && CHECKED_AT[pct] !== "normal") continue;
    // Summaries: words the same story's article marked at this level score
    // higher, so the app and the site agree more often (A6).
    const score = r.score + (prefer && prefer.has(u.key) ? 2 : 0);
    out.push({ ...u, ...r, score, gapOnly: !allowed });
  }
  return out;
}

// Choose markers gap by gap. Repeatedly take the largest gap (counting the
// start and the end of the text) that holds an eligible unit, and take its
// best one: tier, whole phrases (W5), the unit that shuts out the fewest
// others, the middle half of the gap, score, nearness to the middle and
// position. Stops at `target` markers, but goes on closing gaps longer than
// maxGap (P1).
//   kept:  units already marked (the level below's words), never dropped
//   first: units the first sentence may take if it would have none (F1)
export function pickMarkers(ranked, { words, sentences, target, pct, kept = [], first = [] }) {
  const rules = LEVEL_RULES[pct];
  const chosen = [];
  const uses = new Map();
  const perSentence = new Map();
  const capOf = n => rules.sentenceCap[sentences.lengths[n] >= rules.longSentence ? 1 : 0];
  const note = u => {
    uses.set(u.key, (uses.get(u.key) || 0) + 1);
    const sn = sentences.ofWord[u.start];
    perSentence.set(sn, (perSentence.get(sn) || 0) + 1);
  };
  for (const u of kept) {
    chosen.push(u);
    note(u);
  }
  // A kept unit's place is taken, whatever else covers it.
  const overlapsKept = u => kept.some(k => u.start <= k.end && k.start <= u.end);
  ranked = ranked.filter(u => !overlapsKept(u));

  // The sentence cap gives way in a gap longer than maxGap: no long gaps
  // (P1) matters more than the per-sentence limit (P2). The spacing and the
  // repeat cap never give way.
  const fits = (u, a, b, long) => u.start > a && u.end < b &&
    (a < 0 || u.start - a - 1 >= rules.minBetween) &&
    (b >= words || b - u.end - 1 >= rules.minBetween) &&
    !chosen.includes(u) &&
    (uses.get(u.key) || 0) < rules.repeatCap &&
    (long || (perSentence.get(sentences.ofWord[u.start]) || 0) < capOf(sentences.ofWord[u.start]));

  for (;;) {
    const need = chosen.length < target;
    const sorted = [...chosen].sort((x, y) => x.start - y.start);
    const gaps = [];
    let a = -1;
    for (const c of sorted) {
      gaps.push({ a, b: c.start });
      a = c.end;
    }
    gaps.push({ a, b: words });
    for (const g of gaps) g.len = g.b - g.a - 1;
    gaps.sort((x, y) => y.len - x.len || x.a - y.a);

    let picked = false;
    for (const g of gaps) {
      const long = g.len > rules.maxGap;
      if (!need && !long) break;
      let pool = ranked.filter(u => fits(u, g.a, g.b, long));
      // Foundation: the checked list only in a gap of GAP_REPAIR_FROM+ words
      // with no dictionary word left to mark there (question 2).
      const dictPool = pool.filter(u => !u.gapOnly);
      pool = dictPool.length || g.len < GAP_REPAIR_FROM ? dictPool : pool;
      if (!pool.length) continue;
      const mid = (g.a + g.b) / 2;
      const centre = u => (u.start + u.end) / 2;
      const inMiddle = u => Math.abs(centre(u) - mid) <= g.len / 4;
      // How many other units in this gap a pick would shut out (too close,
      // its sentence then full, its word then at the repeat cap). Taking the
      // unit that shuts out fewest, after the tier, packs the gap better
      // than the exact middle and keeps the thirds even.
      const shutOut = new Map(pool.map(u => {
        const sn = sentences.ofWord[u.start];
        const full = !long && (perSentence.get(sn) || 0) + 1 >= capOf(sn);
        const used = (uses.get(u.key) || 0) + 1 >= rules.repeatCap;
        let n = 0;
        for (const v of pool) {
          if (v === u) continue;
          if ((v.start - u.end - 1 < rules.minBetween && u.start - v.end - 1 < rules.minBetween) ||
            (full && sentences.ofWord[v.start] === sn) || (used && v.key === u.key)) n++;
        }
        return [u, n];
      }));
      pool.sort((x, y) =>
        (y.tier - x.tier) || (y.phrase - x.phrase) || (shutOut.get(x) - shutOut.get(y)) ||
        (inMiddle(y) - inMiddle(x)) || (y.score - x.score) ||
        (Math.abs(centre(x) - mid) - Math.abs(centre(y) - mid)) || (x.start - y.start));
      chosen.push(pool[0]);
      note(pool[0]);
      picked = true;
      break;
    }
    if (!picked) break;
  }

  // Rule F1: the first sentence never goes without Irish if a word there
  // can be marked, by this level's own rules or the first-sentence ones.
  // Spacing and the repeat cap still hold.
  if (!chosen.some(u => sentences.ofWord[u.start] === 0)) {
    const near = u => chosen.some(c => (u.start <= c.end && c.start <= u.end) ||
      (u.start > c.end && u.start - c.end - 1 < rules.minBetween) ||
      (c.start > u.end && c.start - u.end - 1 < rules.minBetween));
    const pool = [...ranked.filter(u => sentences.ofWord[u.start] === 0 && !u.gapOnly), ...first]
      .filter(u => !near(u) && !overlapsKept(u) && (uses.get(u.key) || 0) < rules.repeatCap)
      .sort((x, y) => (y.tier - x.tier) || (y.phrase - x.phrase) || (y.score - x.score) || (x.start - y.start));
    if (pool.length) chosen.push(pool[0]);
  }
  return chosen;
}

// Word spans [start, end, key] the rules could mark in `text` at this level
// (before any lookup). The replay uses it for "gaps with a markable word".
export function eligibleSpans(text, pct, dict, ctx = {}) {
  const tokens = tokenize(text);
  return rankedUnits(tokens, candidateUnits(tokens, pct, dict, ctx), pct, dict, ctx).map(u => [u.start, u.end, u.key]);
}

// ---- Levels ----

// The marker text for a unit. A place name keeps its own capitals.
export function markerFor({ hit, text }) {
  return `[[${hit.source === "place" ? hit.irish : matchCase(text, hit.irish.trim())}|${text}]]`;
}

// The markers of `keep` (the same text marked at the level below) as units
// of these tokens, so a level starts with every word the level below has
// (rule L2). Markers that do not line up with whole tokens are dropped.
export function keptUnits(tokens, keep) {
  if (!keep || plainText(keep) !== tokens.join("")) return [];
  const startAt = new Map(), endAt = new Map();
  let at = 0, word = 0;
  tokens.forEach((tok, i) => {
    const w = isWordToken(tok) ? word++ : -1;
    startAt.set(at, { i, w });
    at += tok.length;
    endAt.set(at, { i, w });
  });
  const out = [];
  for (const m of markerSpans(keep)) {
    const a = startAt.get(m.s), b = endAt.get(m.e);
    if (!a || !b || a.w < 0 || b.w < 0) continue;
    out.push({ i: a.i, j: b.i, start: a.w, end: b.w, text: m.en, key: m.en.toLowerCase(), marker: m.marker, kept: true });
  }
  return out;
}

// Units of the first sentence a level may take when its usual rules leave
// that sentence with no Irish (rule F1). The app shows only the RSS summary,
// often one sentence, and about one in seven had none at Beginner. Beginner
// may then take any dictionary word, not only nouns, but still no -ly, -ing
// or -ed word and never the checked list; Foundation may take a noun from the
// checked list there without the gap repair's 12-word gap.
export function firstSentenceUnits(tokens, units, pct, dict, ctx, sentences, { prefer } = {}) {
  const out = [];
  for (const u of units) {
    if (sentences.ofWord[u.start] !== 0) continue;
    const r = rankUnit(u, tokens, pct, dict, ctx);
    if (!r) continue;
    const ok = tierAllowed(r.tier, pct) || tierAllowed(r.tier, pct, { gapRepair: true }) ||
      (r.tier === 2 && r.score >= 0);
    if (!ok || (r.tier <= 1 && r.score < 0 && CHECKED_AT[pct] !== "normal")) continue;
    const score = r.score + (prefer && prefer.has(u.key) ? 2 : 0);
    out.push({ ...u, ...r, score, gapOnly: false });
  }
  return out;
}

// Mark about pct% of the candidate units in `text` as [[irish|english]].
// opts: { ctx, prefer, keep }: prefer is a Set of lowercase English to favour,
// keep the same text already marked at the level below.
export function buildLevel(text, pct, dict, { ctx = {}, prefer, keep } = {}) {
  const tokens = tokenize(text);
  const units = candidateUnits(tokens, pct, dict, ctx);
  const ranked = rankedUnits(tokens, units, pct, dict, ctx, { prefer });
  const words = tokens.filter(isWordToken).length;
  const sentences = sentenceMap(text);
  const chosen = pickMarkers(ranked, {
    words,
    sentences,
    target: Math.ceil(units.length * (pct / 100) * DENSITY[pct]),
    pct,
    kept: keptUnits(tokens, keep),
    first: firstSentenceUnits(tokens, units, pct, dict, ctx, sentences, { prefer }),
  });

  const marked = new Map(chosen.map(u => [u.i, u]));
  const result = [];
  for (let i = 0; i < tokens.length; i++) {
    const u = marked.get(i);
    if (!u) {
      result.push(tokens[i]);
      continue;
    }
    result.push(u.marker || markerFor(u));
    i = u.j;
  }
  return result.join("");
}

// Target markers = candidates x level x DENSITY. 1 is today's formula. The
// spacing rules (minBetween, sentence and repeat caps) now hold markers back
// where today's code crowded them, so Beginner and Foundation ask for more
// to stay within 15% of today's density (rule L1). Beginner then marks about
// as many dictionary nouns as its spacing rules allow. Raised to 2.2 and 1.2
// when the review fixes (G1 to G21) took out wrong markers: in short
// summaries the target is what holds markers back.
export const DENSITY = { 10: 2.2, 25: 1.2, 50: 1.2 };

// The English of every marker in a marked text, lowercased.
export function markedKeys(text) {
  return new Set([...text.matchAll(/\[\[[^|\]]+\|([^\]]+)\]\]/g)].map(m => m[1].toLowerCase().split(/[\s-]+/).join(" ")));
}

// ---- Headlines (rules H1 to H4) ----

export const HEADLINE_MAX = 3;
export const HEADLINE_MIN_LENGTH = 3;
// Months stay off in headlines as in story text (question 6).
const MONTHS = new Set(["january", "february", "march", "april", "june", "july", "august",
  "september", "october", "november", "december"]);

// A headline word with a capital is a name ("Katie Price", "Fair City",
// "White House") unless it opens the headline or follows : ? ! . or a dash.
function headlineStart(tokens, i) {
  for (let j = i - 1; j >= 0; j--) {
    if (/^\s+$/.test(tokens[j])) continue;
    return /^[:?!.–—-]$/.test(tokens[j]);
  }
  return true;
}

// Every headline unit that may carry Irish: dictionary phrases, place
// names and dictionary nouns (senses first), never the extra or checked lists,
// which Joe has not been through (H1, H3, X1).
function headlineCandidates(title, dict, ctx = {}) {
  const tokens = tokenize(title);
  const wordPos = new Map();
  let n = 0;
  tokens.forEach((tok, i) => { if (isWordToken(tok)) wordPos.set(i, n++); });
  const out = [];
  const covered = new Set();
  for (const p of findPhrases(tokens, dict, ctx, { body: false, headline: true })) {
    for (let k = p.i; k <= p.j; k++) covered.add(k);
    if (!p.irish) continue;
    if (inBrackets(tokens, p.i, p.j) || inCompound(tokens, p.i, p.j) || pluralPossessive(tokens, p.j)) continue;
    if (p.source !== "place" && DICT_VERBS.has(p.key)) continue;
    out.push({ i: p.i, j: p.j, text: p.text, irish: p.irish, source: p.source, phrase: true, start: wordPos.get(p.i), end: wordPos.get(p.j) });
  }
  tokens.forEach((tok, i) => {
    if (!isWordToken(tok) || covered.has(i)) return;
    const lower = tok.toLowerCase();
    const next = nextWord(tokens, i), prev = prevWord(tokens, i).toLowerCase();
    const at = { i, j: i, text: tok, phrase: false, start: wordPos.get(i), end: wordPos.get(i) };
    if (inBrackets(tokens, i, i) || /\p{N}/u.test(tok) || staysEnglish(lower, dict, ctx)) return;
    if (inCompound(tokens, i, i) || pluralPossessive(tokens, i)) return;
    const place = placeFor(tok, next, dict, { before: wordBefore(tokens, i), ctx });
    if (place !== undefined) {
      out.push({ ...at, irish: place, source: "place" });
      return;
    }
    if (/^\p{Lu}/u.test(tok) && !headlineStart(tokens, i)) return;      // part of a name (B5)
    // At the start of a headline (or after : or -) a capital followed by
    // another capital is the first word of a name: Man United, World Cup,
    // South Africa, West Bank, Law Society.
    if (/^\p{Lu}/u.test(tok) && /^\p{Lu}/u.test(next)) return;
    if (tok.length < HEADLINE_MIN_LENGTH || MONTHS.has(lower)) return;
    if (FUNCTION_WORDS.has(lower) || PARTICLES.has(lower) || NUMBER_WORDS.has(lower) ||
      GRAMMAR_WORDS.has(lower) || POSSESSIVE.test(tok)) return;
    if (CONTRACTION.test(tok) && dictWord(dict, lower, { headline: true }) === undefined) return;
    if (lower === "won" && AMOUNT.test(prev)) return;
    const ws = wordSetting(tokens, i, i, lower);
    const hit = dictionaryFor(tok, { next, prev, before: ws.before, ctx, det: ws.detNear, end: ws.senseEnd, headline: true }, dict);
    if (!hit || hit.irish === null) return;
    if (SKIP_ROOT_FORMS && hit.source === "dict" && ROOT_FORMS.has(lower)) return;
    if (isVerbLike(lower, hit.irish, { englishList: hit.source === "dict" })) return;   // nouns only (H3)
    const set = wordSetting(tokens, i, i, lower);
    const noun = looksNoun(lower) || (hit.source === "sense" && set.afterDet) || (NOUN_VERB_WORDS.has(lower) && set.afterDet);
    if (!noun) return;
    if (!nounFits(lower, false, set)) return;
    // A noun/verb word with no determiner and a name or a determiner after
    // it is the headline's verb: "Houthis attack Riyadh", "team plans Israel
    // match", "Casey Walsh talks Tall Tales". "drone attack" and "attack on" stay.
    if (NOUN_VERB_WORDS.has(lower) && !set.afterDet && (/^\p{Lu}/u.test(next) || DETERMINERS.has(next.toLowerCase()))) return;
    out.push({ ...at, irish: hit.irish, source: hit.source, afterDet: set.afterDet });
  });
  return { tokens, candidates: out };
}

// True when the headline has at least one word markHeadline may mark.
export function headlineHasEligible(title, dict, ctx = {}) {
  return headlineCandidates(title, dict, ctx).candidates.length > 0;
}

// Mark up to 3 headline units with Irish, using ONLY Joe's own Irish (places,
// approved senses, overrides), so the most visible text is always right. Places first, then phrases, then nouns after a determiner,
// then longer words; never two markers side by side (H2).
export function markHeadline(title, dict, ctx = {}) {
  const { tokens, candidates } = headlineCandidates(title, dict, ctx);
  candidates.sort((a, b) =>
    (b.source === "place") - (a.source === "place") || b.phrase - a.phrase ||
    (b.afterDet ? 1 : 0) - (a.afterDet ? 1 : 0) || b.text.length - a.text.length || a.start - b.start);
  const chosen = [];
  for (const c of candidates) {
    if (chosen.length >= HEADLINE_MAX) break;
    if (chosen.some(p => c.start - p.end < 2 && p.start - c.end < 2)) continue;
    chosen.push(c);
  }
  const byI = new Map(chosen.map(c => [c.i, c]));
  const out = [];
  for (let i = 0; i < tokens.length; i++) {
    const c = byI.get(i);
    if (!c) {
      out.push(tokens[i]);
      continue;
    }
    let irish = c.irish;
    if (c.source !== "place" && !/\p{Lu}/u.test(irish) && /^\p{Lu}/u.test(c.text)) {
      irish = irish.charAt(0).toUpperCase() + irish.slice(1);
    }
    out.push(`[[${irish}|${c.text}]]`);
    i = c.j;
  }
  return out.join("");
}

// ---- Story ----

// Levels actually generated. 75 (Advanced) and 100 (As Gaeilge) are locked
// funding goals in the app: the sentence-alignment approach isn't reliable
// enough to ship, so we don't generate them at all.
export const LEVELS = [10, 25, 50];
// The level each level builds on (rule L2), or undefined for Beginner.
export const levelBelow = pct => LEVELS[LEVELS.indexOf(pct) - 1];

// Everything processStory marks for one story: the article levels, the
// summary levels for the apps and the headline. Shared with the archive
// replay so the tests run exactly this path. Each level starts from the one
// below it, article and summary alike, so going up a level only ever adds
// Irish (rule L2). story: { title, text, rss, ctx }
export function markStory({ title, text, rss, ctx: about }, dict) {
  const ctx = { ...about, people: peopleIn(`${title}\n${text}\n${rss}`) };
  const levels = {};
  for (const pct of LEVELS) {
    levels[pct] = buildLevel(text, pct, dict, { ctx, keep: levels[levelBelow(pct)] });
  }
  const summaryLevels = {};
  for (const pct of LEVELS) {
    summaryLevels[pct] = buildLevel(rss, pct, dict, { ctx, prefer: markedKeys(levels[pct]), keep: summaryLevels[levelBelow(pct)] });
  }
  return { levels, summaryLevels, titleIr: markHeadline(title, dict, ctx) };
}

// ---- Marked text ----

const MARKER_RE = /\[\[([^|\]]+)\|([^\]]+)\]\]/g;

// Markers of a marked text with their offsets in its plain (English) text.
export function markerSpans(text) {
  const out = [];
  let plain = 0, last = 0;
  for (const m of text.matchAll(MARKER_RE)) {
    plain += m.index - last;
    out.push({ s: plain, e: plain + m[2].length, ga: m[1], en: m[2], marker: m[0] });
    plain += m[2].length;
    last = m.index + m[0].length;
  }
  return out;
}

export const plainText = text => text.replace(MARKER_RE, "$2");
