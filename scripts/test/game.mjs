// The daily game (scripts/game.js). No network: the checked post is passed in.
//
//   node scripts/test/game.mjs
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { makeGame, split, choose, isSad, listed, storyPieces, QUESTIONS, archiveGame } from "../game.js";
import { buildDecks, DECKS } from "../decks.js";
import { shareText, shareMessage, scoreLink, beforeGap, praise } from "../../src/gameText.js";
import { existsSync, readFileSync, readdirSync } from "node:fs";

let failed = 0, passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; } catch (err) { failed++; console.log(`FAIL ${name}\n     ${err.message}`); }
}

const dir = mkdtempSync(join(tmpdir(), "sceal-game-"));
mkdirSync(join(dir, "archive"));
const words = ["bád|boat", "teach|house", "madra|dog", "cat|cat", "crann|tree", "abhainn|river", "sliabh|mountain", "bóthar|road",
  "scoil|school", "leabhar|book", "ceol|music", "aimsir|weather", "bia|food", "uisce|water", "airgead|money", "carr|car"].map(p => { const [ga, en] = p.split("|"); return { ga, en }; });
writeFileSync(join(dir, "focail.json"), JSON.stringify({ words }));
writeFileSync(join(dir, "places.json"), JSON.stringify({ galway: "Gaillimh" }));
const autoText = "The [[bád|boat]] left. A [[teach|house]] fell. The [[madra|dog]] ran. The [[crann|tree]] grew. The [[abhainn|river]] rose. The [[sliabh|mountain]] stood.";
writeFileSync(join(dir, "archive", "2026-11-19.json"), JSON.stringify({ stories: [
  { title: "Man dies in crash", categoryIr: "Nuacht", levels: { 25: autoText } },
  { title: "A quiet day", link: "https://rte.ie/q", categoryIr: "Nuacht", levels: { 25: autoText.replace("[[crann|tree]]", "[[crann|branch]]") } },
] }));

const post = {
  title: "Fans wait for the game", link: "https://rte.ie/g", categoryIr: "Cultúr",
  headline: "[[Lucht leanúna|Fans]] wait in [[Gaillimh|Galway]]",
  text: "The [[scoil|school]] opened. The [[leabhar|book]] sold out and the [[ceol|music]] played. The [[aimsir|weather]] held. Free [[bia|food]] and [[uisce|water]] were given out.",
};
const opts = extra => ({ dataDir: dir, ...extra });

await test("the checked post comes first: five words, story order, no places", async () => {
  const g = await makeGame("2026-11-20", opts({ fetchPost: async from => (from === "2026-11-19" ? post : null) }));
  assert.equal(g.source, "post");
  assert.equal(g.from, "2026-11-19");
  assert.equal(g.questions.length, QUESTIONS);
  assert.deepEqual(g.questions.map(q => q.irish), ["Lucht leanúna", "scoil", "leabhar", "aimsir", "bia"]);
  for (const q of g.questions) {
    assert.equal(q.options.length, 4);
    assert.ok(q.options.includes(q.irish));
    assert.equal(new Set(q.options.map(o => o.toLowerCase())).size, 4);
  }
});

await test("options match the answer's capital, and no option is another answer", async () => {
  const g = await makeGame("2026-11-20", opts({ fetchPost: async () => post }));
  assert.ok(g.questions[0].options.every(o => /^\p{Lu}/u.test(o)));
  const answers = new Set(g.questions.map(q => q.irish.toLowerCase()));
  for (const q of g.questions) for (const o of q.options) if (o !== q.irish) assert.ok(!answers.has(o.toLowerCase()), o);
});

await test("the same game wherever and whenever it is built", async () => {
  const a = await makeGame("2026-11-20", opts({ fetchPost: async () => post }));
  const b = await makeGame("2026-11-20", opts({ fetchPost: async () => post }));
  assert.deepEqual(a, b);
});

await test("no checked post: yesterday's first story that isn't sad, checked words only", async () => {
  const g = await makeGame("2026-11-20", opts({ fetchPost: async () => null }));
  assert.equal(g.source, "auto");
  assert.equal(g.title, "A quiet day");
  assert.ok(!g.questions.some(q => q.english === "branch"), "a pair not in the dictionary is never asked");
});

