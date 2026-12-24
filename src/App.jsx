import { useState, useEffect, useLayoutEffect, useRef, useMemo, Fragment } from "react";
// Single source of truth for RTÉ categories, shared with scripts/generate.js.
// Pure ESM with no Node APIs, so Vite bundles it for the browser fine.
import { catInfo } from "../scripts/categories.js";
// The county list the generator already maintains. Vite bundles JSON directly,
// so no extra fetch, and it works for backfilled archive stories too.
import places from "../scripts/places.json";
// Marker parsing, Focal an lae and fetch time limits, tested in Node.
import {
  parseText, steadyUnits, focalFor, timeoutSignal,
  storyAddress, routeFor, routeForLocation, addressFor, withSearch, withAddresses, storyAt,
  rememberedLevel, rememberLevel, regionIn, packGroups, placeFinder, sharpLabel,
  recentDays, dayLabel, dayTabLabel,
} from "./helpers.js";
import GameView from "./Game.jsx";
import { glossFinder } from "./glossary.js";

const C = {
  navy: "#0d2137",
  amber: "#e8951e",
  bg: "#f4f1ec",
  card: "#ffffff",
  border: "#e8e2d9",
  text: "#111111",
  muted: "#6b6460",
  faint: "#a8a29a",
  // Tints of the two colours, for a picked level and an opened word.
  navyLight: "rgba(13,33,55,0.06)",
  amberLight: "rgba(232,149,30,0.12)",
};

// Toolbar sections. Each story falls into exactly one, which decides the tab
// it appears under. `cats` lists the Irish category labels that belong here,
// so Spórt gathers Peil, Iomáint, Sacar and Rugbaí, and Eile gathers everything
// that does not warrant its own tab. Either way each story still shows its own
// finer label in gold.
//
// Five fixed tabs, no overflow menu: they fit a 320px phone without scrolling.
// To promote something out of Eile, give it its own entry here and remove its
// categories from the eile list.
//
// generate.js writes a `section` field onto every story, so this map is only
// consulted for the built-in fallback stories and for older archive files.
// Categories and their sections live in scripts/categories.js, imported above.
const SECTIONS = [
  { id: "inniu",  label: "Inniu"  },
  { id: "eire",   label: "Éire"   },
  { id: "sport",  label: "Spórt"  },
  { id: "domhan", label: "Domhan" },
  { id: "eile",   label: "Eile"   },
];
// Each tab's address is its id: /eire, /sport (helpers.js addressFor).
const TAB_IDS = SECTIONS.map(s => s.id);

// How many stories the Inniu tab shows: the lead, then three rows of two.
const HOMEPAGE_COUNT = 7;

// A section tab wants at least this many stories. If today's pull is short, we
// top it up from the archive rather than showing a nearly empty tab.
//
// Both numbers are deliberately small. Backfill exists to fill a hole, not to
// pad a section out, so it stops as soon as the tab has one usable row. Topping
// up to 8 used to leave counts like 5, which spills into a second row and
// leaves three dead cells on a four-column grid.
const MIN_PER_SECTION = 4;
const TARGET_PER_SECTION = 4;
// How far back to look when topping up. Two days keeps things recent enough
// that a story still feels like news.
const BACKFILL_DAYS = 2;
// Grid columns, matching the CSS breakpoints on .ds-grid below.
const GRID_COLS = 3;
const GRID_COLS_WIDE = 4;

// Eile is the catch-all, so an RTÉ category nobody has mapped yet still shows
// up somewhere sensible instead of being quietly filed under Éire.
const sectionOf = s => {
  // Written by generate.js from today onwards
  if (s.section) return s.section;
  // Archive files predate that field but do carry the raw RTÉ category, so a
  // story tagged "Europe" still reaches Domhan rather than being filed under
  // Éire because its categoryIr was baked as the generic "Nuacht".
  const info = catInfo(s.category);
  if (info) return info[1];
  return "eile";
};

// The county a text names, in Irish (helpers.js placeFinder), for the gold
// labels and the export page's opening lines.
const placeIn = placeFinder(places);

// English for an Irish label, in small grey type beside it, as in the apps.
const glossOf = glossFinder(places);
function Gloss({ of, style }) {
  const en = glossOf(of);
  if (!en) return null;
  return <span className="ds-gloss" style={{ color: C.faint, fontWeight: 400, textTransform: "none", letterSpacing: "normal", marginLeft: 6, ...style }}>{en}</span>;
}

// Gold label on the card. Prefer the freshly resolved category so older archive
// stories show AN EORAIP rather than the generic NUACHT they were saved with,
// then sharpen a broad label (helpers.js sharpLabel): Domhan into the region
// the story names, Éire into its county. The morning run now saves the
// sharpened label, so the apps show it too.
const displayCat = s => {
  const info = catInfo(s.category);
  const label = (info && info[0]) || s.categoryIr || "Nuacht";
  return sharpLabel(label, s.title, s.summary, placeIn);
};

// The headline with its Irish words (titleIr: up to three hand-checked words,
// marked by the morning run), or the plain English for older stories.
const headlineParts = s => parseText(s.titleIr || s.title || "");

// Line icons for the bottom bar, like the app's: a newspaper, a pencil in a
// box, and an "i" for Faoi.
const navSvg = paths => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
    strokeLinecap="round" strokeLinejoin="round">{paths}</svg>
);
const NAV_ICONS = {
  feed: navSvg(<>
    <path d="M4 5h12v13a2 2 0 0 0 2 2H6a2 2 0 0 1-2-2z" />
    <path d="M16 9h3v9a2 2 0 0 1-2 2" />
    <path d="M7 9h6M7 12.5h6M7 16h4" />
  </>),
  game: navSvg(<>
    <path d="M11 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5" />
    <path d="M17.5 3.5a2.1 2.1 0 0 1 3 3L12 15l-4 1 1-4z" />
  </>),
  about: navSvg(<>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 11v5" />
    <circle cx="12" cy="7.8" r="0.6" fill="currentColor" />
  </>),
};

/** Stories for a tab. Inniu gets a spread across sections, newest first. */
function storiesForSection(stories, sectionId) {
  if (sectionId !== "inniu") {
    return stories.filter(s => sectionOf(s) === sectionId).sort(byNewest);
  }
  // Round-robin the sections so the homepage is never all one topic
  const buckets = new Map();
  for (const s of [...stories].sort(byNewest)) {
    const k = sectionOf(s);
    if (!buckets.has(k)) buckets.set(k, []);
    buckets.get(k).push(s);
  }
  const order = SECTIONS.filter(sec => sec.id !== "inniu" && buckets.has(sec.id)).map(sec => sec.id);
  const out = [];
  for (let round = 0; out.length < HOMEPAGE_COUNT && round < 20; round++) {
    let added = false;
    for (const id of order) {
      if (out.length >= HOMEPAGE_COUNT) break;
      const item = buckets.get(id)[round];
      if (item) { out.push(item); added = true; }
    }
    if (!added) break;
  }
  return out;
}

/**
 * Group a tab's stories under their Irish labels on desktop, so Spórt reads
 * as Rugbaí, CLG, Sacar and Domhan as An Eoraip, Meiriceá, An Úcráin rather
 * than one undifferentiated list. Two stories are enough for a heading;
 * small Gaelic games groups join under CLG; whatever is left joins the tab's
 * general group (Spórt eile, Domhan, Éire, Eile), where each story shows its
 * own label. Groups run largest first, the general group last. A tab with
 * nothing to group stays one list. No story is dropped to fill a row.
 */
const SPORT_FAMILY = { "Peil": "CLG", "Iomáint": "CLG", "Camógaíocht": "CLG", "Liathróid Láimhe": "CLG", "CLG": "CLG" };
const TAB_REST = { sport: "Spórt eile", domhan: "Domhan", eire: "Éire", eile: "Eile" };
const GROUP_MIN = 2;

function groupByCategory(stories, tab) {
  const whole = [{ label: null, items: stories }];
  if (stories.length < 4) return whole;
  const restLabel = TAB_REST[tab] || "Eile";
  // A story labelled only with the tab's own name (darts, motorsport and US
  // sport are just Spórt) or the generic Nuacht has no heading of its own.
  const tabName = (SECTIONS.find(x => x.id === tab) || {}).label;
  const labelOf = s => {
    const l = displayCat(s);
    return !l || l === tabName || l === "Nuacht" ? restLabel : l;
  };
  const bucket = list => {
    const m = new Map();
    for (const [k, item] of list) {
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(item);
    }
    return m;
  };
  let groups = [];
  let small = [];
  for (const [label, items] of bucket(stories.map(s => [labelOf(s), s]))) {
    if (items.length >= GROUP_MIN) groups.push({ label, items });
    else small.push(...items);
  }
  // Too few of one Gaelic game for a heading: together under CLG.
  if (tab === "sport") {
    const left = [];
    for (const [label, items] of bucket(small.map(s => [SPORT_FAMILY[labelOf(s)] || null, s]))) {
      if (label && items.length >= GROUP_MIN) {
        const same = groups.find(g => g.label === label);
        if (same) same.items.push(...items);
        else groups.push({ label, items });
      } else left.push(...items);
    }
    small = left;
  }
  // The tab's general group takes the leftovers, like stories together.
  let rest = groups.find(g => g.label === restLabel);
  groups = groups.filter(g => g !== rest);
  if (!groups.length) return whole;
  groups.sort((a, b) => b.items.length - a.items.length || a.label.localeCompare(b.label));
  if (small.length) {
    small = small.map((s, i) => [s, i]).sort((a, b) => labelOf(a[0]).localeCompare(labelOf(b[0])) || a[1] - b[1]).map(x => x[0]);
    rest = { label: restLabel, items: [...(rest ? rest.items : []), ...small], mixed: true };
  }
  if (rest) groups.push(rest);
  return groups;
}

/**
 * Trim a grid to whole rows.
 *
 * Five cards in a four-column grid means one full row and one lonely card with
 * three empty cells beside it. Dropping to four costs one story and reads as a
 * finished block. Anything that does not even fill one row is left alone, since
 * there is nothing to trim back to.
 */
function wholeRows(items, cols) {
  if (items.length <= cols) return items;
  return items.slice(0, Math.floor(items.length / cols) * cols);
}

/** Only show tabs that actually have something, plus Inniu. */
function availableSections(stories) {
  const present = new Set(stories.map(sectionOf));
  return SECTIONS.filter(sec => sec.id === "inniu" || present.has(sec.id));
}

/**
 * Top up thin sections from the archive.
 *
 * A newly-enabled feed takes a few days to build depth, and some sections are
 * just quiet. Rather than show a tab with two stories in it, we pull the last
 * few days and fill any section that is under MIN_PER_SECTION up to
 * TARGET_PER_SECTION. Today's stories always sort first, so the top of every
 * tab stays current and the older ones sit underneath with their real age.
 *
 * Runs after first paint, so it never delays today's stories appearing.
 */
