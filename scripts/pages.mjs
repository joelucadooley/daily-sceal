// The pages with their own address: /eire /sport /domhan /eile, /faoi and
// /bearnai. Each is a copy of the built site (dist/index.html), so it opens
// straight on that page (routeForLocation in src/helpers.js). /bearnai keeps
// the game's link preview from public/bearnai.html. Stories and earlier days
// stay on # (/#story/2026-11-22/3/25), so this list never grows.
// Also writes sitemap.xml, the list of pages for search engines.
// Runs after vite build: npm run build.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { routeForLocation, titleFor } from "../src/helpers.js";

const DIST = join(dirname(fileURLToPath(import.meta.url)), "..", "dist");
const SITE = "https://dailysceal.com";
// The news tabs other than Inniu, as SECTIONS in src/App.jsx.
const TABS = ["eire", "sport", "domhan", "eile"];

const site = readFileSync(join(DIST, "index.html"), "utf8");
const swap = (html, from, to) => {
  if (!html.includes(from)) throw new Error(`dist/index.html no longer has ${from}`);
  return html.split(from).join(to);
};

// A tab or Faoi: the site's own link preview, at its own address and with its own title.
for (const page of [...TABS, "faoi"]) {
  let html = swap(site, `<link rel="canonical" href="${SITE}/" />`, `<link rel="canonical" href="${SITE}/${page}" />`);
  html = swap(html, `<meta property="og:url" content="${SITE}/" />`, `<meta property="og:url" content="${SITE}/${page}" />`);
  html = swap(html, `<title>${titleFor()}</title>`, `<title>${titleFor(routeForLocation({ pathname: `/${page}` }, TABS))}</title>`);
  writeFileSync(join(DIST, `${page}.html`), html);
}

// Bearnaí: the site, with the title, description and link preview of
// public/bearnai.html (one tag a line in both).
const PREVIEW = /^\s*(<title>|<meta name="description"|<link rel="canonical"|<meta property="og:|<meta name="twitter:)/;
const game = readFileSync(join(DIST, "bearnai.html"), "utf8").split("\n").filter(l => PREVIEW.test(l));
if (game.length < 10) throw new Error("public/bearnai.html has lost its link preview");
const lines = site.split("\n");
const at = lines.findIndex(l => PREVIEW.test(l));
const kept = lines.filter(l => !PREVIEW.test(l));
kept.splice(at, 0, ...game);
const bearnai = kept.join("\n");
writeFileSync(join(DIST, "bearnai.html"), bearnai);
// In case /bearnai is ever sent on to /bearnai/.
mkdirSync(join(DIST, "bearnai"), { recursive: true });
writeFileSync(join(DIST, "bearnai", "index.html"), bearnai);

// The sitemap. The news and the game change every morning, so they carry the
// day of the stories; the rest carry no date. public/robots.txt points here.
const { date } = JSON.parse(readFileSync(join(DIST, "data", "today.json"), "utf8"));
const urls = [
  ...["", ...TABS, "bearnai"].map(page => `  <url><loc>${SITE}/${page}</loc><lastmod>${date}</lastmod></url>`),
  ...["faoi", "support.html", "privacy.html"].map(page => `  <url><loc>${SITE}/${page}</loc></url>`),
];
writeFileSync(join(DIST, "sitemap.xml"), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.join("\n")}
</urlset>
`);

console.log(`Pages: ${[...TABS, "faoi", "bearnai"].map(p => `/${p}`).join(" ")}`);