await test("a sad checked post is skipped", async () => {
  const g = await makeGame("2026-11-20", opts({ fetchPost: async () => ({ ...post, title: "Boxer dies aged 31" }) }));
  assert.equal(g.source, "auto");
  assert.ok(isSad({ title: "Boxer dies aged 31", text: "" }));
});

await test("the gap sentence: other Irish in English, long sides cut", async () => {
  const s = "The [[scoil|school]] in the [[baile|town]] opened.";
  assert.deepEqual(split(s, s.indexOf("[[scoil")), { before: "The ", after: " in the town opened." });
  const long = "one two three four five six seven eight nine ten eleven twelve thirteen fourteen [[x|y]] end";
  assert.equal(split(long, long.indexOf("[[")).before, "…\u00A0three four five six seven eight nine ten eleven twelve thirteen fourteen ");
});

await test("choose: one per sentence first, then the rest", () => {
  const m = (irish, si, at = 0) => ({ irish, english: irish + "-en", si, at, sentence: "" });
  assert.deepEqual(choose([m("a", 0), m("b", 0, 5), m("c", 1), m("d", 2), m("e", 3), m("f", 4)], 5).map(x => x.irish), ["a", "c", "d", "e", "f"]);
  assert.deepEqual(choose([m("a", 0), m("b", 0, 5), m("c", 1)], 3).map(x => x.irish), ["a", "b", "c"]);
});

await test("word list form: a sentence-start capital comes off, names keep theirs", () => {
  const m = (sentence, irish, english) => ({ sentence, irish, english, at: sentence.indexOf("[[") });
  assert.deepEqual(listed(m("[[Imreoirí cluichí|Gamers]] wait", "Imreoirí cluichí", "Gamers"), []), { ga: "imreoirí cluichí", en: "gamers" });
  assert.deepEqual(listed(m("“[[Bád|Boat]] gone”", "Bád", "Boat"), []), { ga: "bád", en: "boat" });
  assert.deepEqual(listed(m("[[Sinn Féin|Sinn Féin]] won", "Sinn Féin", "Sinn Féin"), []), { ga: "Sinn Féin", en: "Sinn Féin" });
  assert.deepEqual(listed(m("[[AE|EU]] rules", "AE", "EU"), []), { ga: "AE", en: "EU" });
  assert.deepEqual(listed(m("[[Rialtas|Government]] acts", "Rialtas", "Government"), [{ ga: "Rialtas", en: "Government" }]), { ga: "Rialtas", en: "Government" });
  assert.deepEqual(listed(m("The [[Rialtas|Government]] acts", "Rialtas", "Government"), []), { ga: "Rialtas", en: "Government" });
});

await test("the story: headline and text to the last gap, gaps as question numbers", () => {
  const headline = "[[Bád|Boat]] sinks";
  const text = "The [[teach|house]] and the [[madra|dog]] ran. A [[crann|tree]] fell. Nothing more.";
  const picked = [{ si: 0, at: 0 }, { si: 1, at: text.indexOf("[[madra") }, { si: 2, at: 2 }];
  assert.deepEqual(storyPieces(headline, text, picked), [
    [0, " sinks"],
    ["The house and the ", 1, " ran. A ", 2, " fell."],
  ]);
  // No headline: the first sentence is number 0.
  assert.deepEqual(storyPieces("", "A [[crann|tree]] fell. The [[bád|boat]] left.", [{ si: 0, at: 2 }]), [["A ", 0, " fell."]]);
});

await test("share text: score, a shamrock or cross each, the link", () => {
  assert.equal(shareText([true, true, false, true, true], "2026-11-20"), "Bearnaí 4/5 · 20 Samhain\n☘️☘️❌☘️☘️\nhttps://dailysceal.com/bearnai/11011");
  assert.equal(shareText([true, true, true, true, true], "2027-01-03"), "Bearnaí 5/5 · 3 Eanáir\n☘️☘️☘️☘️☘️\nhttps://dailysceal.com/bearnai/11111");
  assert.equal(shareText([false, true, false, true, true]), "Bearnaí 3/5\n❌☘️❌☘️☘️\nhttps://dailysceal.com/bearnai/01011");
});