async function backfillThinSections(todayStories) {
  const base = import.meta.env.BASE_URL;

  const counts = {};
  for (const s of todayStories) counts[sectionOf(s)] = (counts[sectionOf(s)] || 0) + 1;
  const thin = SECTIONS
    .filter(sec => sec.id !== "inniu" && (counts[sec.id] || 0) > 0 && (counts[sec.id] || 0) < MIN_PER_SECTION)
    .map(sec => sec.id);
  if (!thin.length) return [];

  // Don't re-add anything already on the page
  const seen = new Set();
  for (const s of todayStories) {
    if (s.link) seen.add(s.link.toLowerCase().replace(/[?#].*$/, "").replace(/\/$/, ""));
    if (s.title) seen.add(s.title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim());
  }

  const added = [];
  const need = { ...counts };
  const today = new Date();

  for (let d = 1; d <= BACKFILL_DAYS; d++) {
    if (!thin.some(id => (need[id] || 0) < TARGET_PER_SECTION)) break;
    const dt = new Date(today);
    dt.setDate(today.getDate() - d);
    const key = dt.toISOString().slice(0, 10);
    let data;
    try {
      const r = await fetch(`${base}data/archive/${key}.json`, { signal: timeoutSignal(5000) });
      if (!r.ok) continue;
      data = await r.json();
    } catch { continue; }

    for (const s of withAddresses(data.stories, key)) {
      const sec = sectionOf(s);
      if (!thin.includes(sec)) continue;
      if ((need[sec] || 0) >= TARGET_PER_SECTION) continue;
      const link = (s.link || "").toLowerCase().replace(/[?#].*$/, "").replace(/\/$/, "");
      const title = (s.title || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
      if ((link && seen.has(link)) || (title && seen.has(title))) continue;
      if (link) seen.add(link);
      if (title) seen.add(title);
      // Re-id so React keys can't collide with today's story-N ids
      added.push({ ...s, id: `${key}-${s.id}`, published: s.published || `${key}T09:00:00.000Z` });
      need[sec] = (need[sec] || 0) + 1;
    }
  }
  return added;
}

/**
 * The days before `day` (SPARE_DAYS), for the desktop grid to fill a row's gaps
 * (packGroups): each story once, without anything already on the page,
 * newest first, each with its own address.
 */
const SPARE_DAYS = 4;
async function loadSpares(day, onPage) {
  const base = import.meta.env.BASE_URL;
  const norm = s => (s.link || "").toLowerCase().replace(/[?#].*$/, "").replace(/\/$/, "");
  const seen = new Set(onPage.map(norm));
  const out = [];
  for (let d = 1; d <= SPARE_DAYS; d++) {
    const dt = new Date(`${day}T12:00:00Z`);
    dt.setUTCDate(dt.getUTCDate() - d);
    const key = dt.toISOString().slice(0, 10);
    try {
      const r = await fetch(`${base}data/archive/${key}.json`, { signal: timeoutSignal(8000) });
      if (!r.ok) continue;
      for (const s of withAddresses((await r.json()).stories, key)) {
        if (!s.link || seen.has(norm(s))) continue;
        seen.add(norm(s));
        out.push({ ...s, id: `${key}-${s.id}`, published: s.published || `${key}T09:00:00.000Z` });
      }
    } catch {}
  }
  return out.sort(byNewest);
}

const byNewest = (a, b) =>
  new Date(b.published || 0).getTime() - new Date(a.published || 0).getTime();

const CAT_MAP = {
  ireland: "Éire", sport: "Spórt", politics: "Polaitíocht",
  business: "Gnó", entertainment: "Siamsaíocht", world: "Domhan",
  health: "Sláinte", science: "Eolaíocht", technology: "Teicneolaíocht",
  culture: "Cultúr", weather: "Aimsir", travel: "Taisteal",
  dublin: "Baile Átha Cliath", hurling: "Iomáint", football: "Peil",
  rugby: "Rugbaí", election: "Toghchán", crime: "Coireacht",
  court: "Cúirt", housing: "Tithíocht", education: "Oideachas",
  environment: "Comhshaol", economy: "Eacnamaíocht", arts: "Ealaíon",
};

const FALLBACK_STORIES = [
  {
    id: "f1", title: "Government Announces Ambitious New Housing Plan",
    summary: "The Irish government has unveiled a major new housing strategy, promising to build fifty thousand homes over the next three years. The plan focuses heavily on affordable housing in Dublin, Cork, and Galway, where rents have reached record highs. The Taoiseach said the plan would be the largest state investment in housing since the 1970s.",
    category: "Ireland", categoryIr: "Éire", timeAgo: "2h ago",
    levels: {
      10: "The Irish [[rialtas|government]] has unveiled a major new [[straitéis|strategy]], promising to build fifty thousand [[tithe|homes]] over the next three years. The [[plean|plan]] focuses on affordable [[tithíocht|housing]] in Dublin, Cork, and Galway.",
      25: "The Irish [[rialtas|government]] has [[nochtaithe|unveiled]] a major new [[straitéis|strategy]], promising to [[tógáil|build]] fifty thousand [[tithe|homes]] over the next three [[blianta|years]]. The [[plean|plan]] focuses on affordable [[tithíocht|housing]] where [[cíosanna|rents]] have reached [[taifead|record]] highs.",
      50: "The Irish [[rialtas|government]] has [[nochtaithe|unveiled]] a major new [[straitéis|strategy]], [[gealltanas|promising]] to [[tógáil|build]] fifty thousand [[tithe|homes]] over the next three [[blianta|years]]. The [[plean|plan]] [[dírithe|focuses]] on [[tithíocht inacmhainne|affordable housing]] in Dublin, Cork, and Galway, where [[cíosanna|rents]] have reached [[taifead|record]] highs.",
      75: "Tá an [[rialtas|government]] [[Éireannach|Irish]] tar éis [[straitéis|strategy]] nua a [[nochtadh|unveil]], ag [[gealltanas|promising]] caoga míle [[teach|home]] a [[tógáil|build]] thar na trí [[blianta|years]] amach romhainn. Tá [[fócas|focus]] ar [[tithíocht inacmhainne|affordable housing]] i mBaile Átha Cliath, Corcaigh, agus Gaillimh.",
      100: "Tá an [[rialtas|government]] [[Éireannach|Irish]] tar éis [[straitéis|strategy]] mhór nua a [[nochtadh|unveil]], ag [[gealltanas|promising]] caoga míle [[teach|home]] a [[tógáil|build]] thar na trí [[blianta|years]] amach [[romhainn|ahead]]. Tá [[fócas|focus]] ar [[tithíocht inacmhainne|affordable housing]] i mBaile Átha Cliath, Corcaigh, agus Gaillimh, áit a bhfuil [[cíosanna|rents]] ag [[ardú|rising]] go [[mór|greatly]].",
    }
  },
  {
    id: "f2", title: "Leinster Rugby Reach Champions Cup Quarterfinals",
    summary: "Leinster Rugby secured their place in the Champions Cup quarterfinals with a dominant performance against Toulouse at the Aviva Stadium on Friday night. Two first-half tries put Leinster firmly in control, and despite a spirited Toulouse comeback, the Irish province held on to win by eleven points.",
    category: "Sport", categoryIr: "Spórt", timeAgo: "4h ago",
    levels: {
      10: "Leinster [[rugbaí|Rugby]] secured their [[áit|place]] in the Champions Cup [[ceathrúchrainn|quarterfinals]] with a dominant [[cluiche|performance]] against Toulouse at the Aviva [[Staidiam|Stadium]] on Friday night.",
      25: "Leinster [[rugbaí|Rugby]] [[dhaingniú|secured]] their [[áit|place]] in the Champions Cup [[ceathrúchrainn|quarterfinals]] with a [[ceannasach|dominant]] [[cluiche|performance]] against Toulouse. Two [[úide|tries]] in the first [[leath|half]] put Leinster in [[smacht|control]].",
      50: "Leinster [[rugbaí|Rugby]] [[dhaingniú|secured]] their [[áit|place]] in the Champions Cup [[ceathrúchrainn|quarterfinals]] with a [[ceannasach|dominant]] [[cluiche|performance]] against Toulouse. Two [[úide|tries]] in the first [[leath|half]] put Leinster in [[smacht|control]], and the Irish [[cúige|province]] [[coinneáil|held]] on to [[buaigh|win]] by eleven [[pointe|points]].",
      75: "[[Dhaingniú|Secured]] Leinster [[rugbaí|Rugby]] a [[áit|place]] sna Champions Cup [[ceathrúchrainn|quarterfinals]] le [[cluiche|performance]] [[ceannasach|dominant]] in éadan Toulouse. [[Chuir|put]] dhá [[úide|try]] sa chéad [[leath|half]] Leinster i [[smacht|control]], agus [[bhuaigh|won]] an [[cúige|province]] [[Éireannach|Irish]] faoi dheireadh.",
      100: "[[Dhaingniú|Secured]] Leinster [[rugbaí|Rugby]] a [[áit|place]] sna Champions Cup [[ceathrúchrainn|quarterfinals]] le [[cluiche|performance]] [[ceannasach|dominant]] in [[éadan|against]] Toulouse ag an Aviva [[Staidiam|Stadium]]. [[Chuir|put]] dhá [[úide|try]] sa [[chéad|first]] [[leath|half]] Leinster i [[smacht|control]], agus [[bhuaigh|won]] an [[cúige|province]] [[Éireannach|Irish]] ar [[fad|all]].",
    }
  },
  {
    id: "f3", title: "Wild Atlantic Way Voted Top European Scenic Drive",
    summary: "Ireland's Wild Atlantic Way has been voted the best scenic drive in Europe by a leading travel magazine, beating routes in Norway, Scotland, and the Amalfi Coast. The 2,500 kilometre route stretches from Donegal to Cork, passing through some of the most dramatic coastline on the continent.",
    category: "Travel", categoryIr: "Taisteal", timeAgo: "6h ago",
    levels: {
      10: "Ireland's Wild Atlantic Way has been voted the best scenic [[tiomáint|drive]] in Europe, [[buaigh|beating]] [[bealaí|routes]] in Norway, Scotland, and the Amalfi Coast.",
      25: "Ireland's Wild Atlantic Way has been [[vótáilte|voted]] the best [[radharcach|scenic]] [[tiomáint|drive]] in Europe, beating [[bealaí|routes]] in Norway, Scotland, and the Amalfi [[Cósta|Coast]].",
      50: "Ireland's Wild Atlantic Way has been [[vótáilte|voted]] the best [[radharcach|scenic]] [[tiomáint|drive]] in Europe, [[buaigh|beating]] [[bealaí|routes]] in Norway and Scotland. The [[bealach|route]] [[síneann|stretches]] from Donegal to Cork, passing through [[cósta|coastline]] [[drámatúil|dramatic]].",
      75: "Tá Wild Atlantic Way na hÉireann [[vótáilte|voted]] an [[tiomáint radharcach|scenic drive]] is [[fearr|best]] san [[Eoraip|Europe]]. [[Síneann|stretches]] an [[bealach|route]] 2,500 [[ciliméadar|kilometre]] ó Dhún na nGall go Corcaigh.",
      100: "Tá Wild Atlantic Way na [[hÉireann|Ireland]] [[vótáilte|voted]] an [[tiomáint radharcach|scenic drive]] is [[fearr|best]] san [[Eoraip|Europe]]. [[Síneann|stretches]] an [[bealach|route]] 2,500 [[ciliméadar|kilometre]] ó Dhún na nGall go Corcaigh, ag [[dul|passing]] tríd an [[gcósta|coastline]] is [[drámatúla|dramatic]] ar an [[Mór-roinn|continent]].",
    }
  },
  {
    id: "f4", title: "New Irish Language Tech Hub Opens in Galway",
    summary: "A new technology centre dedicated entirely to Irish language software and artificial intelligence has officially opened in Galway city. Over one hundred jobs have been created, with another fifty expected by the end of the year. The Minister for the Gaeltacht described it as a landmark moment for the language.",
    category: "Technology", categoryIr: "Teicneolaíocht", timeAgo: "8h ago",
    levels: {
      10: "A new [[teicneolaíocht|technology]] [[ionad|centre]] dedicated to Irish language [[bogearraí|software]] has opened in Galway. Over one hundred [[poist|jobs]] have been created.",
      25: "A new [[teicneolaíocht|technology]] [[ionad|centre]] [[dírithe|dedicated]] to Irish language [[bogearraí|software]] and [[intleacht shaorga|artificial intelligence]] has [[oscailte|opened]] in Galway, creating over one hundred new [[poist|jobs]].",
      50: "[[Osclaíodh|Opened]] [[ionad teicneolaíochta|technology centre]] nua i nGaillimh [[dírithe|dedicated]] ar [[bogearraí|software]] Gaeilge agus [[intleacht shaorga|artificial intelligence]]. [[Cruthaíodh|created]] níos mó ná céad [[post|job]] nua sa [[réigiún|region]].",
      75: "[[Osclaíodh|Opened]] [[ionad|centre]] [[teicneolaíochta|technology]] nua i nGaillimh atá [[dírithe|dedicated]] ar [[bogearraí|software]] Gaeilge agus [[intleacht shaorga|artificial intelligence]]. [[Cruthaíodh|created]] níos mó ná céad [[post|job]] nua.",
      100: "[[Osclaíodh|Opened]] [[ionad|centre]] [[teicneolaíochta|technology]] nua i nGaillimh atá [[dírithe|dedicated]] ar [[bogearraí|software]] Gaeilge agus [[intleacht shaorga|artificial intelligence]]. [[Cruthaíodh|created]] níos mó ná céad [[post|job]] nua, agus [[táthar ag súil|expected]] le caoga eile [[faoi|by]] [[deireadh|end]] na [[bliana|year]].",
    }
  },
  {
    id: "f5", title: "Record Numbers Visit National Museums This Year",
    summary: "Irish national museums and galleries have recorded their highest ever visitor numbers, with more than four million people passing through their doors since January. Officials credited free admission, improved facilities, and a growing interest in Irish history and culture.",
    category: "Culture", categoryIr: "Cultúr", timeAgo: "10h ago",
    levels: {
      10: "Irish national [[músaeim|museums]] and [[gailearaithe|galleries]] have recorded their highest ever [[cuairteoir|visitor]] numbers, with more than four million [[daoine|people]] since January.",
      25: "Irish national [[músaeim|museums]] and [[gailearaithe|galleries]] have [[taifeadta|recorded]] their highest ever [[cuairteoir|visitor]] numbers, with more than four million [[daoine|people]] since January.",
      50: "Tá [[músaeim|museums]] agus [[gailearaithe|galleries]] [[náisiúnta|national]] na hÉireann tar éis a [[líon|number]] is [[airde|highest]] [[cuairteoirí|visitors]] a [[thaifead|record]], le níos mó ná ceithre milliún [[duine|person]] ó [[Eanáir|January]].",
      75: "Tá [[músaeim|museums]] agus [[gailearaithe|galleries]] [[náisiúnta|national]] na hÉireann tar éis a [[líon|number]] is [[airde|highest]] [[cuairteoirí|visitors]] a [[thaifead|record]] i [[mbliana|this year]]. [[Luaigh|credited]] [[oifigigh|officials]] [[iontráil saor in aisce|free admission]] agus [[suim|interest]] ag [[fás|growing]] sa [[stair|history]] [[Éireannach|Irish]].",
      100: "Tá [[músaeim|museums]] agus [[gailearaithe|galleries]] [[náisiúnta|national]] na [[hÉireann|Ireland]] tar éis a [[líon|number]] is [[airde|highest]] [[cuairteoirí|visitors]] a [[thaifead|record]] i [[mbliana|this year]], le níos mó ná ceithre [[milliún|million]] [[duine|person]] ó [[Eanáir|January]].",
    }
  },
  {
    id: "f6", title: "Met Éireann Forecasts Warmest June in Decades",
    summary: "Met Éireann has forecast an exceptionally warm and dry June, with temperatures expected to reach twenty-six degrees in parts of the country. Meteorologists say a high pressure system over the Atlantic is responsible, and the settled spell could persist well into July.",
    category: "Weather", categoryIr: "Aimsir", timeAgo: "12h ago",
    levels: {
      10: "Met Éireann has forecast an exceptionally warm and dry [[Meitheamh|June]], with [[teochtaí|temperatures]] expected to reach twenty-six [[céim|degrees]] in parts of the [[tír|country]].",
      25: "Met Éireann has [[réamhaisnéisithe|forecast]] an exceptionally [[te|warm]] and [[tirim|dry]] [[Meitheamh|June]], with [[teochtaí|temperatures]] expected to reach twenty-six [[céim|degrees]] in [[codanna|parts]] of the [[tír|country]].",
      50: "Tá Met Éireann tar éis [[Meitheamh|June]] [[te|warm]] agus [[tirim|dry]] a [[réamhaisnéis|forecast]]. Táthar ag [[súil|expecting]] go [[sroichfidh|reach]] [[teochtaí|temperatures]] fiche a sé [[céim|degrees]] i [[gcodanna|parts]] den [[tír|country]].",
      75: "Tá Met Éireann tar éis [[Meitheamh|June]] [[eisceachtúil|exceptional]] [[te|warm]] agus [[tirim|dry]] a [[réamhaisnéis|forecast]] don [[tír|country]]. Táthar ag [[súil|expecting]] go [[sroichfidh|reach]] na [[teochtaí|temperatures]] fiche a sé [[céim|degrees]] i [[gcodanna|parts]] den [[tír|country]].",
      100: "Tá Met Éireann tar éis [[Meitheamh|June]] [[eisceachtúil|exceptional]] [[te|warm]] agus [[tirim|dry]] a [[réamhaisnéis|forecast]] don [[tír|country]]. Táthar ag [[súil|expecting]] go [[sroichfidh|reach]] na [[teochtaí|temperatures]] fiche a sé [[céim|degrees]], rud a [[dhéanfadh|would make]] é ar cheann de na [[Meitheamh|Junes]] is [[teo|hottest]] le [[scór bliain|twenty years]].",
    }
  },
];

const VISIBLE_LEVELS = ["10", "25", "50"];
const SNAP_LEVELS = [10, 25, 50];
const LEVELS_CONFIG = [
  { pct: 10, label: "Beginner", color: C.navy, bg: C.navyLight, tip: "Key nouns only" },
  { pct: 25, label: "Foundation", color: C.navy, bg: C.navyLight, tip: "Nouns and verbs" },
  { pct: 50, label: "Intermediate", color: C.navy, bg: C.navyLight, tip: "Most content words" },
];
// Locked levels shown as funding goals (slider positions 3 and 4)
const LOCKED_LEVELS = [
  { pct: 75, label: "Advanced" },
  { pct: 100, label: "As Gaeilge" },
];

const getLevel = pct => LEVELS_CONFIG.find(l => l.pct === pct) || LEVELS_CONFIG[0];
const getIrCat = c => { if (!c) return "Nuacht"; const l = c.toLowerCase(); for (const [k, v] of Object.entries(CAT_MAP)) if (l.includes(k)) return v; return "Nuacht"; };
const msAgo = d => { const m = Math.floor((Date.now() - d) / 60000); return m < 60 ? `${m}m ago` : m < 1440 ? `${Math.floor(m / 60)}h ago` : `${Math.floor(m / 1440)}d ago`; };

// Compute "time ago" live from a story's publish time so it stays accurate
// however long after generation the page is viewed. Falls back to the stored
// string for older data that has no `published` field.
const storyTimeAgo = s => {
  if (s.published) {
    const t = new Date(s.published).getTime();
    if (!isNaN(t)) return msAgo(t);
  }
  return s.timeAgo || "";
};

/**
 * Group parsed parts into wrap units for canvas layout.
 *
 * A unit is a run of segments that must stay on one line together: an Irish
 * word and the punctuation that follows it, a word and its closing quote.
 * Only whitespace in the source text creates a break opportunity, so a full
 * stop sitting after a marker can never be orphaned onto a line of its own,
 * and no phantom space is drawn between the word and the stop.
 *
 * `textOf` and `irishOf` let this serve both the story parts ({t, irish, v})
 * and the headline parts ({text, irish}), which are shaped differently.
 */
function buildWrapUnits(parts, textOf, irishOf) {
  const units = [];
  let current = null;
  parts.forEach((part, pi) => {
    const isIrish = irishOf(part);
    const raw = textOf(part) || "";
    if (!raw) return;
    for (const chunk of raw.split(/(\s+)/)) {
      if (!chunk) continue;
      if (/^\s+$/.test(chunk)) { current = null; continue; }
      if (!current) { current = { segs: [] }; units.push(current); }
      current.segs.push({ text: chunk, isIrish, pi });
    }
  });
  return units;
}

function measureUnit(ctx, unit) {
  return unit.segs.reduce((acc, s) => acc + ctx.measureText(s.text).width, 0);
}

/** The day's word under the lead story on Inniu. */
function FocalCard() {
  const [word, setWord] = useState(null);
  useEffect(() => {
    (async () => {
      try {
        const r = await fetch(`${import.meta.env.BASE_URL}data/focail.json`, { cache: "no-cache", signal: timeoutSignal(5000) });
        if (r.ok) setWord(focalFor(await r.json()));
      } catch {}
    })();
  }, []);
  if (!word) return null;
  return (
    <div className="ds-focal" style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 20, padding: "14px 16px 14px 18px", background: "#faf8f5", border: `1px solid ${C.border}`, borderRadius: 10, animation: "fadeIn 0.2s ease" }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="ds-focal-label" style={{ fontSize: "0.65rem", fontFamily: "system-ui, sans-serif", fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.1em", color: C.amber, marginBottom: 5 }}>Focal an lae<Gloss of="Focal an lae" /></div>
        <div style={{ display: "flex", alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
          <span style={{ fontFamily: "Georgia, serif", fontWeight: 700, fontSize: "1.35rem", color: C.navy }}>{word.ga}</span>
          <span style={{ fontFamily: "system-ui, sans-serif", fontSize: "0.9rem", color: C.muted }}>{word.en}</span>
        </div>
      </div>
    </div>
  );
}

async function fetchTodayContent() {
  // today.json keeps the same filename every day, so unlike the content-hashed
  // JS bundle it will happily sit in the browser and CDN cache after a deploy,
  // leaving people looking at yesterday's stories. "no-cache" does not disable
  // caching, it forces a revalidation: a cheap 304 when nothing has changed,
  // and fresh data the moment the morning run has been.
  const r = await fetch(`${import.meta.env.BASE_URL}data/today.json`, {
    cache: "no-cache",
    // Long enough for a slow phone connection: when it runs out the page
    // shows no stories at all.
    signal: timeoutSignal(15000),
  });
  if (!r.ok) throw new Error("not found");
  return await r.json();
}

// ---------------------------------------------------------------------
// Posted-story record
//
// The export page knows exactly which story went to Instagram and exactly
// which corrected words appeared on the card, but until now it threw that
// away as soon as the PNGs were generated. We keep it instead, keyed by
// date, so Focail na Seachtaine reads back seven posts rather than seven
// days of thirty unposted stories.
//
// localStorage is the working copy. public/data/posted.json is the durable
// copy: download the records and commit that file so the history survives a
// cleared browser or a different machine.
// ---------------------------------------------------------------------
const POSTED_KEY = "ds-posted";

function loadPostedLocal() {
  try { return JSON.parse(localStorage.getItem(POSTED_KEY) || "{}"); } catch { return {}; }
}

function savePostedLocal(date, record) {
  const all = loadPostedLocal();
  all[date] = record;
  try { localStorage.setItem(POSTED_KEY, JSON.stringify(all)); } catch {}
}

function lastNDateKeys(days) {
  const keys = [];
  const today = new Date();
  for (let d = 0; d < days; d++) {
    const dt = new Date(today);
    dt.setDate(today.getDate() - d);
    keys.push(dt.toISOString().slice(0, 10));
  }
  return keys;
}

// A word is only worth offering if it survives these. Same spirit as the old
// archive filters, but multi-word English is allowed through now, since merged
// adjective plus noun pairs are exactly the ones worth teaching.
function usableWord(irish, english, places) {
  if (!irish || !english) return false;
  if (/\d/.test(irish) || /\d/.test(english)) return false;
  if (WEEK_STOP.has(english.toLowerCase())) return false;
  if (english.length < 4 || irish.length < 3) return false;
  if (irish.toLowerCase() === english.toLowerCase()) return false;
  if (/[()[\]{}]/.test(irish)) return false;
  if (english.split(/\s+/).length > 3) return false;
  if (places.has(english.toLowerCase())) return false;   // county and place names
  return true;
}

const WEEK_STOP = new Set(["the","a","an","to","of","in","on","at","by","for","and","or","but","with","as","is","are","was","were","be","been","has","had","have","it","its","this","that","these","those","about","from","into","over","under","after","before","they","them","their","he","she","his","her","you","we","our","i"]);

// Rank the words that actually went out this week. A word that carried the
// headline, or turned up across several days, has earned its slide.
function wordsFromRecords(records, verified, places) {
  const seen = new Map();
  records.forEach(rec => {
    const headline = new Set((rec.headlineWords || []).map(s => s.toLowerCase()));
    (rec.words || []).forEach(w => {
      const irish = (w.irish || "").trim();
      const english = (w.english || "").trim();
      if (!usableWord(irish, english, places)) return;
      const k = irish.toLowerCase();
      const prev = seen.get(k);
      if (prev) {
        prev.days += 1;
        prev.inHeadline = prev.inHeadline || headline.has(k);
      } else {
        seen.set(k, {
          irish, english,
          verified: verified.has(english.toLowerCase()),
          days: 1,
          inHeadline: headline.has(k),
          date: rec.date,
          title: rec.title,
        });
      }
    });
  });
  return [...seen.values()].sort((a, b) =>
    (b.inHeadline - a.inHeadline) ||
    (b.days - a.days) ||
    (b.verified - a.verified) ||
    a.irish.localeCompare(b.irish)
  );
}

// Pull the last `days` archived story files and collect unique Irish words used.
// Marks each word verified if its English appears in the published overrides list.
async function fetchWeekWords(days = 7) {
  const base = import.meta.env.BASE_URL;
  let verified = new Set();
  let places = new Set();
  try {
    const vr = await fetch(`${base}data/verified.json`, { cache: "no-cache", signal: timeoutSignal(5000) });
    if (vr.ok) (await vr.json()).forEach(s => verified.add(s.toLowerCase()));
  } catch {}
  try {
    const pr = await fetch(`${base}data/places.json`, { cache: "no-cache", signal: timeoutSignal(5000) });
    if (pr.ok) Object.keys(await pr.json()).forEach(s => places.add(s.toLowerCase()));
  } catch {}

  // Committed history first, then this browser's records on top of it.
  let posted = {};
  try {
    const rr = await fetch(`${base}data/posted.json`, { cache: "no-cache", signal: timeoutSignal(5000) });
    if (rr.ok) posted = await rr.json();
  } catch {}
  posted = { ...posted, ...loadPostedLocal() };

  const records = lastNDateKeys(days).map(k => posted[k]).filter(Boolean);
  if (records.length) {
    return { source: "posted", days: records.length, words: wordsFromRecords(records, verified, places) };
  }

  // Nothing recorded yet, so fall back to the old archive sweep.
  verified = new Set([...verified, ...places]);
  return { source: "archive", days: 0, words: await scanArchiveWords(days, verified, base) };
}

async function scanArchiveWords(days, verified, base) {

  // Common English function words we never want as "words of the week"
  const STOP = new Set(["the","a","an","to","of","in","on","at","by","for","and","or","but","with","as","is","are","was","were","be","been","has","had","have","it","its","this","that","these","those","about","from","into","over","under","after","before","they","them","their","he","she","his","her","you","we","our","i"]);

  const seen = new Map(); // irish(lower) -> {irish, english, verified}
  const today = new Date();
  for (let d = 0; d < days; d++) {
    const dt = new Date(today);
    dt.setDate(today.getDate() - d);
    const key = dt.toISOString().slice(0, 10);
    try {
      const r = await fetch(`${base}data/archive/${key}.json`, { signal: timeoutSignal(5000) });
      if (!r.ok) continue;
      const data = await r.json();
      (data.stories || []).forEach(story => {
        // Only the levels the site actually shows. Older archive files also
        // carry 75 and 100, produced by a generator whose word alignment was
        // off by one, so every gloss in them is attached to the wrong word.
        // Reading those would poison the word suggestions.
        VISIBLE_LEVELS.forEach(lv => {
          const levelText = (story.levels || {})[lv];
          if (!levelText) return;
          const re = /\[\[([^|\]]+)\|([^\]]+)\]\]/g;
          let m;
          while ((m = re.exec(levelText)) !== null) {
            const irish = m[1].trim(), english = m[2].trim();
            const k = irish.toLowerCase();
            const ek = english.toLowerCase();
            // Quality filters: skip numbers, stop-words, too-short, and junk
            if (!irish || !english) continue;
            if (/\d/.test(irish) || /\d/.test(english)) continue;       // numbers like "1970idí"
            if (STOP.has(ek)) continue;                                  // function words
            if (english.length < 4 || irish.length < 3) continue;       // too short to be useful
            if (irish.toLowerCase() === ek) continue;                    // untranslated
            if (/[()\[\]{}]/.test(irish)) continue;                      // leftover junk
            if (english.split(/\s+/).length > 1) continue;              // single words only
            if (!seen.has(k)) {
              seen.set(k, { irish, english, verified: verified.has(ek) });
            }
          }
        });
      });
    } catch {}
  }
  // Verified first, then alphabetical
  return [...seen.values()].sort((a, b) => (b.verified - a.verified) || a.irish.localeCompare(b.irish));
}

// The page title from index.html; a story shows its headline there instead,
// so bookmarks and the browser's history tell stories apart.
const BASE_TITLE = typeof document !== "undefined" ? document.title : "Daily Scéal";

// The story an address names: today's file when the day is today, otherwise
// that day's copy in the archive. null when there is no such story.
async function loadAddressedStory(addr, todayData) {
  if (todayData && todayData.date === addr.day) {
    const s = storyAt(todayData, addr.n);
    if (s) return s;
  }
  try {
    const r = await fetch(`${import.meta.env.BASE_URL}data/archive/${addr.day}.json`, { signal: timeoutSignal(15000) });
    if (!r.ok) return null;
    return storyAt(await r.json(), addr.n);
  } catch {
    return null;
  }
}

/**
 * The date under the wordmark, which opens the week's days, as in the apps:
 * Today, Yesterday, then "Sat 21 Nov". Picking one shows that day's news.
 */
function DayMenu({ days, today, current, label, onPick }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const onKey = e => { if (e.key === "Escape") close(); };
    document.addEventListener("click", close);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("click", close); document.removeEventListener("keydown", onKey); };
  }, [open]);
  const style = { fontSize: "0.62rem", color: "rgba(255,255,255,0.4)", fontFamily: "system-ui, sans-serif", marginTop: 3, letterSpacing: "0.03em" };
  if (!days.length) return <div className="ds-date" style={style}>{label}</div>;
  return (
    <div style={{ position: "relative" }}>
      <button className="ds-date" onClick={e => { e.stopPropagation(); setOpen(o => !o); }} aria-haspopup="menu" aria-expanded={open}
        aria-label={`${label}. Choose another day`}
        style={{ ...style, background: "none", border: "none", padding: 0, cursor: "pointer", display: "flex", alignItems: "center", gap: 4 }}>
        {label}<span aria-hidden="true" style={{ fontSize: "0.5rem", opacity: 0.8 }}>▾</span>
      </button>
      {open && (
        <div role="menu" style={{
          position: "absolute", top: "calc(100% + 8px)", left: 0, zIndex: 200, minWidth: 170,
          background: C.card, border: `1px solid ${C.border}`, borderRadius: 10, padding: "6px 0",
          boxShadow: "0 8px 32px rgba(13,33,55,0.2)", fontFamily: "system-ui, sans-serif",
        }}>
          {days.map(d => {
            const on = d === current;
            return (
              <button key={d} role="menuitemradio" aria-checked={on} onClick={() => { setOpen(false); onPick(d); }}
                style={{ display: "flex", justifyContent: "space-between", width: "100%", gap: 12, background: "none", border: "none",
                  padding: "9px 16px", cursor: "pointer", fontSize: "0.85rem", textAlign: "left",
                  color: on ? C.navy : C.text, fontWeight: on ? 700 : 400 }}>
                <span>{dayLabel(d, today)}</span>{on && <span aria-hidden="true" style={{ color: C.amber }}>✓</span>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function Spinner() {
  return (
    <div style={{ textAlign: "center", padding: "60px 0" }}>
      <div style={{ display: "inline-block", width: 28, height: 28, border: `2px solid ${C.border}`, borderTop: `2px solid ${C.navy}`, borderRadius: "50%", animation: "spin 0.8s linear infinite" }} />
    </div>
  );
}

// Enter or Space on something that acts as a button but is not a <button>
// (kept as spans and divs so the layout stays exactly as it is).
const onActivate = fn => e => {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    e.stopPropagation();
    fn();
  }
};

function WordChip({ part, active, onToggle }) {
  const [hover, setHover] = useState(false);
  // Only real mice hover. A tap on a touchscreen fires a mouse event too, and
  // acting on it would pop the tooltip open before the click is registered.
  const show = active || hover;
  return (
    <span style={{ position: "relative", display: "inline" }}>
      <span onClick={e => { e.stopPropagation(); onToggle(); }}
        role="button" tabIndex={0} aria-expanded={show}
        aria-label={`${part.irish}: ${part.english}`}
        onKeyDown={onActivate(onToggle)}
        onPointerEnter={e => { if (e.pointerType === "mouse") setHover(true); }}
        onPointerLeave={() => setHover(false)}
        style={{
        cursor: "pointer",
        color: C.amber,
        fontWeight: 600,
        textDecoration: "underline",
        textDecorationColor: show ? C.amber : "rgba(232,149,30,0.45)",
        textDecorationThickness: "1.5px",
        textUnderlineOffset: "3px",
        background: show ? C.amberLight : "transparent",
        borderRadius: 3,
        padding: "0 2px",
        transition: "all 0.1s",
      }}>
        {part.irish}
      </span>
      {show && (
        <span style={{
          position: "absolute", bottom: "calc(100% + 8px)", left: "50%", transform: "translateX(-50%)",
          background: C.navy, color: "#fff", borderRadius: 8, padding: "8px 12px",
          whiteSpace: "nowrap", zIndex: 70, boxShadow: "0 8px 32px rgba(13,33,55,0.2)",
          fontSize: "0.82rem", fontFamily: "system-ui, sans-serif",
          display: "flex", alignItems: "center", gap: 8,
        }}>
          <span style={{ fontWeight: 600 }}>{part.english}</span>
          <span style={{ position: "absolute", top: "100%", left: "50%", transform: "translateX(-50%)", width: 0, height: 0, borderLeft: "5px solid transparent", borderRight: "5px solid transparent", borderTop: `5px solid ${C.navy}` }} />
        </span>
      )}
    </span>
  );
}

/**
 * A story that keeps its lines as the level changes. Every unit (a word, or
 * the words an Irish word stands for at any level) is laid out unseen at its
 * widest form; the lines found there are the lines shown at every level, so
 * moving the slider changes words but never which line they sit on.
 */
function SteadyStory({ texts, showing, activeWord, onToggle }) {
  const key = texts.join("\u0000");
  const units = useMemo(() => steadyUnits(texts), [key]);
  const measure = useRef(null);
  const [breaks, setBreaks] = useState(() => new Set());
  useLayoutEffect(() => {
    const el = measure.current;
    if (!el) return;
    const find = () => {
      const next = [];
      let top = null;
      for (let k = 0; k < el.children.length; k++) {
        const t = el.children[k].offsetTop;
        if (top !== null && t > top + 2) next.push(k);
        top = t;
      }
      setBreaks(prev => (prev.size === next.length && next.every(k => prev.has(k)) ? prev : new Set(next)));
    };
    find();
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(find) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [units]);

  if (!units) {
    return parseText(texts[showing]).map((p, i) =>
      p.t === "en" ? <span key={i}>{p.v}</span> :
        <WordChip key={i} part={p} active={activeWord === i} onToggle={() => onToggle(i)} />
    );
  }
  const show = (run, k) => run.map((p, j) =>
    p.t === "en" ? <span key={`${k}.${j}`}>{p.v}</span> :
      <WordChip key={`${k}.${j}`} part={p} active={activeWord === p.n} onToggle={() => onToggle(p.n)} />
  );
  return (
    <>
      <span ref={measure} aria-hidden="true" className="ds-steady-measure">
        {units.map((forms, k) => (
          <Fragment key={k}>
            {k > 0 && " "}
            <span className="ds-steady-unit">
              {forms.map((run, n) => (
                <span key={n}>{run.map((p, j) =>
                  p.t === "en" ? <span key={j}>{p.v}</span> : <span key={j} className="ds-steady-ir">{p.irish}</span>
                )}</span>
              ))}
            </span>
          </Fragment>
        ))}
      </span>
      {units.map((forms, k) => (
        <Fragment key={k}>
          {k > 0 && (breaks.has(k) ? <br /> : " ")}
          {show(forms[showing] || forms[0], k)}
        </Fragment>
      ))}
    </>
  );
}

/**
 * Section toolbar. Five fixed tabs, sized to their content and spread across
 * the width, so it fits a 320px phone with no sideways scroll and nothing
 * moves around between taps.
 */
function SectionBar({ sections, active, onSelect }) {
  // One navy line that slides to the tab you pick: placed under the active
  // tab's button, and moved there with a CSS transition. The first placing
  // and a resize jump straight there.
  const row = useRef(null);
  const [bar, setBar] = useState(null);
  const lastActive = useRef(null);
  useLayoutEffect(() => {
    const place = (animate) => {
      const btn = row.current?.querySelector('[aria-pressed="true"]');
      if (!btn) return;
      setBar({ left: btn.offsetLeft + 6, width: btn.offsetWidth - 12, animate });
    };
    // Slides only when the tab changed; tabs arriving or relabelled jump.
    place(lastActive.current !== null && lastActive.current !== active);
    lastActive.current = active;
    const onResize = () => place(false);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [active, sections.map(s => s.id + s.label).join("|")]);
  return (
    <nav className="ds-tabbar" style={{
      position: "sticky", top: 0, zIndex: 50, margin: "0 -20px",
      background: "rgba(255,255,255,0.97)",
      backdropFilter: "blur(12px)", WebkitBackdropFilter: "blur(12px)",
      borderBottom: `1px solid ${C.border}`,
    }}>
      <div ref={row} className="ds-tabs" style={{
        maxWidth: 640, margin: "0 auto", display: "flex",
        alignItems: "stretch", justifyContent: "space-between",
        padding: "0 8px", position: "relative",
      }}>
        {sections.map(sec => {
          const on = active === sec.id;
          return (
            <button key={sec.id} className="ds-tab" onClick={() => onSelect(sec.id)} aria-pressed={on}
              style={{
                // Natural width, not equal shares: equal shares ellipsise the
                // longer labels on a narrow phone.
                flex: "0 1 auto", minWidth: 0, background: "none", border: "none",
                padding: "13px 6px 11px", cursor: "pointer", position: "relative",
                fontFamily: "system-ui, sans-serif", fontSize: "clamp(0.56rem,2.5vw,0.68rem)",
                fontWeight: 700, letterSpacing: "0.04em", textTransform: "uppercase",
                color: C.amber,
                whiteSpace: "nowrap",
              }}>
              {/* Top-aligned, so the Irish names share a line whatever sits under them. */}
              <span style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "flex-start", gap: 1, height: "100%" }}>
                {sec.label}
                <Gloss of={sec.label} style={{ marginLeft: 0, fontSize: "clamp(0.52rem,2.2vw,0.62rem)" }} />
              </span>
            </button>
          );
        })}
        {bar && <span aria-hidden="true" className={bar.animate ? "ds-tab-bar ds-tab-bar-move" : "ds-tab-bar"} style={{
          position: "absolute", bottom: 0, left: 0, width: bar.width,
          transform: `translateX(${bar.left}px)`,
          height: 3, background: C.navy, borderRadius: "2px 2px 0 0",
        }} />}
      </div>
    </nav>
  );
}

// One story in the list. Identical on mobile whatever its position; on desktop
// the lead gets a bigger headline and the grid cells drop their summary, both
// driven by CSS classes on the containers rather than by measuring the window.
/**
 * Cut a summary at the last sentence that fits. RTÉ summaries run anywhere from
 * 500 to 3,000 characters, so the lead needs a limit, but ending mid-word on an
 * ellipsis looks broken. Ending on a full stop reads as a paragraph.
 */
function trimToSentence(text, max) {
  const t = (text || "").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("? "), cut.lastIndexOf("! "));
  if (end > max * 0.4) return cut.slice(0, end + 1);
  const space = cut.lastIndexOf(" ");
  return (space > 0 ? cut.slice(0, space) : cut) + "…";
}

function StoryRow({ story, index, onClick, showSummary = true, noBorder = false, fullSummary = false, lead = false }) {
  return (
    <div className="ds-story" onClick={() => onClick(story)}
      role="link" tabIndex={0} onKeyDown={onActivate(() => onClick(story))}
      style={{
        padding: "20px 0",
        borderBottom: noBorder ? "none" : `1px solid ${C.border}`,
        cursor: "pointer",
        animation: `fadeIn ${0.1 + index * 0.04}s ease`,
      }}
    >
      <div className="ds-meta" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
        <span className="ds-cat" style={{ fontSize: "0.65rem", fontFamily: "system-ui, sans-serif", fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.1em", color: C.amber }}>{displayCat(story)}<Gloss of={displayCat(story)} /></span>
        <span className="ds-ago" style={{ color: C.faint, fontSize: "0.7rem", fontFamily: "system-ui, sans-serif" }}>{storyTimeAgo(story)}</span>
      </div>
      <h3 style={{
        margin: "0 0 10px",
        fontSize: lead ? "clamp(1.6rem, 3.4vw, 2.5rem)" : "clamp(1rem,2.8vw,1.15rem)",
        overflowWrap: "break-word",
        lineHeight: lead ? 1.12 : 1.3,
        letterSpacing: lead ? "-0.015em" : "normal",
        fontWeight: 700, color: C.text, fontFamily: "Georgia, serif", transition: "color 0.15s",
      }}>{headlineParts(story).map((p, i) => p.t === "en" ? <span key={i}>{p.v}</span> :
        <span key={i} title={p.english} style={{ color: C.amber }}>{p.irish}</span>)}</h3>
      {lead && showSummary && (
        <p className="ds-summary" style={{ margin: 0, fontSize: "0.82rem", color: C.muted, lineHeight: 1.6, fontFamily: "system-ui, sans-serif" }}>
          {trimToSentence(story.summary, 460)}
        </p>
      )}
      {!lead && showSummary && (
        <p className="ds-summary" style={{
          margin: 0, fontSize: "0.82rem", color: C.muted, lineHeight: 1.6, fontFamily: "system-ui, sans-serif",
          ...(fullSummary
            ? {}
            : { display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }),
        }}>{story.summary}</p>
      )}
    </div>
  );
}

/** True on desktop widths. Used where CSS alone cannot restructure the list. */
function useIsDesktop(min = 1000) {
  const [is, setIs] = useState(() =>
    typeof window !== "undefined" && window.matchMedia(`(min-width:${min}px)`).matches);
  useEffect(() => {
    const mq = window.matchMedia(`(min-width:${min}px)`);
    const on = e => setIs(e.matches);
    mq.addEventListener("change", on);
    setIs(mq.matches);
    return () => mq.removeEventListener("change", on);
  }, [min]);
  return is;
}

/** How many columns .ds-grid is actually showing, so trims match what is drawn. */
function useGridCols(highlights) {
  const wide = useIsDesktop(1500);
  if (highlights) return 2;
  return wide ? GRID_COLS_WIDE : GRID_COLS;
}

/**
 * A tab's stories as desktop grid rows: grouped under their labels
 * (groupByCategory), small groups side by side (packGroups), and a row's
 * blank cells filled with stories from the last few days under the same
 * label, or any of the tab's for the general group or an ungrouped tab.
 * A small group that still leaves blanks joins the general group. With
 * nothing to fill it, an ungrouped tab keeps whole rows as before.
 */
function desktopRows(rest, sectionId, cols, onPage, spares) {
  const shown = new Set(onPage.map(s => s.link));
  const restLabel = TAB_REST[sectionId] || "Eile";
  const isRest = g => g.mixed || g.label === restLabel;

  // One try at a layout: groups packed into rows, gaps filled from a fresh
  // copy of the older stories. Returns the rows and the small named groups
  // still sitting next to blank cells.
  const attempt = groups => {
    const pool = spares.filter(s => sectionOf(s) === sectionId && !shown.has(s.link));
    const named = new Set(groups.filter(g => g.label && !isRest(g)).map(g => g.label));
    const take = (fits, n) => {
      const got = [];
      for (let i = 0; i < pool.length && got.length < n; i++) {
        if (fits(pool[i])) { got.push(pool[i]); pool.splice(i--, 1); }
      }
      return got;
    };
    const more = (g, n) => (g.label === null || isRest(g))
      ? take(s => !named.has(displayCat(s)), n)
      : take(s => displayCat(s) === g.label, n);
    const rows = packGroups(groups, cols, more);
    const stuck = [];
    for (const r of rows) {
      const used = r.blocks.reduce((n, b) => n + b.span, 0);
      const wide = r.blocks.length === 1 && r.blocks[0].span === cols;
      const blank = wide ? (cols - (r.blocks[0].group.items.length % cols)) % cols : cols - used;
      if (blank) stuck.push(...r.blocks.filter(b => b.group.label && !isRest(b.group)).map(b => b.group.label));
    }
    return { rows, stuck };
  };

  let groups = groupByCategory(rest, sectionId);
  for (let tries = 0; tries < 8; tries++) {
    const { rows, stuck } = attempt(groups);
    if (!stuck.length) return finish(rows, groups);
    // The smallest group beside a gap joins the general group, where each
    // story keeps its own label, and the rows are laid out again.
    const small = groups.filter(g => stuck.includes(g.label)).sort((x, y) => x.items.length - y.items.length)[0];
    let general = groups.find(isRest);
    if (!general) { general = { label: restLabel, items: [], mixed: true }; groups = [...groups, general]; }
    groups = groups.filter(g => g !== small).map(g => g === general ? { ...g, items: [...g.items, ...small.items], mixed: true } : g);
    // Nothing left to head: one list, as a tab with nothing to group.
    if (groups.length === 1) groups = [{ label: null, items: groups[0].items }];
  }
  return finish(attempt(groups).rows, groups);

  // Still a short last row on an ungrouped tab: whole rows, as before.
  function finish(rows, gs) {
    if (gs.length === 1 && gs[0].label === null) {
      const g = rows.flatMap(r => r.blocks)[0]?.group;
      if (g) g.items = wholeRows(g.items, cols);
    }
    return rows;
  }
}

// Where the news and the place names come from, at the foot of every page.
// Logainm's licence (CC BY 4.0) asks for the second line. The Support and
// Privacy pages in public/ carry the same two lines.
function Credits() {
  return (
    <>
      <div>News from RTÉ · Updated daily</div>
      <div>
        Irish-language placename data by{" "}
        <a href="https://www.logainm.ie/en/" target="_blank" rel="noopener noreferrer" style={{ color: C.navy, textDecoration: "none", borderBottom: `1px solid ${C.border}` }}>Logainm</a>
        {" "}© Government of Ireland and licensed under{" "}
        <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer" style={{ color: C.navy, textDecoration: "none", borderBottom: `1px solid ${C.border}` }}>CC BY 4.0</a>.
      </div>
    </>
  );
}

// For someone new: what the site is, and what to do. It goes once they have
// picked a level with the slider, so regular readers don't see it.
function Intro() {
  return (
    <p className="ds-intro" style={{ margin: 0, padding: "18px 0 0", fontFamily: "system-ui, sans-serif", fontSize: "0.82rem", lineHeight: 1.55, color: C.muted, textWrap: "balance" }}>
      <strong style={{ color: C.navy }}>Learn Irish through today's news.</strong> Open a story and tap any <span style={{ color: C.amber, fontWeight: 600, whiteSpace: "nowrap" }}>gold word</span> to see the translation.
    </p>
  );
}

function FeedView({ stories, loading, onStoryClick, sectionLabel, sectionId = null, highlights = false, intro = false, avoidLeadId = null, spares = [] }) {
  const isDesktop = useIsDesktop();
  const cols = useGridCols(highlights);
  // Lead with the first story that is not already leading Inniu. If this
  // section only has that one story, it leads anyway rather than showing none.
  const leadIndex = avoidLeadId && stories.length > 1
    ? Math.max(0, stories.findIndex(s => s.id !== avoidLeadId))
    : 0;
  const lead = stories[leadIndex];
  const rest = stories.filter((_, i) => i !== leadIndex);

  return (
    <div className={highlights ? "ds-highlights" : undefined}>
      {loading && <Spinner />}

      {!loading && stories.length === 0 && (
        <div style={{ padding: "56px 10px", textAlign: "center", fontFamily: "system-ui, sans-serif" }}>
          <div style={{ fontSize: "1.6rem", marginBottom: 10 }}>📭</div>
          <div style={{ fontFamily: "Georgia, serif", fontSize: "1rem", color: C.navy, fontWeight: 700, marginBottom: 6 }}>
            Faic anseo inniu
          </div>
          <div style={{ fontSize: "0.82rem", color: C.muted, lineHeight: 1.6 }}>
            No {sectionLabel} stories in today's pull. Try another section.
          </div>
        </div>
      )}

      {!loading && lead && (
        <>
          {intro && <Intro />}
          <div className="ds-lead-title-wrap">
            <StoryRow story={lead} index={0} onClick={onStoryClick} fullSummary lead />
          </div>

          {highlights && <FocalCard />}

          {!highlights && isDesktop ? (
            desktopRows(rest, sectionId, cols, stories, spares).map((row, ri) => (
              <div key={`row-${ri}`} className={ri === 0 ? "ds-pack-row ds-pack-first" : "ds-pack-row"} style={{ display: "grid", gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, columnGap: 28 }}>
                {row.blocks.map((b, bi) => (
                  <section key={b.group.label || `group-${ri}-${bi}`} style={{ gridColumn: `span ${b.span}` }}
                    className={b.group.mixed || b.group.label === null ? "ds-group ds-group-mixed" : "ds-group"}>
                    {b.group.label && <h2 className="ds-group-head">{b.group.label}<Gloss of={b.group.label} style={{ fontSize: "0.85em" }} /></h2>}
                    <div style={{ display: "grid", gridTemplateColumns: `repeat(${b.span}, minmax(0, 1fr))`, columnGap: 28 }}>
                      {b.group.items.map((s, i) => (
                        <StoryRow key={s.id} story={s} index={i + 1} onClick={onStoryClick} />
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            ))
          ) : (
            <div className="ds-grid">
              {/* Whole rows only where there is a grid: a phone's single
                  column has no rows to fill, so it shows every story. */}
              {(isDesktop ? wholeRows(rest, cols) : rest).map((s, i) => (
                <StoryRow key={s.id} story={s} index={i + 1} onClick={onStoryClick} />
              ))}
            </div>
          )}
        </>
      )}

      <div style={{ paddingTop: 32, textAlign: "center", fontFamily: "system-ui, sans-serif", fontSize: "0.7rem", color: C.faint, lineHeight: 1.9 }}>
        <div style={{ marginBottom: 10, fontSize: "0.78rem" }}>
          Daily Scéal for iPhone ·{" "}
          <a href="https://apps.apple.com/app/id6813254896" target="_blank" rel="noopener noreferrer" style={{ color: C.navy, fontWeight: 600, textDecoration: "none", borderBottom: `1px solid ${C.border}` }}>App Store →</a>
        </div>
        <Credits />
        <div>Created by <a href="https://github.com/joelucadooley/daily-sceal" target="_blank" rel="noopener noreferrer" style={{ color: C.navy, textDecoration: "none", borderBottom: `1px solid ${C.border}` }}>Joe Luca Dooley</a></div>
        <div style={{ height: "1rem" }} />
      </div>
    </div>
  );
}

function wrapCanvasText(ctx, text, maxWidth) {
  const words = text.split(" ");
  const lines = [];
  let line = "";
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && line) { lines.push(line); line = word; }
    else line = test;
  }
  if (line) lines.push(line);
  return lines;
}

// Find the largest font size (within a range) where the headline fits in maxLines
function fitHeadline(ctx, text, maxWidth, maxLines, maxSize, minSize, weight = "bold") {
  for (let size = maxSize; size >= minSize; size -= 2) {
    ctx.font = `${weight} ${size}px Georgia, serif`;
    const lines = wrapCanvasText(ctx, text, maxWidth);
    if (lines.length <= maxLines) {
      return { size, lines, lineHeight: Math.round(size * 1.18) };
    }
  }
  // Doesn't fit even at min size — use min and clamp the lines
  ctx.font = `${weight} ${minSize}px Georgia, serif`;
  return { size: minSize, lines: wrapCanvasText(ctx, text, maxWidth).slice(0, maxLines), lineHeight: Math.round(minSize * 1.18) };
}

// Cover slide — opening card with date and the lead headline (keeps the grid varied)
// Cover slide. headlineParts is an array of {text, irish:bool} segments so we can
// render a few Irish words in amber within an otherwise English headline.
function makeCoverCanvas(leadStory, headlineParts) {
  const W = 1080, H = 1350;
  const canvas = document.createElement("canvas");
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#0d2137";
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "#e8951e";
  ctx.fillRect(0, 0, W, 10);

  // Logo centred near top
  ctx.font = "bold 72px Georgia, serif";
  ctx.fillStyle = "#ffffff";
  const d1 = ctx.measureText("Daily ").width;
  const d2 = ctx.measureText("Scéal").width;
  const startX = (W - (d1 + d2)) / 2;
  ctx.fillText("Daily ", startX, 200);
  ctx.fillStyle = "#e8951e";
  ctx.fillText("Scéal", startX + d1, 200);

  // Date
  const dateStr = new Date().toLocaleDateString("en-IE", { weekday: "long", day: "numeric", month: "long" });
  ctx.textAlign = "center";
  ctx.font = "32px Arial, sans-serif";
  ctx.fillStyle = "rgba(255,255,255,0.4)";
  ctx.fillText(dateStr, W / 2, 250);

  // Tagline
  ctx.font = "italic 42px Georgia, serif";
  ctx.fillStyle = "#e8951e";
  ctx.fillText("Cad é an scéal?", W / 2, 372);
  ctx.font = "26px Arial, sans-serif";
  ctx.fillStyle = "rgba(255,255,255,0.35)";
  ctx.fillText("Today's news, as Gaeilge", W / 2, 414);
  ctx.textAlign = "left";

  // Divider
  ctx.fillStyle = "rgba(255,255,255,0.08)";
  ctx.fillRect(80, 480, W - 160, 1);

  // Headline. Build a flat word list with colour from headlineParts (or plain title).
  const parts = (headlineParts && headlineParts.length)
    ? headlineParts
    : [{ text: leadStory.title, irish: false }];
  // Same unit grouping as the story card, so a headline ending on a marker
  // keeps its closing quote or question mark on the same line as the word.
  const units = buildWrapUnits(parts, p => p.text, p => p.irish);

  // Find a font size where the headline fits in up to 6 lines
  const maxW = W - 160;
  let size = 66, lineHeight = 78, lines = [];
  for (size = 66; size >= 40; size -= 2) {
    ctx.font = `bold ${size}px Georgia, serif`;
    lineHeight = Math.round(size * 1.18);
    const spaceW = ctx.measureText(" ").width;
    lines = [];
    let cur = [];
    let curW = 0;
    for (const u of units) {
      const uW = measureUnit(ctx, u);
      if (curW + uW > maxW && cur.length) { lines.push(cur); cur = []; curW = 0; }
      cur.push(u); curW += uW + spaceW;
    }
    if (cur.length) lines.push(cur);
    if (lines.length <= 6) break;
  }

  // Draw the headline lines, colouring Irish words amber
  ctx.font = `bold ${size}px Georgia, serif`;
  const headSpaceW = ctx.measureText(" ").width;
  const startY = 620;
  lines.forEach((line, li) => {
    let x = 80;
    const y = startY + li * lineHeight;
    line.forEach(u => {
      u.segs.forEach(s => {
        ctx.fillStyle = s.isIrish ? "#e8951e" : "#ffffff";
        ctx.fillText(s.text, x, y);
        x += ctx.measureText(s.text).width;
      });
      x += headSpaceW;
    });
  });

  // Swipe hint
  ctx.textAlign = "center";
  ctx.font = "bold 30px Arial, sans-serif";
  ctx.fillStyle = "#e8951e";
  ctx.fillText("Swipe to translate  →", W / 2, H - 110);
  ctx.textAlign = "left";

  return canvas;
}

// Parse a headline written with [[irish|english]] markers into coloured parts.
// Plain text (no markers) just becomes one English part.
function parseHeadlineParts(text) {
  const parts = [];
  let last = 0;
  const re = /\[\[([^|\]]+)\|([^\]]+)\]\]/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) parts.push({ text: text.slice(last, m.index), irish: false });
    parts.push({ text: m[1], irish: true });
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last), irish: false });
  return parts;
}


// Closing slide — single call to action
function makeClosingCanvas() {
  const W = 1080, H = 1350;
  const canvas = document.createElement("canvas");
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#0d2137";
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "#e8951e";
  ctx.fillRect(0, 0, W, 10);

  ctx.textAlign = "center";

  // Logo
  ctx.font = "bold 72px Georgia, serif";
  const d1 = ctx.measureText("Daily ").width;
  const d2 = ctx.measureText("Scéal").width;
  const startX = (W - (d1 + d2)) / 2;
  ctx.textAlign = "left";
  ctx.fillStyle = "#ffffff";
  ctx.fillText("Daily ", startX, 480);
  ctx.fillStyle = "#e8951e";
  ctx.fillText("Scéal", startX + d1, 480);
  ctx.textAlign = "center";

  // Main CTA
  ctx.font = "44px Georgia, serif";
  ctx.fillStyle = "#ffffff";
  ctx.fillText("Read the full stories at", W / 2, 620);
  ctx.fillText("your own level of Irish.", W / 2, 680);

  // URL
  ctx.font = "bold 46px Arial, sans-serif";
  ctx.fillStyle = "#e8951e";
  ctx.fillText("dailysceal.com", W / 2, 800);

  // Follow line
  ctx.font = "30px Arial, sans-serif";
  ctx.fillStyle = "rgba(255,255,255,0.4)";
  ctx.fillText("Follow @dailysceal for a little Irish each day", W / 2, 900);

  ctx.textAlign = "left";
  return canvas;
}

// Weekly recap — cover slide (cream background to distinguish from daily news)
function makeWeeklyCoverCanvas() {
  const W = 1080, H = 1350;
  const canvas = document.createElement("canvas");
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#f4f1ec";
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "#e8951e";
  ctx.fillRect(0, 0, W, 10);

  ctx.font = "bold 72px Georgia, serif";
  ctx.fillStyle = "#0d2137";
  const d1 = ctx.measureText("Daily ").width;
  const d2 = ctx.measureText("Scéal").width;
  const startX = (W - (d1 + d2)) / 2;
  ctx.fillText("Daily ", startX, 200);
  ctx.fillStyle = "#e8951e";
  ctx.fillText("Scéal", startX + d1, 200);

  ctx.textAlign = "center";
  ctx.font = "italic 56px Georgia, serif";
  ctx.fillStyle = "#e8951e";
  ctx.fillText("Focail na Seachtaine", W / 2, 620);
  ctx.font = "34px Arial, sans-serif";
  ctx.fillStyle = "rgba(13,33,55,0.55)";
  ctx.fillText("Words from this week's news", W / 2, 685);

  ctx.font = "bold 30px Arial, sans-serif";
  ctx.fillStyle = "#0d2137";
  ctx.fillText("Can you guess them?  →", W / 2, H - 120);
  ctx.textAlign = "left";
  return canvas;
}

// Weekly recap — a "guess" slide (Irish word alone) or "reveal" slide (with English)
function makeWordSlideCanvas(word, index, reveal) {
  const W = 1080, H = 1350;
  const canvas = document.createElement("canvas");
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#f4f1ec";
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "#e8951e";
  ctx.fillRect(0, 0, W, 10);

  // Small logo top-left
  ctx.font = "bold 38px Georgia, serif";
  ctx.fillStyle = "#0d2137";
  const d1 = ctx.measureText("Daily ").width;
  ctx.fillText("Daily ", 80, 90);
  ctx.fillStyle = "#e8951e";
  ctx.fillText("Scéal", 80 + d1, 90);

  ctx.textAlign = "center";

  // The Irish word/phrase sits centred. Multi-word phrases wrap to lines at a
  // readable size; a single long word shrinks to fit instead.
  const IRISH_Y = 560;
  const maxW = W - 140;

  // Fit text: step down font sizes; at each size wrap into lines and use the
  // first size where every wrapped line fits within maxW.
  function fitLines(text, startSize, minSize, weight) {
    for (let size = startSize; size >= minSize; size -= 4) {
      ctx.font = `${weight} ${size}px Georgia, serif`;
      const words = text.split(/\s+/);
      const lines = [];
      let line = "";
      for (const w of words) {
        const test = line ? `${line} ${w}` : w;
        if (ctx.measureText(test).width > maxW && line) { lines.push(line); line = w; }
        else line = test;
      }
      if (line) lines.push(line);
      if (lines.every(l => ctx.measureText(l).width <= maxW)) return { size, lines };
    }
    ctx.font = `${weight} ${minSize}px Georgia, serif`;
    return { size: minSize, lines: text.split(/\s+/) };
  }

  const fit = fitLines(word.irish, 92, 36, "bold");
  ctx.font = `bold ${fit.size}px Georgia, serif`;
  ctx.fillStyle = "#e8951e";
  const irishLH = Math.round(fit.size * 1.15);
  const irishStartY = IRISH_Y - ((fit.lines.length - 1) * irishLH) / 2;
  fit.lines.forEach((l, i) => ctx.fillText(l, W / 2, irishStartY + i * irishLH));
  const irishBottom = irishStartY + (fit.lines.length - 1) * irishLH;

  if (reveal) {
    ctx.fillStyle = "rgba(13,33,55,0.12)";
    ctx.fillRect(W / 2 - 120, irishBottom + 60, 240, 2);
    const ef = fitLines(word.english, 58, 28, "");
    ctx.font = `${ef.size}px Georgia, serif`;
    ctx.fillStyle = "#0d2137";
    const engLH = Math.round(ef.size * 1.15);
    ef.lines.forEach((l, i) => ctx.fillText(l, W / 2, irishBottom + 180 + i * engLH));
  } else {
    ctx.font = "32px Arial, sans-serif";
    ctx.fillStyle = "rgba(13,33,55,0.45)";
    ctx.fillText("What does it mean?", W / 2, irishBottom + 140);
    ctx.font = "bold 30px Arial, sans-serif";
    ctx.fillStyle = "#0d2137";
    ctx.fillText("Swipe to reveal  →", W / 2, H - 120);
  }

  ctx.textAlign = "left";
  return canvas;
}

// Weekly recap — closing slide (cream background)
function makeWeeklyClosingCanvas() {
  const W = 1080, H = 1350;
  const canvas = document.createElement("canvas");
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#f4f1ec";
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "#e8951e";
  ctx.fillRect(0, 0, W, 10);

  ctx.textAlign = "center";
  ctx.font = "bold 64px Georgia, serif";
  ctx.fillStyle = "#0d2137";
  const d1 = ctx.measureText("Daily ").width;
  const d2 = ctx.measureText("Scéal").width;
  const startX = (W - (d1 + d2)) / 2;
  ctx.textAlign = "left";
  ctx.fillText("Daily ", startX, 520);
  ctx.fillStyle = "#e8951e";
  ctx.fillText("Scéal", startX + d1, 520);
  ctx.textAlign = "center";

  ctx.font = "44px Georgia, serif";
  ctx.fillStyle = "#0d2137";
  ctx.fillText("A new story every day,", W / 2, 660);
  ctx.fillText("as Gaeilge.", W / 2, 720);

  ctx.font = "30px Arial, sans-serif";
  ctx.fillStyle = "rgba(13,33,55,0.5)";
  ctx.fillText("Follow @dailysceal · dailysceal.com", W / 2, 840);
  ctx.textAlign = "left";
  return canvas;
}


// Standalone share-card generator, used by both the article page and the export page
function makeShareCanvas(story, parts, levelLabel) {
  const W = 1080, H = 1350;
  const canvas = document.createElement("canvas");
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#0d2137";
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "#e8951e";
  ctx.fillRect(0, 0, W, 10);

  ctx.font = "bold 56px Georgia, serif";
  ctx.fillStyle = "#ffffff";
  ctx.fillText("Daily ", 80, 118);
  const dw = ctx.measureText("Daily ").width;
  ctx.fillStyle = "#e8951e";
  ctx.fillText("Scéal", 80 + dw, 118);

  const dateStr = new Date().toLocaleDateString("en-IE", { weekday: "long", day: "numeric", month: "long" });
  ctx.font = "30px Arial, sans-serif";
  ctx.fillStyle = "rgba(255,255,255,0.35)";
  ctx.fillText(dateStr, 80, 162);

  ctx.textAlign = "right";
  ctx.font = "italic 28px Georgia, serif";
  ctx.fillStyle = "rgba(255,255,255,0.4)";
  ctx.fillText("Cad é an scéal?", W - 80, 110);
  ctx.textAlign = "left";

  ctx.fillStyle = "rgba(255,255,255,0.08)";
  ctx.fillRect(80, 188, W - 160, 1);

  ctx.font = "bold 26px Arial, sans-serif";
  ctx.fillStyle = "#e8951e";
  ctx.fillText((story.categoryIr || "Nuacht").toUpperCase(), 80, 244);

  ctx.font = "bold 60px Georgia, serif";
  ctx.fillStyle = "#ffffff";
  const fitted = fitHeadline(ctx, story.title, W - 160, 4, 60, 38);
  ctx.font = `bold ${fitted.size}px Georgia, serif`;
  fitted.lines.forEach((l, i) => ctx.fillText(l, 80, 316 + i * fitted.lineHeight));
  const headBottom = 316 + fitted.lines.length * fitted.lineHeight;

  ctx.fillStyle = "rgba(255,255,255,0.08)";
  ctx.fillRect(80, headBottom + 14, W - 160, 1);

  const textY = headBottom + 60;
  const lineH = 56;
  const maxLines = Math.floor((H - textY - 150) / lineH);
  ctx.font = "36px Georgia, serif";

  // Wrap units, not bare tokens: a marker and any punctuation stuck to it
  // travel together, so "...den tír." can never leave the stop stranded.
  const units = buildWrapUnits(parts, p => (p.t === "ir" ? p.irish : p.v), p => p.t === "ir");
  const spaceW = ctx.measureText(" ").width;
  units.forEach(u => { u.width = measureUnit(ctx, u); });

  let fitCount = 0, simX = 80, simLines = 0;
  for (let i = 0; i < units.length; i++) {
    const w = units[i].width;
    if (simX > 80 && simX + w > W - 80) { simX = 80; simLines++; if (simLines >= maxLines) break; }
    simX += w + spaceW;
    fitCount = i + 1;
  }

  // Back up to the last unit that closes a sentence, allowing for a quote or
  // bracket sitting after the stop.
  let endIndex = fitCount;
  for (let i = fitCount - 1; i >= 0; i--) {
    const segs = units[i].segs;
    const tail = segs[segs.length - 1].text;
    if (/[.!?]["'\u2019\u201d)\]]*$/.test(tail)) { endIndex = i + 1; break; }
  }

  // Record which Irish parts actually appear on the card, so callers can
  // limit word lists and captions to visible words only
  const visible = new Set();
  for (let i = 0; i < endIndex; i++) {
    units[i].segs.forEach(s => { if (s.isIrish) visible.add(s.pi); });
  }
  canvas._visibleIrishParts = visible;

  let x = 80, y = textY;
  for (let i = 0; i < endIndex; i++) {
    const u = units[i];
    if (x > 80 && x + u.width > W - 80) { x = 80; y += lineH; }
    u.segs.forEach(s => {
      ctx.fillStyle = s.isIrish ? "#e8951e" : "rgba(255,255,255,0.82)";
      ctx.fillText(s.text, x, y);
      x += ctx.measureText(s.text).width;
    });
    x += spaceW;
  }

  ctx.font = "bold 26px Arial, sans-serif";
  ctx.fillStyle = "rgba(255,255,255,0.45)";
  ctx.fillText(levelLabel, 80, H - 72);
  ctx.textAlign = "right";
  ctx.font = "26px Arial, sans-serif";
  ctx.fillStyle = "rgba(255,255,255,0.3)";
  ctx.fillText("dailysceal.com", W - 80, H - 72);
  ctx.textAlign = "left";

  return canvas;
}

function ReadingView({ story, onBack, backLabel = "Nuacht", startLevel, onLevel }) {
  // A level in the address wins for this story; otherwise the reader's own.
  const [pct, setPctState] = useState(() => startLevel ?? rememberedLevel() ?? 10);
  // The reader's choice is kept for the next story (open levels only).
  const setPct = p => { setPctState(p); rememberLevel(p); };
  useEffect(() => { if (onLevel) onLevel(pct); }, [pct]);
  const [activeWord, setActiveWord] = useState(null);

  // An open word closes when you click or tap anywhere else, or press Escape.
  // The word itself stops its own click, so opening one doesn't close it again.
  useEffect(() => {
    if (activeWord === null) return;
    const close = () => setActiveWord(null);
    const onKey = e => { if (e.key === "Escape") close(); };
    document.addEventListener("click", close);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("click", close);
      document.removeEventListener("keydown", onKey);
    };
  }, [activeWord]);
  const [shareLoading, setShareLoading] = useState(false);
  const level = getLevel(pct);
  const locked = pct >= 75;
  const parts = parseText((story.levels || {})[pct] || story.summary || "");
  const irishCount = parts.filter(p => p.t === "ir").length;

  async function generateShareImage() {
    const levelName = pct === 100 ? "As Gaeilge" : (level?.label || "Beginner");
    return makeShareCanvas(story, parts, levelName);
  }

  async function handleShare() {
    setShareLoading(true);
    try {
      const canvas = await generateShareImage();
      const blob = await new Promise(res => canvas.toBlob(res, "image/png"));
      const file = new File([blob], "daily-sceal.png", { type: "image/png" });

      if (navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: story.title });
      } else {
        // Desktop: download the image
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url; a.download = "daily-sceal.png"; a.click();
        URL.revokeObjectURL(url);
      }
    } catch {
      // Fallback to URL share
      try {
        if (navigator.share) await navigator.share({ title: story.title, url: story.link || "https://dailysceal.com" });
        else await navigator.clipboard?.writeText(story.link || "https://dailysceal.com");
      } catch {}
    } finally {
      setShareLoading(false);
    }
  }

  // Unique Irish words in the order they appear, for the desktop side panel.
  const panelWords = [];
  const panelSeen = new Set();
  parts.forEach(p => {
    if (p.t !== "ir") return;
    const k = p.irish.toLowerCase();
    if (panelSeen.has(k)) return;
    panelSeen.add(k);
    panelWords.push({ irish: p.irish, english: p.english });
  });

  return (
    <div className="ds-read" style={{ animation: "fadeIn 0.2s ease" }}>
     <div className="ds-read-head">
      {/* Nav */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", paddingBottom: 20, borderBottom: `1px solid ${C.border}`, marginBottom: 20 }}>
        <button onClick={onBack} style={{ background: "none", border: "none", color: C.muted, fontFamily: "system-ui, sans-serif", fontSize: "0.8rem", cursor: "pointer", padding: 0, display: "flex", alignItems: "center", gap: 5 }}>
          ← <span style={{ color: C.amber }}>{backLabel}</span>
        </button>
      </div>

      {/* Headline */}
      <div style={{ marginBottom: 24 }}>
        <div className="ds-label" style={{ fontSize: "0.65rem", fontFamily: "system-ui, sans-serif", fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.1em", color: C.amber, marginBottom: 10 }}>{story.categoryIr}<Gloss of={story.categoryIr} /></div>
        <h1 style={{ margin: "0 0 8px", color: C.navy, fontSize: "clamp(1.3rem,4vw,1.75rem)", lineHeight: 1.2, fontFamily: "Georgia, serif", fontWeight: 700 }}>{headlineParts(story).map((p, i) => p.t === "en" ? <span key={i}>{p.v}</span> :
          <WordChip key={i} part={p} active={activeWord === `h${i}`} onToggle={() => setActiveWord(a => a === `h${i}` ? null : `h${i}`)} />)}</h1>
        <div className="ds-ago" style={{ fontSize: "0.72rem", color: C.faint, fontFamily: "system-ui, sans-serif" }}>{storyTimeAgo(story)}</div>
      </div>
     </div>

     <div className="ds-article">
      {/* Level selector */}
      <div style={{ background: C.card, borderRadius: 10, border: `1px solid ${C.border}`, padding: "16px 18px", marginBottom: 20 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
          <span style={{ fontFamily: "system-ui, sans-serif", fontSize: "0.8rem", fontWeight: 700, color: locked ? C.faint : level.color }}>{pct === 100 ? "As Gaeilge" : pct === 75 ? "Advanced" : level.label}</span>
          <span style={{ fontFamily: "system-ui, sans-serif", fontSize: "0.72rem", color: C.faint }}>{locked ? "A funding goal" : level.tip}</span>
        </div>
        <div style={{ position: "relative", marginBottom: 10, display: "flex", alignItems: "center" }}>
          <input type="range" min={0} max={4} step={1}
            aria-label="Irish level"
            aria-valuetext={pct === 100 ? "As Gaeilge" : pct === 75 ? "Advanced" : level.label}
            value={pct === 100 ? 4 : pct === 75 ? 3 : SNAP_LEVELS.indexOf(pct)}
            onChange={e => {
              const val = +e.target.value;
              if (val === 4) setPct(100);
              else if (val === 3) setPct(75);
              else setPct(SNAP_LEVELS[val]);
              setActiveWord(null);
            }}
            style={{ width: "100%", cursor: "pointer" }}
            className="sceal-range" />
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", fontFamily: "system-ui, sans-serif", fontSize: "0.63rem", color: C.faint, marginBottom: 12 }}>
          <span>More English</span><span>More Irish</span>
        </div>
        {/* Wraps on very narrow screens, so the locked levels drop to a second
            row inside the card rather than running past its edge. */}
        <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
          <div style={{ display: "flex", gap: 4, flex: "3 1 auto" }}>
          {LEVELS_CONFIG.map(l => (
            <button key={l.pct}
              onClick={() => { setPct(l.pct); setActiveWord(null); }}
              style={{
                flex: "1 1 auto",
                background: pct === l.pct ? l.bg : "transparent",
                color: pct === l.pct ? l.color : C.faint,
                border: `1px solid ${pct === l.pct ? l.color : C.border}`,
                borderRadius: 6, padding: "6px 4px", cursor: "pointer", whiteSpace: "nowrap",
                fontFamily: "system-ui, sans-serif", fontSize: "0.62rem", fontWeight: 600,
                transition: "all 0.12s",
              }}>
              {l.label}
            </button>
          ))}
          </div>
          <div style={{ display: "flex", gap: 4, flex: "2 1 auto" }}>
          {LOCKED_LEVELS.map(l => (
            <button key={l.pct}
              onClick={() => { setPct(l.pct); setActiveWord(null); }}
              style={{
                flex: "1 1 auto",
                background: pct === l.pct ? "#f3f4f6" : "transparent",
                color: pct === l.pct ? "#6b7280" : "#d1d5db",
                border: `1px dashed ${pct === l.pct ? "#9ca3af" : "#e5e7eb"}`,
                borderRadius: 6, padding: "6px 4px", cursor: "pointer", whiteSpace: "nowrap",
                fontFamily: "system-ui, sans-serif", fontSize: "0.62rem", fontWeight: 600,
                transition: "all 0.12s",
              }}>
              🔒 {l.label}
            </button>
          ))}
          </div>
        </div>
      </div>

      {/* Article */}
      {locked ? (
        <>
          <div style={{ background: C.card, borderRadius: 10, border: `1px solid ${C.border}`, overflow: "hidden" }}>
            <div style={{ padding: "16px 20px 0", filter: "blur(4px)", userSelect: "none", pointerEvents: "none", opacity: 0.5, maxHeight: "4.5rem", overflow: "hidden" }}>
              <div style={{ fontSize: "clamp(1rem,2.3vw,1.06rem)", lineHeight: 2, color: C.text, fontFamily: "Georgia, serif" }}>
                {parseText((story.levels || {})[50] || story.summary || "").map((p, i) =>
                  p.t === "en" ? <span key={i}>{p.v}</span> :
                    <span key={i} style={{ color: C.amber, fontWeight: 600 }}>{p.irish}</span>
                )}
              </div>
            </div>
            <div style={{ padding: "24px 24px 28px", borderTop: `1px solid ${C.border}`, borderBottom: `1px solid ${C.border}`, textAlign: "center" }}>
              <div style={{ fontSize: "1.5rem", marginBottom: 12 }}>🔒</div>
              <h3 style={{ margin: "0 0 10px", fontFamily: "Georgia, serif", fontSize: "1.05rem", color: C.navy, fontWeight: 700 }}>{pct === 100 ? "As Gaeilge" : "Advanced"}</h3>
              <p style={{ margin: "0 0 16px", fontFamily: "Georgia, serif", fontSize: "0.88rem", color: C.muted, lineHeight: 1.7 }}>
                Accurate Irish at this level requires specialist linguistic resources that are currently beyond the scope of this project. It is a goal I am actively seeking support to reach.
              </p>
              <a href="https://ko-fi.com/joelucadooley" target="_blank" rel="noopener noreferrer"
                style={{ display: "inline-block", background: C.amber, color: "#fff", borderRadius: 8, padding: "10px 20px", fontFamily: "system-ui, sans-serif", fontSize: "0.82rem", fontWeight: 600, textDecoration: "none" }}>
                Support the project
              </a>
            </div>
            <div style={{ padding: "16px 20px", filter: "blur(4px)", userSelect: "none", pointerEvents: "none", opacity: 0.5, maxHeight: "6rem", overflow: "hidden" }}>
              <div style={{ fontSize: "clamp(1rem,2.3vw,1.06rem)", lineHeight: 2, color: C.text, fontFamily: "Georgia, serif" }}>
                {parseText((story.levels || {})[50] || story.summary || "").map((p, i) =>
                  p.t === "en" ? <span key={i}>{p.v}</span> :
                    <span key={i} style={{ color: C.amber, fontWeight: 600 }}>{p.irish}</span>
                )}
              </div>
            </div>
          </div>
          <div style={{ height: "1.5rem" }} />
        </>
      ) : (
        <>
          <div className="ds-body-card" style={{ background: C.card, borderRadius: 10, border: `1px solid ${C.border}`, padding: "22px 20px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 18, paddingBottom: 14, borderBottom: `1px solid ${C.border}` }}>
              <span style={{ fontFamily: "system-ui, sans-serif", fontSize: "0.72rem", color: C.muted }}>
                <span style={{ color: C.amber, fontWeight: 600 }}>{irishCount}</span> Irish {irishCount === 1 ? "word" : "words"} in this story
              </span>
              <span style={{ fontFamily: "system-ui, sans-serif", fontSize: "0.68rem", color: C.amber, fontStyle: "italic" }}>focail Ghaeilge</span>
            </div>
            <div style={{ fontSize: "clamp(1rem,2.3vw,1.06rem)", lineHeight: 2, color: C.text, fontFamily: "Georgia, serif", marginBottom: 18, position: "relative" }}>
              <SteadyStory
                texts={SNAP_LEVELS.map(l => (story.levels || {})[l] || story.summary || "")}
                showing={Math.max(0, SNAP_LEVELS.indexOf(pct))}
                activeWord={activeWord}
                onToggle={i => setActiveWord(a => a === i ? null : i)} />
            </div>
            <div style={{ paddingTop: 14, borderTop: `1px solid ${C.border}`, fontFamily: "system-ui, sans-serif", fontSize: "0.73rem", color: C.faint }}>
              Tap any <span style={{ color: C.amber, fontWeight: 600 }}>gold word</span> to see the translation
            </div>
          </div>
          <button className="ds-share" onClick={handleShare} disabled={shareLoading}
            style={{ width: "100%", marginTop: 14, background: C.navy, color: "#fff", border: "none", borderRadius: 8, padding: "13px", fontFamily: "system-ui, sans-serif", fontSize: "0.88rem", fontWeight: 600, cursor: shareLoading ? "wait" : "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 8, opacity: shareLoading ? 0.6 : 1 }}>
            {goldIrish(shareLoading ? "Ag ullmhú..." : "Roinn · Share ↗")}
          </button>
          {story.link && (
            <a href={story.link} target="_blank" rel="noopener noreferrer"
              style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 6, marginTop: 10, color: C.amber, fontFamily: "system-ui, sans-serif", fontSize: "0.78rem", textDecoration: "none" }}>
              Léigh ar RTÉ →
            </a>
          )}
          <div className="ds-tail" style={{ height: "1.5rem" }} />
        </>
      )}
     </div>

      {/* Desktop only. A running list of the Irish in this story, English
          hidden until you ask, so you can read straight through and check
          without losing your place in the text. */}
      <WordPanel words={panelWords} />
    </div>
  );
}

/**
 * The translations panel. Rebuilt whenever the level changes, since the words
 * in the story change with it. Hidden below 1000px by CSS, so the phone never
 * renders it.
 */
function WordPanel({ words }) {
  const [shown, setShown] = useState({});

  // A new level means a new word list, so forget what was revealed.
  useEffect(() => { setShown({}); }, [words.map(w => w.irish).join("|")]);

  if (!words.length) return null;

  // Reveal all opens every word rather than overriding them, so each one can
  // still be tapped shut on its own afterwards.
  const isOpen = i => !!shown[i];
  const allShown = words.length > 0 && words.every((_, i) => shown[i]);

  return (
    <aside className="ds-panel">
      <div style={{ border: `1px solid ${C.border}`, borderRadius: 8, background: C.card, overflow: "hidden" }}>
        <div style={{ padding: "13px 16px", borderBottom: `1px solid ${C.border}` }}>
          <div style={{ fontFamily: "Georgia, serif", color: C.amber, fontSize: "0.95rem" }}>Focail an scéil</div>
          <div style={{ fontFamily: "system-ui, sans-serif", fontSize: "0.68rem", color: C.faint, marginTop: 3 }}>
            {words.length} {words.length === 1 ? "word" : "words"} · click to reveal
          </div>
        </div>

        <div style={{ maxHeight: "52vh", overflowY: "auto" }}>
          {words.map((w, i) => (
            <div key={w.irish + i} onClick={() => setShown(o => ({ ...o, [i]: !o[i] }))}
              role="button" tabIndex={0} aria-expanded={isOpen(i)}
              onKeyDown={onActivate(() => setShown(o => ({ ...o, [i]: !o[i] })))}
              style={{
                padding: "10px 16px",
                borderBottom: i === words.length - 1 ? "none" : `1px solid ${C.border}`,
                cursor: "pointer",
                background: isOpen(i) ? C.amberLight : "transparent",
                transition: "background 0.12s",
              }}>
              <div>
                <span style={{ color: C.amber, fontWeight: 600, fontSize: "0.88rem", fontFamily: "Georgia, serif" }}>{w.irish}</span>
              </div>
              <div style={{ fontFamily: "system-ui, sans-serif", fontSize: isOpen(i) ? "0.78rem" : "0.72rem", color: isOpen(i) ? C.muted : C.faint, fontStyle: isOpen(i) ? "normal" : "italic", marginTop: 2 }}>
                {isOpen(i) ? w.english : "click to reveal"}
              </div>
            </div>
          ))}
        </div>

        <button onClick={() => setShown(allShown ? {} : Object.fromEntries(words.map((_, i) => [i, true])))}
          style={{ width: "100%", background: "#fdfcfa", border: "none", borderTop: `1px solid ${C.border}`, padding: "11px 16px", fontFamily: "system-ui, sans-serif", fontSize: "0.73rem", color: C.muted, cursor: "pointer", textAlign: "left" }}>
          {allShown ? "Hide all" : "Reveal all"}
        </button>
      </div>
    </aside>
  );
}

/** A solid link button, as used across the site. `internal` stays on the site. */
// Irish words that sit inside English lines around the site, shown in gold.
const IRISH_UI = /(?<!\p{L})(Focail na seachtaine|Focal an lae|Léigh ar RTÉ|Ag ullmhú|Bearnaí|Nuacht|Faoi|Roinn|Inniu|Inné)(?!\p{L})/u;
function goldIrish(text) {
  if (typeof text !== "string") return text;
  return text.split(new RegExp(IRISH_UI.source, "gu")).map((piece, i) =>
    i % 2 ? <span key={i} style={{ color: C.amber, WebkitTextFillColor: C.amber }}>{piece}</span> : piece);
}

function OutButton({ href, children, color = C.navy, internal = false }) {
  return (
    <a href={href} {...(internal ? {} : { target: "_blank", rel: "noopener noreferrer" })}
      style={{ display: "inline-block", background: color, color: "#fff", borderRadius: 8, padding: "10px 18px", fontFamily: "system-ui, sans-serif", fontSize: "0.8rem", fontWeight: 600, textDecoration: "none" }}>
      {children}
    </a>
  );
}

// Faoi is laid out like the news: an amber Irish label, a Georgia heading and
// a grey line under it. The blocks stack on a phone and sit three across on
// desktop, so the page fills the sheet the way the other pages do.
const ABOUT_ITEMS = [
  {
    label: "Nuacht", title: "Real news from RTÉ, at your level",
    text: "Every morning, the day's stories with Irish words woven in at three levels. Tap a gold word to see what it means.",
  },
  {
    label: "Bearnaí", title: "A daily game",
    text: "Yesterday's story with five Irish words taken out. Pick the right one for each gap.",
    links: [{ href: "#bearnai", text: "Play Bearnaí →", internal: true }],
  },
  {
    label: "An aip", title: "Daily Scéal for iPhone",
    text: "Save words, test yourself with Bearnaí and flashcards, and get Focal an lae on your home screen.",
    links: [{ href: "https://apps.apple.com/app/id6813254896", text: "App Store →" }],
  },
  {
    label: "Lean orainn", title: "Follow along",
    text: "A story a day on Instagram, with Focail na seachtaine on Sundays. News about the project on LinkedIn.",
    links: [
      { href: "https://instagram.com/dailysceal", text: "Instagram →" },
      { href: "https://www.linkedin.com/company/dailysceal/", text: "LinkedIn →" },
    ],
  },
  {
    label: "Go raibh míle maith agaibh", title: "Many thanks to Logainm",
    text: "The towns and villages in the stories appear under their official Irish names, from Logainm, the Placenames Database of Ireland.",
    links: [{ href: "https://www.logainm.ie/en/", text: "Logainm →" }],
  },
  {
    label: "Le grá", title: "Made with 💚 for the Irish language",
    text: "Free to use, and built by Joe Luca Dooley.",
    links: [
      { href: "https://github.com/joelucadooley/daily-sceal", text: "GitHub →" },
      { href: "https://ko-fi.com/joelucadooley", text: "Support Joe Luca 🍻", color: C.amber },
    ],
  },
];

function AboutView() {
  return (
    <div style={{ animation: "fadeIn 0.2s ease" }}>
      <div className="ds-about-head" style={{ paddingBottom: 24, borderBottom: `1px solid ${C.border}` }}>
        <h2 style={{ margin: "0 0 10px", fontFamily: "Georgia, serif", fontSize: "1.5rem", color: C.navy, fontWeight: 700, letterSpacing: "-0.01em" }}>About Daily <span style={{ color: C.amber }}>Scéal</span></h2>
        <p style={{ margin: 0, fontFamily: "Georgia, serif", fontSize: "1rem", color: C.muted, lineHeight: 1.7, fontStyle: "italic" }}>
          Irish as it appears in the real world, every morning.
        </p>
      </div>

      <div className="ds-about-grid">
        {ABOUT_ITEMS.map(it => (
          <div key={it.label} className="ds-about-item" style={{ padding: "20px 0", borderBottom: `1px solid ${C.border}` }}>
            <div style={{ fontSize: "0.65rem", fontFamily: "system-ui, sans-serif", fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.1em", color: C.amber, marginBottom: 8 }}>{it.label}</div>
            <h3 style={{ margin: "0 0 8px", fontSize: "clamp(1rem,2.8vw,1.15rem)", lineHeight: 1.3, fontWeight: 700, color: C.text, fontFamily: "Georgia, serif" }}>{goldIrish(it.title)}</h3>
            <p style={{ margin: 0, fontSize: "0.82rem", color: C.muted, lineHeight: 1.6, fontFamily: "system-ui, sans-serif" }}>{goldIrish(it.text)}</p>
            {it.links && (
              <div className="ds-about-links" style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 14 }}>
                {it.links.map(l => <OutButton key={l.href} href={l.href} color={l.color} internal={l.internal}>{goldIrish(l.text)}</OutButton>)}
              </div>
            )}
          </div>
        ))}
      </div>

      <div style={{ paddingTop: 32, textAlign: "center", fontFamily: "system-ui, sans-serif", fontSize: "0.7rem", color: C.faint, lineHeight: 1.9 }}>
        <Credits />
        <div>
          <a href="/support.html" style={{ color: C.navy, textDecoration: "none", borderBottom: `1px solid ${C.border}` }}>Support</a>
          {" · "}
          <a href="/privacy.html" style={{ color: C.navy, textDecoration: "none", borderBottom: `1px solid ${C.border}` }}>Privacy policy</a>
        </div>
        <div style={{ height: "1rem" }} />
      </div>
    </div>
  );
}

function ExportView({ stories }) {
  // --- Daily single-story workflow ---
  const [pct, setPct] = useState(10);
  const [storyIdx, setStoryIdx] = useState(0);
  // Which section tab the picker is filtered to. "all" shows everything.
  const [pickSection, setPickSection] = useState("all");
  const [cardText, setCardText] = useState("");
  const [textCopied, setTextCopied] = useState(false);
  const [bothCopied, setBothCopied] = useState(false);
  const [pasteOk, setPasteOk] = useState(false);
  const [coverHeadline, setCoverHeadline] = useState("");
  const [hook, setHook] = useState("");
  const [cards, setCards] = useState([]);
  const [copiedCard, setCopiedCard] = useState(null);
  const [loaded, setLoaded] = useState(false);
  // --- Weekly recap state ---
  const [enText, setEnText] = useState("");
  const [gaText, setGaText] = useState("");
  const [wordPairs, setWordPairs] = useState([]);
  const [weeklyImages, setWeeklyImages] = useState([]);
  const [translating, setTranslating] = useState(false);
  const [weekSuggestions, setWeekSuggestions] = useState([]);
  const [loadingWeek, setLoadingWeek] = useState(false);
  const [picked, setPicked] = useState({});
  const [verifiedEng, setVerifiedEng] = useState(new Set());
  const [weekSource, setWeekSource] = useState(null);
  const [postedCount, setPostedCount] = useState(0);

  useEffect(() => { setPostedCount(Object.keys(loadPostedLocal()).length); }, []);

  useEffect(() => {
    const base = import.meta.env.BASE_URL;
    (async () => {
      const set = new Set();
      try {
        const vr = await fetch(`${base}data/verified.json`, { cache: "no-cache", signal: timeoutSignal(5000) });
        if (vr.ok) (await vr.json()).forEach(s => set.add(s.toLowerCase()));
      } catch {}
      try {
        const pr = await fetch(`${base}data/places.json`, { cache: "no-cache", signal: timeoutSignal(5000) });
        if (pr.ok) Object.keys(await pr.json()).forEach(s => set.add(s.toLowerCase()));
      } catch {}
      setVerifiedEng(set);
    })();
  }, []);
  const levelLabel = LEVELS_CONFIG.find(l => l.pct === pct)?.label || "Beginner";

  // ---------------------------------------------------------------------
  // Caption building
  //
  // Everything below is seeded from the day of the year, so regenerating on
  // the same day gives the same caption, but tomorrow's is different. The
  // pools are stepped by different offsets so the cover line, the closing CTA
  // and the hashtags don't all rotate in lockstep.
  // ---------------------------------------------------------------------
  const daySeed = () => {
    const now = new Date();
    return Math.floor((now - new Date(now.getFullYear(), 0, 0)) / 86400000);
  };
  const pickFor = (arr, offset) => arr[(daySeed() + offset) % arr.length];

  // Slide 1. Deliberately does NOT restate the headline: it is already on the
  // image, so repeating it wastes the one line people actually read. No link
  // push here either, that lives on slide 3.
  // Slide 1 comments on the story itself. It never names a translation or
  // points at the word list, because that is slide 2's job and saying it
  // twice reads as filler. These are fallbacks: the hook field is editable,
  // and a line written for the actual headline will always beat a template.
  const HOOK_SUGGESTIONS = [
    "The story everyone will be talking about today.",
    "Today's headline, and what sits behind it.",
    "One story worth your two minutes this morning.",
    "What made the news in Ireland today.",
    "Today's scéal, in plain terms.",
    "The bit of today's news worth slowing down for.",
    "Out of Ireland this morning.",
  ];
  const defaultHook = () => pickFor(HOOK_SUGGESTIONS, 0);

  // Build slide 1's line out of the story itself without restating the
  // headline. Two ingredients, both already to hand: the place the story is
  // about (via the same place list the gold labels use, so it comes out in
  // Irish) and the strongest noun from the markers. Whichever are available
  // decide which pool of templates we draw from; the plain lines above are
  // the fallback when a story offers neither.
  function storyHook(story, words) {
    const place = placeIn((story && story.title) || "");

    // Place is the one ingredient we can lift from the story without
    // restating the headline or leaning on the word list. Everything else
    // falls through to the generic pool.
    if (place) {
      return pickFor([
        `${place} in the news today.`,
        `Today's scéal comes out of ${place}.`,
        `Something from ${place} this morning.`,
        `${place} makes the headlines today.`,
      ], 1);
    }
    return defaultHook();
  }

  // Slide 2 tail. Mentions the site but leaves the actual CTA to slide 3.
  // No full stop after the address: it reads as part of the URL and looks
  // messy on the slide.
  const TRANS_TAILS = [
    "Every other word is translated at dailysceal.com",
    "The rest of the translations are waiting at dailysceal.com",
    "More words in the full story at dailysceal.com",
    "The whole piece is translated, word by word, at dailysceal.com",
    "Every Irish word in the article is translated at dailysceal.com",
  ];

  // Slide 3. The only slide carrying the link.
  const CLOSING_CTAS = [
    "That's one of today's stories. The rest are on the site, at whatever level of Irish you like. dailysceal.com 🔗",
    "Every story and every translation is on the site. Slide the balance towards Irish as you go. dailysceal.com 🔗",
    "A new scéal every day, translated word by word. Pick your level. dailysceal.com 🔗",
    "There's more where this came from. Real news, your level of Irish. dailysceal.com 🔗",
    "Today's other stories are all up on the site, translated as you read. dailysceal.com 🔗",
    "Come back tomorrow for another scéal, or read the rest of today's now. dailysceal.com 🔗",
  ];

  // Hashtags: never more than 5. Two always-on, then anything topical for the
  // story's category, then the rotating pool fills the rest.
  const CORE_TAGS = ["#gaeilge", "#dailyscéal"];
  const ROTATING_TAGS = [
    "#irishlanguage", "#ireland", "#nuacht", "#foghlaimgaeilge",
    "#gaeilgegachlá", "#irish", "#éire", "#learnirish",
  ];
  const TOPICAL_TAGS = {
    "Spórt": ["#spórt"], "Peil": ["#peil", "#gaa"], "Iomáint": ["#iomáint", "#gaa"],
    "CLG": ["#gaa"], "Camógaíocht": ["#camógaíocht", "#gaa"], "Sacar": ["#sacar"],
    "Rugbaí": ["#rugbaí"], "Dornálaíocht": ["#dornálaíocht"],
    "Polaitíocht": ["#polaitíocht"], "Gnó": ["#gnó"], "Eacnamaíocht": ["#gnó"],
    "Domhan": ["#domhan"], "An Eoraip": ["#eoraip"], "An Meánoirthear": ["#domhan"],
    "An Úcráin": ["#domhan"], "Meiriceá": ["#domhan"], "An Áise": ["#domhan"], "An Afraic": ["#domhan"],
    "Cultúr": ["#cultúr"], "Ceol": ["#ceol"], "Siamsaíocht": ["#siamsaíocht"],
    "Sláinte": ["#sláinte"], "Aimsir": ["#aimsir"], "Comhshaol": ["#comhshaol"],
    "Baile Átha Cliath": ["#bac"],
  };
  function hashtagsFor(story) {
    const out = [...CORE_TAGS];
    for (const t of (TOPICAL_TAGS[story && story.categoryIr] || [])) {
      if (out.length < 4 && !out.includes(t)) out.push(t);
    }
    for (let i = 0; out.length < 5 && i < ROTATING_TAGS.length; i++) {
      const t = pickFor(ROTATING_TAGS, i * 3);
      if (!out.includes(t)) out.push(t);
    }
    return out.slice(0, 5).join(" ");
  }

  // Prefer nouns for the three words on slide 2. A concrete noun is worth more
  // to a learner than a participle or a function word, and it reads better in
  // a caption. Order is always the order they appear in the story.
  const CAPTION_STOP = new Set([
    "the", "a", "an", "and", "or", "but", "with", "as", "at", "by", "for",
    "from", "in", "into", "of", "on", "to", "over", "under", "between",
    "already", "also", "always", "never", "today", "later", "now", "then",
    "more", "most", "much", "many", "very", "just", "still", "here", "there",
    "this", "that", "these", "those", "which", "while", "when", "where",
    "is", "are", "was", "were", "be", "been", "has", "had", "have", "will",
    // single-word prepositions and connectives: grammar, not vocabulary
    "within", "without", "through", "throughout", "during", "across",
    "among", "against", "before", "after", "since", "until", "upon",
    "toward", "towards", "above", "below", "beyond", "despite", "per",
    "ahead", "instead", "rather", "together", "anymore", "eventually",
    // Bare verb forms. -ing and -ed are caught by pattern below, but these
    // are not, and a verb makes a poorer caption word than a noun. Purely a
    // heuristic list: extend it when a verb slips through.
    "say", "says", "said", "take", "takes", "took", "make", "makes", "made",
    "give", "gives", "gave", "get", "gets", "got", "go", "goes", "went",
    "come", "comes", "came", "run", "runs", "ran", "win", "wins", "won",
    "put", "puts", "keep", "keeps", "kept", "know", "knows", "knew",
    "seal", "close", "miss", "hurt", "grow", "grows", "set", "sets",
    "publish", "increase", "announce", "announces", "remain", "remains",
    "become", "becomes", "operate", "operates", "mandate", "mandates",
    "fly", "flies", "flew", "hold", "holds", "held", "buy", "buys", "bought",
  ]);
  // English phrases ending in a preposition are grammatical scaffolding
  // ("due to", "ahead of", "look forward to"), never the word a learner wants.
  const TRAILING_PREP = /\b(to|of|for|with|on|in|at|from|than|by|into|onto|about)$/;
  function looksLikeNoun(w) {
    const e = (w.english || "").toLowerCase().trim();
    const ir = (w.irish || "").toLowerCase().trim();
    if (!e) return false;
    if (CAPTION_STOP.has(e)) return false;
    if (TRAILING_PREP.test(e)) return false;
    if (/^(ag|a|i|le|ar|do|de|chun|seachas)\s/.test(ir)) return false; // verbal noun / prep phrase
    if (/^(at\u00e1|t\u00e1|is|n\u00edl|ba)\s/.test(ir)) return false;          // relative / copula forms
    if (/(ing|ed)$/.test(e)) return false;                             // participles
    if (e.split(/\s+/).length > 2) return false;                       // long phrases read badly
    return true;
  }
  function keyWords(words, n = 3) {
    const nouny = words.filter(looksLikeNoun);
    const rest = words.filter(w => !looksLikeNoun(w));
    const chosen = [...nouny, ...rest].slice(0, n);
    // present them in the order they appear in the story, not by preference
    return chosen.sort((a, b) => words.indexOf(a) - words.indexOf(b));
  }

  const SUNDAY_CAPTIONS = [
    "Focail na seachtaine ☘️\n\nA few words from this week's news. Can you guess them before the reveal? Comment your score 💚\n\nRead the news at your own level. dailysceal.com 🔗",
    "Focail na seachtaine ☘️\n\nSeven days of news, boiled down to a handful of words. How many do you know? 💚\n\nEvery story is on the site. dailysceal.com 🔗",
    "Focail na seachtaine ☘️\n\nThis week's words. Guess before you swipe, no cheating 💚\n\nRead them in context on the site. dailysceal.com 🔗",
  ];
  const SUNDAY_CAPTION = pickFor(SUNDAY_CAPTIONS, 0) + "\n\n" + hashtagsFor(stories[storyIdx]);

  function loadStoryText() {
    const story = stories[storyIdx];
    if (!story) return;
    setLoaded(true);
    const text = (story.levels || {})[pct] || story.summary || "";
    setCardText(text);
    setCards([]);
    // Derive the caption line from this story's own markers rather than the
    // headline, which is already on the image.
    const markers = parseText(text)
      .filter(p => p.t === "ir")
      .map(p => ({ irish: p.irish, english: p.english }));
    setHook(storyHook(story, markers));
    // Automatically add Irish to the headline (editable after)
    prepareCoverHeadline();
  }

  function copyCheckText() {
    navigator.clipboard?.writeText(cardText).then(() => {
      setTextCopied(true);
      setTimeout(() => setTextCopied(false), 2000);
    });
  }

  // Headline and story in one copy, blank line between them. That blank line is
  // the whole convention: first block is the slide 1 headline, everything after
  // is the slide 2 story. Nothing else about the workflow changes.
  function copyBoth() {
    const both = `${coverHeadline.trim()}\n\n${cardText.trim()}`;
    navigator.clipboard?.writeText(both).then(() => {
      setBothCopied(true);
      setTimeout(() => setBothCopied(false), 2000);
    });
  }

  // Paste the corrected pair back in one go. Splits on the first blank line, so
  // it round-trips whatever copyBoth produced. If there's no blank line we treat
  // the first line as the headline, which is what a lightly-reformatted paste
  // usually looks like.
  function pasteBoth(raw) {
    const text = raw.replace(/\r\n/g, "\n").trim();
    if (!text) return;
    // Split at the first line break of any kind. Taking the first BLANK line
    // would be wrong whenever the pasted headline is followed by a single
    // newline and the story itself contains paragraph breaks: the split would
    // land inside the story instead of after the headline.
    const nl = text.indexOf("\n");
    if (nl === -1) return;            // one line only: nothing to split
    const head = text.slice(0, nl).trim();
    const body = text.slice(nl + 1).trim();
    if (!head || !body) return;
    setCoverHeadline(head);
    setCardText(body);
    setPasteOk(true);
    setTimeout(() => setPasteOk(false), 2000);
  }

  function coverCaption() {
    return `Scéalta an lae ☘️\n\n${(hook || defaultHook()).trim()}\n\n${hashtagsFor(stories[storyIdx])}`;
  }

  function translationsCaption(words) {
    // Nouns preferred, but always listed in the order they appear in the story
    const lines = keyWords(words, 3).map(w => `${w.irish} (${w.english})`).join("\n");
    return `TRANSLATIONS ⬇️\n\n${lines}\n\n${pickFor(TRANS_TAILS, 2)}`;
  }

  function generateCards() {
    const story = stories[storyIdx];
    if (!story || !cardText.trim()) return;
    const coverParts = coverHeadline ? parseHeadlineParts(coverHeadline) : null;
    const parts = parseText(cardText);
    const storyCanvas = makeShareCanvas(story, parts, levelLabel);
    const visible = storyCanvas._visibleIrishParts || new Set();
    const seen = new Set();
    const words = [];
    parts.forEach((p, pi) => {
      if (p.t !== "ir" || !visible.has(pi)) return;
      const k = p.irish.toLowerCase();
      if (!seen.has(k)) { seen.add(k); words.push({ irish: p.irish, english: p.english }); }
    });
    // This is the moment the day's choice is actually made, so write it down.
    // `words` here is the corrected text as it appeared on the card, not
    // generator output, which is what makes the weekly recap trustworthy.
    const dateKey = new Date().toISOString().slice(0, 10);
    savePostedLocal(dateKey, {
      date: dateKey,
      storyId: story.id,
      title: story.title,
      link: story.link,
      level: levelLabel,
      cardText: cardText.trim(),
      headline: coverHeadline || "",
      headlineWords: (coverParts || []).filter(p => p.irish).map(p => p.text.trim().toLowerCase()),
      words,
    });
    setPostedCount(Object.keys(loadPostedLocal()).length);

    setCards([
      { id: "cover", title: "1 · Cover", url: makeCoverCanvas(story, coverParts).toDataURL("image/png"), caption: coverCaption() },
      { id: "story", title: "2 · Story", url: storyCanvas.toDataURL("image/png"), caption: translationsCaption(words) },
      { id: "closing", title: "3 · Closing", url: makeClosingCanvas().toDataURL("image/png"), caption: pickFor(CLOSING_CTAS, 4) },
    ]);
  }

  function copyCardCaption(card) {
    navigator.clipboard?.writeText(card.caption).then(() => {
      setCopiedCard(card.id);
      setTimeout(() => setCopiedCard(null), 2000);
    });
  }

  // The other half of each typed word, from the site's own lists: the
  // hand-checked words and places, then the words in this week's stories. A
  // word on none of them gets a "?" to type over (a "?" never reaches a slide).
  async function lookUpWords() {
    setTranslating(true);
    const base = import.meta.env.BASE_URL;
    let known = [];
    try {
      const r = await fetch(`${base}data/focail.json`, { cache: "no-cache", signal: timeoutSignal(5000) });
      if (r.ok) { const f = await r.json(); known = [...f.words, ...f.places]; }
    } catch {}
    known.push(...(await scanArchiveWords(7, new Set(), base)).map(w => ({ ga: w.irish, en: w.english })));
    const lines = text => text.split("\n").map(s => s.trim().toLowerCase()).filter(Boolean);
    setWordPairs([
      ...lines(enText).map(en => ({ english: en, irish: known.find(w => w.en.toLowerCase() === en)?.ga || "?" })),
      ...lines(gaText).map(ga => ({ irish: ga, english: known.find(w => w.ga.toLowerCase() === ga)?.en || "?" })),
    ]);
    setTranslating(false);
  }

  function updatePair(i, field, value) {
    setWordPairs(prev => prev.map((p, idx) => idx === i ? { ...p, [field]: value } : p));
  }

  // The headline as the site shows it, with hand-checked Irish only.
  function prepareCoverHeadline() {
    const story = stories[storyIdx];
    if (story) setCoverHeadline(story.titleIr || story.title || "");
  }

  async function loadWeekWords() {
    setLoadingWeek(true);
    const res = await fetchWeekWords(7);
    setWeekSuggestions(res.words);
    setWeekSource(res);
    setLoadingWeek(false);
  }

  // Optional backup. On a phone this opens the share sheet, so the file can go
  // to Files, Notes, iCloud or anywhere else in a couple of taps. Not part of
  // the daily routine, just a safety net if the phone storage ever gets wiped.
  async function backupRecords() {
    const json = JSON.stringify(loadPostedLocal(), null, 2);
    const file = new File([json], "posted.json", { type: "application/json" });
    if (navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file], title: "Daily Scéal posts" }); return; } catch {}
    }
    const blob = new Blob([json], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "posted.json";
    a.click();
    URL.revokeObjectURL(a.href);
  }

  function generateWeekly() {
    const pickedWords = weekSuggestions.filter(w => picked[w.irish.toLowerCase()])
      .map(w => ({ irish: w.irish.toLowerCase(), english: w.english.toLowerCase() }));
    const manualWords = wordPairs.filter(w => w.irish && w.english && w.irish !== "?" && w.english !== "?");
    const seen = new Set();
    const words = [...pickedWords, ...manualWords].filter(w => {
      const k = w.irish.toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k); return true;
    });
    if (!words.length) return;
    const out = [];
    out.push({ id: "w-cover", title: "Cover", url: makeWeeklyCoverCanvas().toDataURL("image/png") });
    words.forEach((w, i) => {
      out.push({ id: `w-${i}-guess`, title: `${w.irish} (guess)`, url: makeWordSlideCanvas(w, i + 1, false).toDataURL("image/png") });
      out.push({ id: `w-${i}-reveal`, title: `${w.irish} (reveal)`, url: makeWordSlideCanvas(w, i + 1, true).toDataURL("image/png") });
    });
    out.push({ id: "w-closing", title: "Closing", url: makeWeeklyClosingCanvas().toDataURL("image/png") });
    setWeeklyImages(out);
  }

  // Sections present in today's pull, with counts, so the buttons only offer
  // what actually exists and you can see at a glance where the stories are.
  const pickCounts = SECTIONS.filter(sec => sec.id !== "inniu").map(sec => ({
    id: sec.id,
    label: sec.label,
    n: stories.filter(st => sectionOf(st) === sec.id).length,
  })).filter(sec => sec.n > 0);

  // Keep the original index so storyIdx still points into `stories`
  const pickList = stories
    .map((st, i) => ({ st, i }))
    .filter(({ st }) => pickSection === "all" || sectionOf(st) === pickSection);

  // If the current story is filtered out, move to the first one showing
  useEffect(() => {
    if (pickList.length && !pickList.some(v => v.i === storyIdx)) {
      setStoryIdx(pickList[0].i);
      setCardText(""); setCards([]); setCoverHeadline(""); setLoaded(false);
    }
  }, [pickSection]);

  const selectedStory = stories[storyIdx];

  return (
    <div style={{ padding: "20px 0 40px", fontFamily: "system-ui, sans-serif" }}>
      <h2 style={{ fontFamily: "Georgia, serif", color: C.navy, fontSize: "1.3rem", margin: "0 0 4px" }}>Card Export</h2>
      <p style={{ color: C.muted, fontSize: "0.82rem", margin: "0 0 18px" }}>Private tool. Pick a story, check the text, then generate the three cards and their captions.</p>

      {/* Step 1: story + level */}
      <div style={{ background: "#faf8f5", border: `1px solid ${C.border}`, borderRadius: 10, padding: "14px 16px", marginBottom: 16 }}>
        <div style={{ fontWeight: 700, fontSize: "0.78rem", color: C.navy, marginBottom: 10 }}>1 · Pick the story</div>
        <div style={{ display: "flex", gap: 4, marginBottom: 12 }}>
          {LEVELS_CONFIG.map(l => (
            <button key={l.pct} onClick={() => setPct(l.pct)}
              style={{ flex: "1 1 auto", background: pct === l.pct ? l.bg : "transparent", color: pct === l.pct ? l.color : C.faint, border: `1px solid ${pct === l.pct ? l.color : C.border}`, borderRadius: 6, padding: "7px 2px", cursor: "pointer", fontSize: "0.66rem", fontWeight: 600 }}>
              {l.label}
            </button>
          ))}
        </div>
        {/* Filter the list by section. Counts come from today's pull, so an
            empty section simply does not appear. */}
        <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginBottom: 10 }}>
          {[{ id: "all", label: "Gach ceann", n: stories.length }, ...pickCounts].map(sec => {
            const on = pickSection === sec.id;
            return (
              <button key={sec.id} onClick={() => setPickSection(sec.id)}
                style={{
                  background: on ? C.navy : "transparent",
                  color: on ? "#fff" : C.muted,
                  border: `1px solid ${on ? C.navy : C.border}`,
                  borderRadius: 999, padding: "5px 11px", cursor: "pointer",
                  fontFamily: "system-ui, sans-serif", fontSize: "0.64rem",
                  fontWeight: 600, whiteSpace: "nowrap", transition: "all 0.12s",
                }}>
                {sec.label} {sec.n}
              </button>
            );
          })}
        </div>

        <select value={storyIdx} onChange={e => { setStoryIdx(+e.target.value); setCardText(""); setCards([]); setCoverHeadline(""); setLoaded(false); }}
          style={{ width: "100%", padding: "10px", borderRadius: 8, border: `1px solid ${C.border}`, fontSize: "0.8rem", marginBottom: 12, background: "#fff", color: C.text, fontFamily: "system-ui, sans-serif" }}>
          {pickList.map(({ st, i }) => (
            <option key={st.id} value={i}>{st.categoryIr} · {st.title}</option>
          ))}
        </select>
        <button onClick={loadStoryText}
          style={{ width: "100%", background: C.navy, color: "#fff", border: "none", borderRadius: 8, padding: "11px", fontSize: "0.82rem", fontWeight: 600, cursor: "pointer" }}>
          Load story text
        </button>
      </div>

      {/* Step 2: check the translations. Headline and story live together now,
          because the copy and paste buttons act on both at once and splitting
          them across two panels made the buttons look like they only applied
          to the story. */}
      {loaded && (
        <div style={{ background: "#faf8f5", border: `1px solid ${C.border}`, borderRadius: 10, padding: "14px 16px", marginBottom: 16 }}>
          <div style={{ fontWeight: 700, fontSize: "0.78rem", color: C.navy, marginBottom: 4 }}>2 · Check the translations</div>
          <div style={{ fontSize: "0.72rem", color: C.muted, marginBottom: 10 }}>Irish is added automatically. Copy both out to check them, then paste the corrected version back. Irish words use <code>[[irish|english]]</code>.</div>

          {/* Headline and story in one copy, blank line between them. */}
          <button onClick={copyBoth}
            style={{ width: "100%", background: bothCopied ? C.amber : C.navy, color: "#fff", border: "none", borderRadius: 8, padding: "11px", fontSize: "0.82rem", fontWeight: 700, cursor: "pointer", marginBottom: 6 }}>
            {bothCopied ? "Copied ✓" : "Copy headline + story"}
          </button>

          {/* Paste the corrected pair straight back into both boxes. */}
          <button onClick={() => navigator.clipboard?.readText().then(pasteBoth).catch(() => {})}
            style={{ width: "100%", background: pasteOk ? C.amber : "transparent", color: pasteOk ? "#fff" : C.navy, border: `1px solid ${pasteOk ? C.amber : C.border}`, borderRadius: 8, padding: "9px", fontSize: "0.78rem", fontWeight: 600, cursor: "pointer", marginBottom: 14 }}>
            {pasteOk ? "Pasted into both ✓" : "Paste corrected version back"}
          </button>

          {/* --- headline --- */}
          <div style={{ fontSize: "0.68rem", fontWeight: 700, color: C.navy, textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: 5 }}>Headline · slide 1</div>
          <textarea value={coverHeadline} onChange={e => setCoverHeadline(e.target.value)}
            rows={2}
            style={{ width: "100%", padding: "10px", borderRadius: 8, border: `1px solid ${C.border}`, fontSize: "0.8rem", fontFamily: "monospace", marginBottom: 6, resize: "vertical", boxSizing: "border-box", background: "#fff" }} />
          {(() => {
            const irishWords = parseHeadlineParts(coverHeadline).filter(p => p.irish);
            return irishWords.length > 0 ? (
              <div style={{ fontSize: "0.72rem", marginBottom: 12 }}>
                {irishWords.map((p, i) => (
                  <a key={i} href={`https://www.teanglann.ie/en/fgb/${encodeURIComponent(p.text)}`} target="_blank" rel="noopener noreferrer"
                    style={{ color: C.amber, fontWeight: 700, textDecoration: "none", marginRight: 12, borderBottom: `1px solid ${C.border}` }}>
                    {p.text} ↗
                  </a>
                ))}
              </div>
            ) : <div style={{ marginBottom: 12 }} />;
          })()}

          {/* --- story --- */}
          <div style={{ fontSize: "0.68rem", fontWeight: 700, color: C.navy, textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: 5 }}>Story · slide 2</div>
          <textarea value={cardText} onChange={e => setCardText(e.target.value)}
            rows={8}
            style={{ width: "100%", padding: "10px", borderRadius: 8, border: `1px solid ${C.border}`, fontSize: "0.78rem", fontFamily: "monospace", resize: "vertical", boxSizing: "border-box", background: "#fff" }} />

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 8, gap: 10 }}>
            <a href="https://github.com/joelucadooley/daily-sceal/edit/main/scripts/overrides.json" target="_blank" rel="noopener noreferrer"
              style={{ fontSize: "0.72rem", color: C.navy, fontWeight: 600, textDecoration: "none", borderBottom: `1px solid ${C.border}` }}>
              Add permanent fixes to overrides.json ↗
            </a>
            <button onClick={copyCheckText}
              style={{ background: "none", border: "none", padding: 0, cursor: "pointer", fontSize: "0.72rem", color: textCopied ? C.amber : C.navy, fontWeight: 600 }}>
              {textCopied ? "Copied ✓" : "Copy story only"}
            </button>
          </div>
        </div>
      )}

      {/* Step 3: caption line + generate */}
      {loaded && (
        <div style={{ background: "#faf8f5", border: `1px solid ${C.border}`, borderRadius: 10, padding: "14px 16px", marginBottom: 16 }}>
          <div style={{ fontWeight: 700, fontSize: "0.78rem", color: C.navy, marginBottom: 4 }}>3 · Slide 1 caption line</div>
          <div style={{ fontSize: "0.72rem", color: C.muted, marginBottom: 8 }}>Auto-filled from the story. Edit to give it a hook, e.g. a question.</div>
          <input value={hook} onChange={e => setHook(e.target.value)}
            style={{ width: "100%", padding: "10px", borderRadius: 8, border: `1px solid ${C.border}`, fontSize: "0.8rem", boxSizing: "border-box", marginBottom: 12 }} />
          <button onClick={generateCards}
            style={{ width: "100%", background: C.navy, color: "#fff", border: "none", borderRadius: 8, padding: "13px", fontSize: "0.88rem", fontWeight: 600, cursor: "pointer" }}>
            Generate the 3 cards
          </button>
        </div>
      )}

      {cards.map(card => (
        <div key={card.id} style={{ marginBottom: 28 }}>
          <div style={{ fontSize: "0.7rem", color: C.faint, marginBottom: 6 }}>{card.title}</div>
          <img src={card.url} alt={card.title} style={{ width: "100%", borderRadius: 10, border: `1px solid ${C.border}` }} />
          <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
            <a href={card.url} download={`daily-sceal-${card.id}.png`}
              style={{ flex: 1, textAlign: "center", color: C.navy, fontSize: "0.76rem", fontWeight: 600, textDecoration: "none", border: `1px solid ${C.border}`, borderRadius: 6, padding: "7px 0" }}>
              Download ↓
            </a>
            <button onClick={() => copyCardCaption(card)}
              style={{ flex: 1, background: copiedCard === card.id ? C.amber : C.navy, color: "#fff", border: "none", borderRadius: 6, padding: "7px 0", fontSize: "0.76rem", fontWeight: 600, cursor: "pointer" }}>
              {copiedCard === card.id ? "Copied ✓" : "Copy caption"}
            </button>
          </div>
          <pre style={{ margin: "8px 0 0", background: "#faf8f5", border: `1px solid ${C.border}`, borderRadius: 8, padding: "10px", fontSize: "0.72rem", color: C.muted, whiteSpace: "pre-wrap", lineHeight: 1.5 }}>{card.caption}</pre>
        </div>
      ))}

      <div style={{ marginTop: 40, paddingTop: 24, borderTop: `2px solid ${C.border}` }}>
        <h2 style={{ fontFamily: "Georgia, serif", color: C.navy, fontSize: "1.15rem", margin: "0 0 4px" }}>Focail na Seachtaine</h2>
        <p style={{ color: C.muted, fontSize: "0.8rem", margin: "0 0 14px" }}>Sunday recap carousel. Pick words from this week's stories below, or add your own. Three or four works best.</p>

        <button onClick={() => navigator.clipboard?.writeText(SUNDAY_CAPTION)}
          style={{ width: "100%", background: "none", border: `1px solid ${C.border}`, color: C.navy, borderRadius: 8, padding: "9px", fontSize: "0.76rem", fontWeight: 600, cursor: "pointer", marginBottom: 14 }}>
          Copy Sunday caption
        </button>

        <button onClick={loadWeekWords} disabled={loadingWeek}
          style={{ width: "100%", background: C.navy, color: "#fff", border: "none", borderRadius: 8, padding: "12px", fontSize: "0.84rem", fontWeight: 600, cursor: loadingWeek ? "wait" : "pointer", marginBottom: 14, opacity: loadingWeek ? 0.6 : 1 }}>
          {loadingWeek ? "Loading this week..." : "Load words from this week's posts"}
        </button>

        {weekSource && (
          <p style={{ fontSize: "0.72rem", color: C.muted, margin: "-6px 0 12px" }}>
            {weekSource.source === "posted"
              ? `From ${weekSource.days} recorded ${weekSource.days === 1 ? "post" : "posts"}. Headline words first, then words that came up on more than one day.`
              : "No posts recorded for this week yet, so this is the old sweep of every archived story. Generate a card and the recap will narrow itself."}
          </p>
        )}

        {postedCount > 0 && (
          <button onClick={backupRecords}
            style={{ width: "100%", background: "none", border: `1px solid ${C.border}`, color: C.muted, borderRadius: 8, padding: "8px", fontSize: "0.72rem", cursor: "pointer", marginBottom: 14 }}>
            Back up {postedCount} saved {postedCount === 1 ? "post" : "posts"}
          </button>
        )}

        {weekSuggestions.length > 0 && (
          <div style={{ border: `1px solid ${C.border}`, borderRadius: 8, padding: "10px 12px", marginBottom: 16, maxHeight: 320, overflowY: "auto" }}>
            <div style={{ fontSize: "0.72rem", color: C.muted, marginBottom: 8 }}>
              Tick the words you want. <span style={{ color: C.navy, fontWeight: 700 }}>✓ verified</span> means it's from your trusted dictionary.
            </div>
            {weekSuggestions.map((w, i) => {
              const key = w.irish.toLowerCase();
              return (
                <label key={i} style={{ display: "flex", alignItems: "center", gap: 10, padding: "6px 0", cursor: "pointer", borderTop: i > 0 ? `1px solid ${C.border}` : "none" }}>
                  <input type="checkbox" checked={!!picked[key]}
                    onChange={e => setPicked(p => ({ ...p, [key]: e.target.checked }))}
                    style={{ width: 18, height: 18, flexShrink: 0 }} />
                  <span style={{ flex: 1, fontSize: "0.84rem" }}>
                    <span style={{ color: C.amber, fontWeight: 700 }}>{w.irish}</span>
                    <span style={{ color: C.muted }}> · {w.english}</span>
                  </span>
                  {w.verified
                    ? <span style={{ fontSize: "0.66rem", color: C.navy, fontWeight: 700, whiteSpace: "nowrap" }}>✓ verified</span>
                    : <a href={`https://www.focloir.ie/en/dictionary/ei/${encodeURIComponent(w.english)}?q=${encodeURIComponent(w.english)}`} target="_blank" rel="noopener noreferrer" style={{ fontSize: "0.66rem", color: C.navy, fontWeight: 600, textDecoration: "none", whiteSpace: "nowrap" }}>check ↗</a>}
                </label>
              );
            })}
          </div>
        )}

        <details style={{ marginBottom: 14 }}>
          <summary style={{ fontSize: "0.78rem", color: C.muted, cursor: "pointer", fontWeight: 600 }}>Or add words manually</summary>
          <div style={{ paddingTop: 12 }}>
        <label style={{ display: "block", fontSize: "0.72rem", color: C.muted, marginBottom: 4, fontWeight: 600 }}>English words (→ Irish)</label>
        <textarea value={enText} onChange={e => setEnText(e.target.value)}
          rows={3} placeholder={"government\nhousing\ntrial"}
          style={{ width: "100%", padding: "10px", borderRadius: 8, border: `1px solid ${C.border}`, fontSize: "0.85rem", marginBottom: 12, resize: "vertical", boxSizing: "border-box" }} />

        <label style={{ display: "block", fontSize: "0.72rem", color: C.muted, marginBottom: 4, fontWeight: 600 }}>Irish words (→ English)</label>
        <textarea value={gaText} onChange={e => setGaText(e.target.value)}
          rows={3} placeholder={"rialtas\ntithíocht"}
          style={{ width: "100%", padding: "10px", borderRadius: 8, border: `1px solid ${C.border}`, fontSize: "0.85rem", marginBottom: 12, resize: "vertical", boxSizing: "border-box" }} />

        <button onClick={lookUpWords} disabled={translating}
          style={{ width: "100%", background: C.amber, color: "#fff", border: "none", borderRadius: 8, padding: "12px", fontSize: "0.85rem", fontWeight: 600, cursor: translating ? "wait" : "pointer", marginBottom: 16, opacity: translating ? 0.6 : 1 }}>
          {translating ? "Looking..." : "Look up"}
        </button>

        {wordPairs.length > 0 && (
          <div style={{ marginBottom: 16 }}>
            <p style={{ fontSize: "0.72rem", color: C.muted, marginBottom: 8 }}>Check each one, and type over any ?</p>
            {wordPairs.map((w, i) => (
              <div key={i} style={{ display: "flex", gap: 8, marginBottom: 6 }}>
                <input value={w.irish} onChange={e => updatePair(i, "irish", e.target.value)}
                  style={{ flex: 1, padding: "8px", borderRadius: 6, border: `1px solid ${C.border}`, fontSize: "0.82rem", color: C.amber, fontWeight: 600 }} />
                <input value={w.english} onChange={e => updatePair(i, "english", e.target.value)}
                  style={{ flex: 1, padding: "8px", borderRadius: 6, border: `1px solid ${C.border}`, fontSize: "0.82rem" }} />
              </div>
            ))}
          </div>
        )}
          </div>
        </details>

        <button onClick={generateWeekly}
          style={{ width: "100%", background: C.navy, color: "#fff", border: "none", borderRadius: 8, padding: "13px", fontSize: "0.88rem", fontWeight: 600, cursor: "pointer", marginBottom: 20 }}>
          Generate weekly carousel
        </button>

        {weeklyImages.map((img, i) => (
          <div key={img.id} style={{ marginBottom: 24 }}>
            <div style={{ fontSize: "0.7rem", color: C.faint, marginBottom: 6 }}>{i + 1}. {img.title}</div>
            <img src={img.url} alt={img.title} style={{ width: "100%", borderRadius: 10, border: `1px solid ${C.border}` }} />
            <a href={img.url} download={`daily-sceal-week-${i + 1}.png`}
              style={{ display: "inline-block", marginTop: 8, color: C.navy, fontSize: "0.78rem", fontWeight: 600, textDecoration: "none", borderBottom: `1px solid ${C.border}` }}>
              Download slide {i + 1} ↓
            </a>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function DailySceal() {
  // Every page has an address (routeForLocation and addressFor in
  // helpers.js): the plain address is Inniu, /eire /sport /domhan /eile the
  // news tabs, /bearnai the game, /faoi Faoi, /#story/2026-11-22/3/25 a
  // story. A shared game score opens /#bearnai, which becomes /bearnai.
  const startRoute = useRef(null);
  if (!startRoute.current) {
    startRoute.current = typeof window === "undefined"
      ? { view: "feed", tab: "inniu" }
      : routeForLocation(window.location, TAB_IDS);
  }
  // On a phone the heading stays at the top and the tabs stop right under it,
  // so the styles need to know how tall it is.
  const head = useRef(null);
  useLayoutEffect(() => {
    const measure = () => document.documentElement.style.setProperty("--ds-head", `${Math.floor(head.current.getBoundingClientRect().height)}px`);
    measure();
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    ro?.observe(head.current);
    return () => ro?.disconnect();
  }, []);
  // A story address shows a spinner ("opening") until the story is found.
  const [view, setView] = useState(() => (startRoute.current.view === "story" ? "opening" : startRoute.current.view));
  const [stories, setStories] = useState(FALLBACK_STORIES);
  // Today's pull on its own. The public feed may also contain older stories
  // pulled in to pad thin sections, but the export tool must only ever offer
  // today's, or you could end up posting a three-day-old story.
  const [todayOnly, setTodayOnly] = useState(FALLBACK_STORIES);
  // The days before, on desktop only, to fill gaps in the grid.
  const [spares, setSpares] = useState([]);
  const [loading, setLoading] = useState(true);
  const [activeStory, setActiveStory] = useState(null);
  // The level an address asked for, for that one opening of a story.
  const [openLevel, setOpenLevel] = useState(null);
  const [section, setSection] = useState(() => startRoute.current.tab || "inniu");
  // An earlier day's news (#day/2026-11-21), or null for today's. `todayDate`
  // is today.json's date; `other` holds the earlier day once loaded.
  const [viewDay, setViewDay] = useState(() => startRoute.current.day || null);
  const [todayDate, setTodayDate] = useState(null);
  const [other, setOther] = useState(null);
  const onOther = !!viewDay && viewDay !== todayDate;
  // Where the list was scrolled to, so Back returns to the same place.
  const feedScroll = useRef(0);
  const viewRef = useRef(view);
  viewRef.current = view;
  const storiesRef = useRef(stories);
  storiesRef.current = other ? [...stories, ...other.stories] : stories;
  const isExport = typeof window !== "undefined" &&
    (routeFor(window.location.hash).view === "export" || window.location.search.includes("export=1"));

  // The address bar follows the page: a tab, the game or Faoi. Switching
  // between them replaces the address rather than adding a Back step. A
  // story writes its own address when it opens (openStory).
  useEffect(() => {
    if (view !== "reading") document.title = BASE_TITLE;
    if (isExport || view === "reading" || view === "opening") return;
    const want = addressFor({ view, tab: section, day: onOther ? viewDay : null });
    if (window.location.pathname + window.location.hash !== want) {
      history.replaceState(null, "", withSearch(want, window.location.search));
    }
  }, [view, section, isExport, viewDay, todayDate]);

  // An earlier day: its file from the archive, and on desktop the days before
  // it for the grid's gaps. A day that cannot be read goes back to today.
  useEffect(() => {
    if (!onOther || other?.day === viewDay) return;
    let cancelled = false;
    fetch(`${import.meta.env.BASE_URL}data/archive/${viewDay}.json`, { signal: timeoutSignal(15000) })
      .then(r => (r.ok ? r.json() : null))
      .then(data => {
        if (cancelled) return;
        if (!data?.stories?.length) { setViewDay(null); return; }
        const list = withAddresses(data.stories, data.date);
        setOther({ day: viewDay, stories: list, spares: [] });
        if (window.matchMedia("(min-width:1000px)").matches) {
          loadSpares(viewDay, list).then(sp => { if (!cancelled) setOther(o => (o?.day === viewDay ? { ...o, spares: sp } : o)); }).catch(() => {});
        }
      })
      .catch(() => { if (!cancelled) setViewDay(null); });
    return () => { cancelled = true; };
  }, [viewDay, todayDate]);

  // The browser's Back and Forward, and an address typed or clicked while the
  // site is open. Opening a story adds a step to the history, so Back from a
  // story returns to the tab it was opened from, at the same place.
  useEffect(() => {
    if ("scrollRestoration" in history) history.scrollRestoration = "manual";
    const go = () => {
      const route = routeForLocation(window.location, TAB_IDS);
      const fromStory = viewRef.current === "reading" || viewRef.current === "opening";
      if (route.view === "story") {
        const addr = route.story;
        const known = storiesRef.current.find(s => s.addrDay === addr.day && s.addrN === addr.n);
        if (known) {
          showStory(known, addr.level);
          return;
        }
        setView("opening");
        loadAddressedStory(addr, null).then(story => {
          if (viewRef.current !== "opening") return;
          if (story) showStory(story, addr.level);
          else leaveForFeed();
        });
        return;
      }
      if (route.tab) setSection(route.tab);
      if (route.view === "feed") setViewDay(route.day || null);
      setView(route.view);
      // Twice, so the list has been drawn before scrolling back down it.
      const y = fromStory && route.view === "feed" ? feedScroll.current : 0;
      requestAnimationFrame(() => requestAnimationFrame(() => window.scrollTo(0, y)));
    };
    // Browsers send popstate and then hashchange for the same change of
    // address; act on it once.
    let popped = false;
    const onPop = () => {
      popped = true;
      setTimeout(() => { popped = false; }, 0);
      go();
    };
    const onHash = () => { if (!popped) go(); };
    window.addEventListener("popstate", onPop);
    window.addEventListener("hashchange", onHash);
    return () => {
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("hashchange", onHash);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const startAddr = startRoute.current.story;
    fetchTodayContent()
      .then(data => {
        if (cancelled || !data?.stories?.length) return null;
        // Each story knows its day and its place in that day's file, which
        // make up its address.
        const todayStories = withAddresses(data.stories, data.date);
        setTodayDate(data.date);
        setStories(todayStories);
        setTodayOnly(todayStories);
        // Top up thin sections in the background. Today's stories are already
        // on screen by this point, so this only ever adds depth further down.
        backfillThinSections(todayStories)
          .then(extra => {
            if (cancelled || !extra.length) return;
            setStories([...todayStories, ...extra]);
          })
          .catch(() => {});
        if (window.matchMedia("(min-width:1000px)").matches) {
          loadSpares(data.date, todayStories).then(list => { if (!cancelled) setSpares(list); }).catch(() => {});
        }
        return data;
      })
      .catch(() => null)
      .then(async data => {
        // The site was opened at a story's address.
        if (cancelled || !startAddr) return;
        const story = await loadAddressedStory(startAddr, data);
        if (cancelled || viewRef.current !== "opening") return;
        if (story) showStory(story, startAddr.level);
        else leaveForFeed();
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  // The day on screen: today's stories (with the archive top-up), or an
  // earlier day's once it has loaded.
  const dayStories = onOther ? (other?.day === viewDay ? other.stories : []) : stories;
  const daySpares = onOther ? (other?.day === viewDay ? other.spares : []) : spares;
  const dayLoading = loading || (onOther && other?.day !== viewDay);
  const firstTab = dayTabLabel(onOther ? viewDay : null, todayDate);
  const sections = availableSections(dayStories).map(sec => (sec.id === "inniu" ? { ...sec, label: firstTab } : sec));
  const shown = storiesForSection(dayStories, section);
  // Inniu's lead is also the newest story in its own section, so switching tabs
  // would show the same headline twice. Section tabs lead with something else
  // and keep that story further down the page instead.
  const inniuLeadId = storiesForSection(dayStories, "inniu")[0]?.id;
  const sectionLabel = sections.find(s => s.id === section)?.label || SECTIONS.find(s => s.id === section)?.label || "";

  // If today's pull has nothing for the selected section, fall back to Inniu.
  // Not before today's stories arrive, or an address such as #domhan would
  // be lost to the built-in stories shown while loading.
  useEffect(() => {
    if (dayLoading) return;
    if (!sections.some(s => s.id === section)) setSection("inniu");
  }, [dayStories, dayLoading]);

  function pickSection(id) {
    setSection(id);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // A tab tapped or swiped to: the stories slide in from the side the tab is
  // on, as in the apps. Other changes (Back, a link) just show the tab.
  const [slideFrom, setSlideFrom] = useState(null);
  function moveToSection(id) {
    if (id === section) return;
    const order = sections.map(s => s.id);
    setSlideFrom(order.indexOf(id) > order.indexOf(section) ? "right" : "left");
    pickSection(id);
  }
  // A sideways swipe on the stories (phones): left for the next tab, right
  // for the one before. Only a clearly sideways swipe counts.
  const touch = useRef(null);
  const swipeHandlers = {
    onTouchStart: e => { const t = e.touches[0]; touch.current = { x: t.clientX, y: t.clientY }; },
    onTouchEnd: e => {
      const start = touch.current; touch.current = null;
      if (!start) return;
      const t = e.changedTouches[0];
      const dx = t.clientX - start.x, dy = t.clientY - start.y;
      if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.8) return;
      const order = sections.map(s => s.id);
      const next = order[order.indexOf(section) + (dx < 0 ? 1 : -1)];
      if (next) moveToSection(next);
    },
  };

  // Show a story without touching the history (Back, Forward, an address).
  function showStory(story, level = null) {
    setActiveStory(story);
    setOpenLevel(level);
    setView("reading");
    document.title = `${story.title} · Daily Scéal`;
    window.scrollTo(0, 0);
  }

  // An address that names no story (a rerun day, a typo) opens the news.
  function leaveForFeed() {
    setView("feed");
  }

  // A story tapped in the list: shown, with its address added to the history.
  function openStory(story) {
    feedScroll.current = window.scrollY;
    const addr = storyAddress(story.addrDay, story.addrN, rememberedLevel() ?? 10);
    if (addr) history.pushState({ ds: "story" }, "", "/" + window.location.search + addr);
    showStory(story);
  }

  // The level the reader is on goes into the address, so a copied or shared
  // link opens at that level. The locked levels leave it out.
  function levelChanged(pct) {
    const s = activeStory;
    if (!s || !s.addrDay || routeFor(window.location.hash).view !== "story") return;
    const addr = storyAddress(s.addrDay, s.addrN, pct);
    if (addr && addr !== window.location.hash) {
      history.replaceState(history.state, "", "/" + window.location.search + addr);
    }
  }

  // "← Spórt" (the tab the story came from): the same as Back when the list
  // is the step before; a story opened straight from a link has no list
  // behind it, so the list is shown (Inniu).
  function backToFeed() {
    if (history.state && history.state.ds === "story") {
      history.back();
      return;
    }
    setView("feed");
    window.scrollTo(0, 0);
  }

  // The date of the news on screen, as in the apps' masthead: before the
  // morning run that is still yesterday's. The phone's date until it loads.
  const shownDay = onOther ? viewDay : todayDate;
  const todayFmt = shownDay
    ? new Date(`${shownDay}T12:00:00Z`).toLocaleDateString("en-IE", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" })
    : new Date().toLocaleDateString("en-IE", { weekday: "long", day: "numeric", month: "long" });

  // Today's news from the logo or the Nuacht button.
  function goToday() {
    setViewDay(null);
    setSection("inniu");
    setView("feed");
  }

  // A day from the menu under the date: its first tab, from the top.
  function pickDay(d) {
    setViewDay(d === todayDate ? null : d);
    setSection("inniu");
    setView("feed");
    window.scrollTo(0, 0);
  }

  return (
    <div style={{ minHeight: "100vh", background: C.bg }}>
      <style>{`
        /* SteadyStory's unseen layout: each unit as wide as its widest level.
           1px narrower than the text, so the shown lines always fit. */
        .ds-steady-measure { position: absolute; top: 0; left: 0; right: 1px; visibility: hidden; pointer-events: none; }
        .ds-steady-unit { display: inline-grid; }
        .ds-steady-unit > * { grid-area: 1 / 1; white-space: nowrap; }
        .ds-steady-ir { font-weight: 600; padding: 0 2px; }
        @keyframes spin { to { transform: rotate(360deg); } }
        @keyframes fadeIn { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
        html, body { margin: 0; padding: 0; }
        * { box-sizing: border-box; }
        input[type=range] { -webkit-appearance: none; appearance: none; height: 3px; background: ${C.border}; border-radius: 2px; outline: none; }
        input[type=range]::-webkit-slider-thumb { -webkit-appearance: none; width: 18px; height: 18px; background: ${C.navy}; border-radius: 50%; cursor: pointer; border: 2px solid #fff; box-shadow: 0 1px 6px rgba(13,33,55,0.2); }
        .sceal-range { background: linear-gradient(to right, ${C.border} 0%, ${C.border} 80%, #ede8e0 80%, #f0ede8 100%) !important; }
        .sceal-sections::-webkit-scrollbar { display: none; }
        button:active { opacity: 0.7; }
        /* The intro's first sentence has its own line until there's room for both. */
        .ds-intro strong { display: block; }
        /* Changing tab: the navy line slides, the stories come in from the
           side of the tab picked. None of it with reduced motion. */
        .ds-tab-bar-move { transition: transform 0.32s cubic-bezier(0.2, 0.8, 0.2, 1), width 0.32s cubic-bezier(0.2, 0.8, 0.2, 1); }
        .ds-slide { overflow-x: hidden; overflow-x: clip; }
        @keyframes dsInRight { from { transform: translateX(56px); opacity: 0; } to { transform: none; opacity: 1; } }
        @keyframes dsInLeft { from { transform: translateX(-56px); opacity: 0; } to { transform: none; opacity: 1; } }
        .ds-in-right { animation: dsInRight 0.3s cubic-bezier(0.2, 0.8, 0.2, 1); }
        .ds-in-left { animation: dsInLeft 0.3s cubic-bezier(0.2, 0.8, 0.2, 1); }
        @media (prefers-reduced-motion: reduce) {
          .ds-tab-bar-move { transition: none; }
          .ds-in-right, .ds-in-left { animation: none; }
        }
        /* Keyboard focus shows; a tap or click on a story or word does not. */
        [role="link"]:focus:not(:focus-visible), [role="button"]:focus:not(:focus-visible) { outline: none; }
        a:hover { opacity: 0.75; }
        /* A story under the mouse: its headline goes navy and underlined.
           Navy alone barely differs from the headline's own colour. */
        @media (hover: hover) {
          .ds-story:hover h3 {
            color: ${C.navy} !important; text-decoration: underline;
            text-decoration-thickness: 2px; text-underline-offset: 4px;
          }
        }

        /* A phone or tablet held upright: the heading stays at the top, the
           tabs right under it. On its side, the two would fill the screen. */
        @media (max-width: 999px) and (orientation: portrait) {
          .ds-head { position: sticky; top: 0; z-index: 60; }
          .ds-tabbar { top: var(--ds-head, 0px) !important; }
        }

        /* ------------------------------------------------------------------
           Desktop only. Everything below 1000px is left exactly as it was, so
           the phone layout is untouched. Above it the shell widens, the feed
           becomes a lead story plus a grid, and the story page grows a panel.
           ------------------------------------------------------------------ */
        .ds-shell { max-width: 640px; margin: 0 auto; }
        .ds-panel { display: none; }

        @media (min-width: 1000px) {
          /* Everything a size up on a laptop, where the phone sizes read small
             at arm's length. Text is set in rem, so this scales it all. */
          html { font-size: 112.5%; }
          .ds-date { font-size: 0.75rem !important; }
          .ds-tagline { font-size: 0.85rem !important; }
          .ds-meta .ds-cat, .ds-focal-label, .ds-read-head .ds-label { font-size: 0.74rem !important; }
          .ds-ago { font-size: 0.78rem !important; }
          .ds-summary { font-size: 0.9rem !important; }
          /* Bearnaí's column widens to match its bigger text. */
          .bn-col { max-width: 680px !important; }

          /* Fill the screen rather than sitting in a cream frame. Capped so it
             stops growing on very large monitors, where the white would
             otherwise run edge to edge. */
          .ds-shell { max-width: min(1600px, 94vw); }

          /* Header padding matches the sheet's inner padding at this width, so
             the wordmark and the first headline share a left edge. */
          .ds-head-pad { padding: 18px 40px !important; }

          /* The lead runs the full width as a band across the top; every other
             story sits in the grid below it. */
          .ds-lead-title-wrap .ds-story { padding-top: 26px; }
          .ds-lead-title-wrap .ds-story h3 { font-size: 1.85rem; line-height: 1.18; color: ${C.navy}; }
          /* The lead runs its full summary at a readable measure, so the block
             fills its column instead of trailing off into an ellipsis. */
          /* Set the lead summary in columns rather than one 68ch line that left
             the rest of the band looking like an empty column. The column width
             is fixed and the count follows the space, so it is two columns on a
             laptop and three on a wide monitor. */
          /* Headline on the left, summary in a single readable column on the
             right, so the band fills without breaking the text into stubs. */
          /* Summary sits under the headline as a standfirst: larger than the
             card summaries and set wide, so it reads as part of the lead rather
             than as a narrow column with a gap beside it. */
          .ds-lead-title-wrap .ds-story h3 { margin-bottom: 18px; }
          .ds-lead-title-wrap .ds-summary {
            font-size: 1.05rem !important; line-height: 1.62; color: ${C.muted};
            max-width: none; padding-bottom: 6px;
          }
          .ds-lead-title-wrap .ds-story { padding-bottom: 26px; }
          .ds-lead-side .ds-story h3 { font-size: 1rem; }
          .ds-lead-side .ds-story:first-child { padding-top: 0; }
          /* Sub-category headings on the section tabs. */
          .ds-group { padding-top: 10px; }
          /* The group heading carries the amber label, so each story underneath
             does not repeat it. */
          .ds-group-head {
            font-family: system-ui, sans-serif; font-size: 0.88rem; font-weight: 700;
            text-transform: uppercase; letter-spacing: 0.1em; color: ${C.amber};
            margin: 30px 0 2px; padding-bottom: 0;
          }
          .ds-group:first-of-type .ds-group-head { margin-top: 14px; }
          /* Groups side by side share a row: their headings line up. */
          .ds-pack-row .ds-group .ds-group-head { margin-top: 30px; }
          .ds-pack-row.ds-pack-first .ds-group .ds-group-head { margin-top: 14px; }
          .ds-group .ds-cat { display: none; }
          .ds-group .ds-meta { justify-content: flex-end; }
          /* The catch-all group has no one label, so each story keeps its own. */
          .ds-group-mixed .ds-cat { display: inline; }
          .ds-group-mixed .ds-meta { justify-content: space-between; }

          .ds-intro { font-size: 1rem !important; }
          .ds-intro strong { display: inline; }

          /* Tabs sized for a big screen: the phone sizes read as a thin
             strip across a wide page. */
          .ds-tabs { max-width: 960px !important; }
          .ds-tab { font-size: 1rem !important; padding: 20px 16px 16px !important; }
          .ds-tab .ds-gloss { font-size: 0.8em !important; margin-top: 2px; }
          .ds-nav { max-width: 760px !important; }
          .ds-nav-icon { font-size: 1.3rem !important; }
          .ds-nav-label { font-size: 0.75rem !important; }

          /* Same track count and same gap as the lead row above it. */
          .ds-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 0 28px; }

          /* Inniu is a set of highlights rather than a full section, so its
             stories run larger and keep their summaries. The section tabs stay
             on the denser grid above. */
          .ds-highlights .ds-grid { grid-template-columns: repeat(2, 1fr); column-gap: 50px; }
          .ds-highlights .ds-grid .ds-story { padding: 28px 0; }
          .ds-highlights .ds-grid .ds-story h3 { font-size: 1.5rem; line-height: 1.22; letter-spacing: -0.012em; }
          .ds-highlights .ds-grid .ds-summary { display: -webkit-box; font-size: 0.95rem !important; line-height: 1.7; -webkit-line-clamp: 3; }
          .ds-grid .ds-summary { display: none; }

          /* The article column is sized in characters rather than fractions, so
             the line length stays readable however wide the sheet gets, and the
             pair is centred inside it instead of stranded on the left. */
          .ds-read {
            display: grid;
            grid-template-columns: minmax(0, 1fr) 320px;
            grid-template-areas: "head head" "body panel";
            column-gap: 56px; align-items: start;
          }
          .ds-read-head { grid-area: head; }
          .ds-article { grid-area: body; }
          /* The panel ends short of the sheet's edge, so Reveal all is not sitting
             on the boundary when the word list is long enough to scroll. */
          .ds-panel { grid-area: panel; display: block; position: sticky; top: 20px; margin-bottom: 30px; }

          /* Put the breathing room between the story and the buttons rather than
             below the buttons, so the actions sit just above the sheet's edge. */
          .ds-article .ds-share { margin-top: 42px !important; }
          .ds-article .ds-tail { height: 30px !important; }

          /* The article already sits on a white sheet, so the inner card just
             drew a box inside a box. Flatten it on desktop. */
          .ds-article .ds-body-card {
            background: transparent !important;
            border: none !important;
            border-radius: 0 !important;
            padding: 6px 0 0 !important;
          }
          /* Longer measure and a little more air now the box is gone. */
          .ds-article .ds-body-card > div:nth-child(2) {
            font-size: 1.1rem !important;
            line-height: 1.95 !important;
          }

          /* A story page is prose, so the sheet narrows to fit it rather than
             leaving a wide white field with a column of text in one corner. */
          .ds-shell-read { max-width: min(1260px, 94vw); }

          /* Faoi: headings sized like the support and privacy pages, and the
             blocks three across with the same gap as the Inniu grid. */
          .ds-about-head h2 { font-size: 2.25rem !important; letter-spacing: -0.015em !important; }
          .ds-about-head p { font-size: 1.15rem !important; }
          .ds-about-grid { display: grid; grid-template-columns: repeat(3, 1fr); column-gap: 50px; }
          .ds-about-item { padding: 28px 0 !important; display: flex; flex-direction: column; }
          /* Buttons sit at the foot of each block, so they line up across a
             row however long the heading and text above them run. */
          .ds-about-links { margin-top: auto !important; padding-top: 18px; }
          .ds-about-item h3 { font-size: 1.5rem !important; line-height: 1.22 !important; letter-spacing: -0.012em; }
          .ds-about-item p { font-size: 0.95rem !important; line-height: 1.7 !important; }
        }

        /* Wide monitors: a fourth column rather than three very wide ones. */
        @media (min-width: 1500px) {
          .ds-grid { grid-template-columns: repeat(4, 1fr); }
        }
      `}</style>

      {/* Header */}
      <header ref={head} className="ds-head" style={{ background: C.navy, borderBottom: `3px solid ${C.amber}` }}>
        <div className="ds-shell ds-head-pad" style={{ padding: "16px 20px", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <div onClick={goToday} style={{ cursor: "pointer" }} role="link" tabIndex={0} onKeyDown={onActivate(goToday)}>
              <div style={{ fontSize: "clamp(1.2rem,3.5vw,1.5rem)", fontWeight: 700, color: "#fff", fontFamily: "Georgia, serif", letterSpacing: "-0.01em", lineHeight: 1 }}>
                Daily <span style={{ color: C.amber }}>Scéal</span>
                {/* Claims the name as a brand; free, and needs no registration. */}
                <sup style={{ fontSize: "0.4em", fontFamily: "system-ui, sans-serif", fontWeight: 400, color: "rgba(255,255,255,0.45)", marginLeft: 2, verticalAlign: "super" }}>™</sup>
              </div>
            </div>
            <DayMenu days={todayDate && !isExport ? recentDays(todayDate) : []} today={todayDate}
              current={onOther ? viewDay : todayDate} label={todayFmt} onPick={pickDay} />
          </div>
          <div className="ds-tagline" style={{ fontFamily: "system-ui, sans-serif", fontSize: "0.7rem", color: C.amber, letterSpacing: "0.03em" }}>Cad é an scéal?</div>
        </div>
      </header>

      {/* Content */}
      <main className={`ds-shell${view === "reading" ? " ds-shell-read" : ""}`} style={{ padding: "0 20px 120px" }}>
        <div style={{ background: isExport ? "transparent" : C.card, borderLeft: isExport ? "none" : `1px solid ${C.border}`, borderRight: isExport ? "none" : `1px solid ${C.border}`, borderBottom: isExport ? "none" : `1px solid ${C.border}`, borderRadius: "0 0 12px 12px", padding: "0 20px", minHeight: 400 }}>
          {isExport && <ExportView stories={todayOnly} />}
          {!isExport && view === "feed" && (
            <>
              <SectionBar sections={sections} active={section} onSelect={moveToSection} />
              <div key={`${viewDay || "today"}/${section}`} {...swipeHandlers}
                className={slideFrom ? `ds-slide ds-in-${slideFrom}` : "ds-slide"}
                onAnimationEnd={e => { if (e.target === e.currentTarget) setSlideFrom(null); }}>
              <FeedView stories={shown} loading={dayLoading} onStoryClick={openStory} sectionLabel={sectionLabel} sectionId={section} spares={daySpares} highlights={section === "inniu"} intro={section === "inniu" && !onOther && rememberedLevel() === null} avoidLeadId={section === "inniu" ? null : inniuLeadId} />
              </div>
            </>
          )}
          {!isExport && view === "reading" && activeStory && (
            <div style={{ paddingTop: 20 }}>
              <ReadingView key={`${activeStory.addrDay || ""}/${activeStory.addrN || activeStory.id}`}
                story={activeStory} onBack={backToFeed} backLabel={sectionLabel || "Nuacht"} startLevel={openLevel} onLevel={levelChanged} />
            </div>
          )}
          {!isExport && view === "opening" && <Spinner />}
          {!isExport && view === "game" && <GameView onStories={() => { setSection("inniu"); setView("feed"); window.scrollTo(0, 0); }} />}
          {!isExport && view === "about" && (
            <div style={{ paddingTop: 28 }}>
              <AboutView />
            </div>
          )}
        </div>
      </main>

      {/* Bottom nav */}
      <nav style={{ position: "fixed", bottom: 0, left: 0, right: 0, background: "rgba(255,255,255,0.96)", borderTop: `1px solid ${C.border}`, backdropFilter: "blur(12px)", WebkitBackdropFilter: "blur(12px)", zIndex: 100 }}>
        <div className="ds-nav" style={{ maxWidth: 640, margin: "0 auto", display: "grid", gridTemplateColumns: "1fr 1fr 1fr" }}>
          {[
            { id: "feed", label: "Nuacht", icon: NAV_ICONS.feed },
            { id: "game", label: "Bearnaí", icon: NAV_ICONS.game },
            { id: "about", label: "Faoi", icon: NAV_ICONS.about },
          ].map(tab => {
            const active = view === tab.id || (tab.id === "feed" && (view === "reading" || view === "opening"));
            return (
            <button key={tab.id} onClick={() => {
                if (tab.id === "feed" && view === "feed") { setViewDay(null); pickSection("inniu"); }
                setView(tab.id);
                window.scrollTo(0, 0);
              }}
              style={{ background: "none", border: "none", padding: "11px 0 9px", cursor: "pointer", display: "flex", flexDirection: "column", alignItems: "center", gap: 3, position: "relative" }}
            >
              {active && <span style={{ position: "absolute", top: 0, left: "20%", right: "20%", height: 2, background: C.navy, borderRadius: "0 0 2px 2px" }} />}
              <span className="ds-nav-icon" aria-hidden="true" style={{ display: "flex", color: C.navy }}>{tab.icon}</span>
              <span className="ds-nav-label" style={{ fontFamily: "system-ui, sans-serif", fontSize: "0.6rem", fontWeight: 700, letterSpacing: "0.07em", textTransform: "uppercase", color: C.amber }}>{tab.label}</span>
            </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
