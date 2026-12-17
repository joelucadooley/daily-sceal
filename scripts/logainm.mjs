// The official Irish names of Ireland's cities, towns and villages, from
// Logainm (logainm.ie), for scripts/places-logainm.json. The hand-made
// scripts/places.json always wins over these.
//
// Needs the LOGAINM_API_KEY secret, so it runs on GitHub:
// .github/workflows/logainm.yml. Each entry is english: [Irish, kind,
// county]. `--probe` only prints what the API sends back, to check its shape.
//
// Irish-language placename data by Logainm © Government of Ireland and
// licensed under CC BY 4.0.

import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const BASE = "https://www.logainm.ie/api/v1.0";
const KEY = process.env.LOGAINM_API_KEY;
const OUT = join(dirname(fileURLToPath(import.meta.url)), "places-logainm.json");

if (!KEY) {
  console.error("No LOGAINM_API_KEY.");
  process.exit(1);
}

async function get(path, params = {}) {
  const url = new URL(BASE + path);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
  const res = await fetch(url, { headers: { "X-Api-Key": KEY, Accept: "application/json" } });
  if (!res.ok) throw new Error(`${url.pathname}${url.search}: HTTP ${res.status}`);
  return res.json();
}

const show = (label, data, max = 4000) => {
  const s = JSON.stringify(data, null, 1);
  console.log(`\n=== ${label} (${s.length} chars) ===\n${s.slice(0, max)}`);
};

async function probe() {
  const list = data => (data.results || []).map(c => `${c.id} | ${c.nameEN} | ${c.count ?? ""}`).join("\n");
  console.log("\n=== categories (/features) ===\n" + list(await get("/features")));
  console.log("\n=== administrative units ===\n" + list(await get("/administrative-units")));
  for (const id of ["B", "CATH", "S", "SRB", "BG"]) {
    try {
      const d = await get("", { CategoryID: id, PerPage: 3 });
      const names = (d.results || []).map(p => (p.placenames || []).map(n => `${n.language}:${n.wording}`).join(" / "));
      console.log(`\n=== CategoryID=${id}: ${d.totalCount} ===\n${names.join("\n")}`);
    } catch (e) { console.log(`\n=== CategoryID=${id}: ${e.message}`); }
  }
  for (const q of ["Rush", "Allen", "Kinsale", "Swords"]) {
    const d = await get("", { Query: q });
    const rows = (d.results || []).map(p => {
      const ga = (p.placenames || []).find(n => n.language === "ga" && n.main)?.wording;
      const en = (p.placenames || []).find(n => n.language === "en" && n.main)?.wording;
      const cats = [...(p.categories || []).map(c => c.id), ...((p.cluster?.members) || []).map(m => m.category?.id)];
      const county = (p.includedIn || []).find(i => i.category?.id === "CON")?.nameEN;
      return `${en} = ${ga} [${[...new Set(cats)].join(",")}] ${county || ""}`;
    });
    console.log(`\n=== Query=${q}: ${d.totalCount} ===\n${rows.join("\n")}`);
  }
}

// Cities, towns, villages and other population centres, biggest first. A
// name two places share goes to the bigger one ("Newbridge" is the Kildare
// town); two of the same size with different Irish are left out.
const KINDS = ["CTH", "B", "SRB", "ID"];

async function build() {
  const rank = Object.fromEntries(KINDS.map((k, i) => [k, i]));
  const all = new Map();
  for (const kind of KINDS) {
    let page = 1, pages = 1, n = 0;
    do {
      const d = await get("", { CategoryID: kind, PerPage: 1000, Page: page });
      pages = d.totalPages || 1;
      for (const p of d.results || []) {
        const names = p.placenames || [];
        const pick = lang => (names.find(x => x.language === lang && x.main) || names.find(x => x.language === lang))?.wording?.trim();
        const en = pick("en"), ga = pick("ga");
        if (!en || !ga) continue;
        // Brackets, numbers, full stops and slashes would not match story text,
        // and a [ ] or | would break the [[Irish|English]] markers.
        if (/[()\d.,;/[\]|]/.test(en) || /[()\d,;/[\]|]/.test(ga)) continue;
        const key = en.replace(/’/g, "'").replace(/\s+/g, " ").toLowerCase();
        if (key === ga.toLowerCase()) continue;
        const county = (p.includedIn || []).find(i => i.category?.id === "CON")?.nameEN || "";
        if (!all.has(key)) all.set(key, []);
        all.get(key).push({ ga, kind, county });
        n++;
      }
      page++;
    } while (page <= pages);
    console.log(`${kind}: ${n} names`);
  }

  const out = [];
  const clashes = [];
  for (const [key, list] of [...all].sort(([a], [b]) => a.localeCompare(b))) {
    const best = Math.min(...list.map(x => rank[x.kind]));
    const top = list.filter(x => rank[x.kind] === best);
    if (new Set(top.map(x => x.ga)).size > 1) {
      clashes.push(`${key}: ${top.map(x => `${x.ga} (${x.county})`).join(", ")}`);
      continue;
    }
    const counties = [...new Set(top.map(x => x.county).filter(Boolean))].join("/");
    out.push([key, [top[0].ga, top[0].kind, counties]]);
  }
  // One place a line, so a change shows up plainly in the history.
  writeFileSync(OUT, "{\n" + out.map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(",\n") + "\n}\n");
  console.log(`\nWrote ${out.length} places. Left out ${clashes.length} names that two places share:\n${clashes.join("\n")}`);
}

if (process.argv.includes("--probe")) await probe();
else await build();