await test("share: the message and the link go as two items", () => {
  const r = [true, true, false, true, true];
  assert.equal(shareMessage(r, "2026-11-20"), "Bearnaí 4/5 · 20 Samhain\n☘️☘️❌☘️☘️");
  assert.ok(!shareMessage(r).includes("http"), "no link in the message");
  assert.equal(shareText(r, "2026-11-20"), `${shareMessage(r, "2026-11-20")}\n${scoreLink(r)}`, "Copy gives both");
});

await test("a score page shows its own picture; a missing or made-up score, the plain game", () => {
  const page = p => readFileSync(new URL(`../../public/${p}`, import.meta.url), "utf-8");
  assert.match(page("bearnai/10110.html"), /og:image" content="https:\/\/dailysceal\.com\/bearnai\/10110\.png"/);
  for (const p of ["bearnai.html", "bearnai/index.html", "404.html"]) {
    assert.match(page(p), /og:image" content="https:\/\/dailysceal\.com\/og-bearnai\.png/, `${p}: the white boxes`);
  }
  // The not-found page opens the game for /bearnai/...; anything else goes to
  // the main page with the path after a # (helpers.js routeFor finds the page).
  const go = page("404.html").match(/location\.replace\((.+)\);<\/script>/)[1];
  const where = path => new Function("location", `return ${go}`)({ pathname: path });
  assert.equal(where("/bearnai/abc"), "/#bearnai");
  assert.equal(where("/bearnai/1101"), "/#bearnai");
  assert.equal(where("/Bearnai/xyz"), "/#bearnai");
  assert.equal(where("/no-such-page"), "/#no-such-page");
  assert.equal(where("/bearnaix"), "/#bearnaix");
  assert.equal(where("/Faoi"), "/#Faoi");
});

await test("every score link has its page and picture", () => {
  assert.equal(scoreLink([true, false]), "https://dailysceal.com/bearnai");
  for (let n = 0; n < 32; n++) {
    const results = [...n.toString(2).padStart(5, "0")].map(c => c === "1");
    const r = scoreLink(results).split("/").pop();
    for (const ext of ["html", "png"]) assert.ok(existsSync(new URL(`../../public/bearnai/${r}.${ext}`, import.meta.url)), `${r}.${ext}`);
  }
});

await test("praise: the Irish word over the score", () => {
  assert.deepEqual([5, 4, 3, 2, 1, 0].map(n => praise(n, 5)), ["Foirfe!", "Ar fheabhas!", "Go maith!", "Ní holc!", "Lean ort!", "Lean ort!"]);
  assert.equal(praise(8, 10), "Ar fheabhas!");
});

await test("a or an before the gap: a(n) until answered, then agreeing", () => {
  assert.equal(beforeGap("He bought a ", null), "He bought a(n) ");
  assert.equal(beforeGap("He bought an ", "teach"), "He bought a ");
  assert.equal(beforeGap("He bought a ", "abhainn"), "He bought an ");
  assert.equal(beforeGap("An ", null), "A(n) ");
  assert.equal(beforeGap("The banana ", null), "The banana ");
});

await test("each day's game is kept, and the index lists every day newest first", () => {
  const out = mkdtempSync(join(tmpdir(), "sceal-games-"));
  const g = d => ({ date: d, title: `Game ${d}`, questions: [] });
  archiveGame(g("2026-11-20"), out);
  archiveGame(g("2026-11-22"), out);
  archiveGame(g("2026-11-21"), out);
  const idx = archiveGame({ ...g("2026-11-22"), title: "Rebuilt" }, out);   // a second run that day replaces it
  assert.deepEqual(idx.map(e => e.date), ["2026-11-22", "2026-11-21", "2026-11-20"]);
  assert.equal(idx[0].title, "Rebuilt");
  assert.equal(JSON.parse(readFileSync(join(out, "2026-11-22.json"), "utf-8")).title, "Rebuilt");
});

await test("the published games: every one is in the index and playable", () => {
  const dir = new URL("../../public/data/games/", import.meta.url);
  const files = readdirSync(dir).filter(f => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).map(f => f.slice(0, 10)).sort().reverse();
  const index = JSON.parse(readFileSync(new URL("index.json", dir), "utf-8"));
  assert.deepEqual(index.map(e => e.date), files, "index and files agree, newest first");
  for (const d of files) {
    const game = JSON.parse(readFileSync(new URL(`${d}.json`, dir), "utf-8"));
    assert.equal(game.date, d, `${d}: date`);
    assert.ok(game.questions.length >= 3, `${d}: questions`);
    for (const q of game.questions) assert.ok(q.irish && q.options.includes(q.irish), `${d}: ${q.irish} is one of its tiles`);
    assert.equal(index.find(e => e.date === d).title, game.title, `${d}: title`);
  }
  // Today's game is the newest kept one.
  const today = JSON.parse(readFileSync(new URL("../../public/data/game.json", import.meta.url), "utf-8"));
  assert.ok(files.includes(today.date), "game.json is kept");
});

await test("topic folders: each section's own checked words, with a real sentence", () => {
  const story = (section, text, title = "A story") => ({ section, title, levels: { 50: text } });
  const day = (...stories) => ({ stories });
  const days = [];
  for (let i = 0; i < 4; i++) days.push(day(
    story("sport", `The [[bainisteoir|manager]] named the [[foireann|team]] for the [[cluiche ceannais|final]] this [[bliain|year]].`, "Final team"),
    story("sport", `Two [[imreoirí|players]] and a [[imreoir|player]] trained in [[Corcaigh|Cork]].`),
    story("eire", `The [[aire|minister]] spoke about [[pá|pay]] this [[bliain|year]].`),
    story("domhan", `The [[toghchán|election]] is next [[bliain|year]], said the [[uachtarán|president]].`),
    story("eile", `The [[ceol|music]] [[féile|festival]] opens this [[bliain|year]].`),
    story("sport", `The [[bainisteoir|manager]] was [[killed|killed]] in a crash.`),   // sad: left out
    story("sport", `A [[focal|unchecked]] word.`),
  ));
  const checked = new Set(["bainisteoir|manager", "foireann|team", "cluiche ceannais|final", "bliain|year", "imreoirí|players",
    "imreoir|player", "corcaigh|cork", "aire|minister", "pá|pay", "toghchán|election", "uachtarán|president", "ceol|music", "féile|festival"]);
  const decks = buildDecks(days, { checked, placeNames: new Set(["cork", "corcaigh"]) });
  assert.deepEqual(decks.map(d => d.id), DECKS.map(d => d.id));
  const sport = decks.find(d => d.id === "sport").words;
  const en = sport.map(w => w.en);
  assert.ok(en.includes("manager") && en.includes("final") && en.includes("team"), en.join(", "));
  assert.ok(!en.includes("year"), "year is used everywhere, so it isn't Spórt's");
  assert.ok(!en.includes("cork"), "places are left out");
  assert.ok(!en.includes("unchecked"), "only checked words");
  assert.equal(en.filter(e => e.startsWith("player")).length, 1, "player and players are one word");
  const manager = sport.find(w => w.en === "manager");
  assert.equal(manager.context, "The manager named the team for the final this year.");
  assert.equal(manager.title, "Final team");
  assert.deepEqual(decks.find(d => d.id === "domhan").words.map(w => w.en).sort(), ["election", "president"]);
});

await test("the published topic folders: four, each full of checked words", () => {
  const decks = JSON.parse(readFileSync(new URL("../../public/data/decks.json", import.meta.url), "utf-8"));
  const focail = JSON.parse(readFileSync(new URL("../../public/data/focail.json", import.meta.url), "utf-8"));
  const checked = new Set(focail.words.map(w => `${w.ga}|${w.en}`.toLowerCase()));
  assert.deepEqual(decks.decks.map(d => d.id), DECKS.map(d => d.id));
  for (const d of decks.decks) {
    assert.ok(d.words.length >= 8, `${d.label}: ${d.words.length} words`);
    for (const w of d.words) {
      assert.ok(checked.has(`${w.ga}|${w.en}`.toLowerCase()), `${d.label}: ${w.ga} is checked`);
      assert.ok(w.context.toLowerCase().includes(w.en.toLowerCase()), `${d.label}: ${w.en} is in its sentence`);
    }
  }
});

console.log(`game: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
