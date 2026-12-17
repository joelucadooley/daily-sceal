// The official Irish names of Ireland's cities, towns and villages, from
// Logainm (logainm.ie), for scripts/places-logainm.json. The hand-made
// scripts/places.json always wins over these.
//
// Needs the LOGAINM_API_KEY secret, so it runs on GitHub:
// .github/workflows/logainm.yml. `--probe` only prints what the API sends
// back, to check its shape.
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

if (process.argv.includes("--probe")) {
  await probe();
} else {
  console.error("Only --probe so far.");
  process.exit(1);
}
