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
  show("categories (/features)", await get("/features"), 6000);
  show("counties", await get("/counties"), 1500);
  const navan = await get("", { Query: "Navan" });
  show("Query=Navan, without Results", { ...navan, Results: undefined }, 1500);
  show("Query=Navan, first result", (navan.Results || navan.results || [])[0], 5000);
  show("Query=An Uaimh, totals", await get("", { Query: "An Uaimh", PerPage: 1 }), 2500);
}

if (process.argv.includes("--probe")) {
  await probe();
} else {
  console.error("Only --probe so far.");
  process.exit(1);
}
