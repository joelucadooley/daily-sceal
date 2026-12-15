// English for the Irish labels around the site: the section tabs, the gold
// category labels and Focal an lae. Shown in small grey type beside them.
// The same list as the apps (Glossary.swift, Model.kt). Places the gold label
// is sharpened to (helpers.js sharpLabel) take their English from places.json.

export const GLOSS_PAIRS = [
  // Section tabs and days
  ["Inniu", "Today"], ["Inné", "Yesterday"],
  ["Dé Domhnaigh", "Sunday"], ["Dé Luain", "Monday"], ["Dé Máirt", "Tuesday"],
  ["Dé Céadaoin", "Wednesday"], ["Déardaoin", "Thursday"], ["Dé hAoine", "Friday"],
  ["Dé Sathairn", "Saturday"],
  ["Éire", "Ireland"], ["Spórt", "Sport"], ["Domhan", "World"], ["Eile", "Other"],
  ["Nuacht", "News"], ["Spórt eile", "Other sport"],
  ["Focal an lae", "Word of the day"],
  // Story categories (scripts/categories.js) and regions (helpers.js)
  ["Aimsir", "Weather"], ["An Afraic", "Africa"], ["An Áise", "Asia"],
  ["An Eoraip", "Europe"], ["An Meánoirthear", "Middle East"], ["An Mhumhain", "Munster"],
  ["An Úcráin", "Ukraine"], ["Ardteist", "Leaving Cert"], ["Athrú Aeráide", "Climate change"],
  ["Baile Átha Cliath", "Dublin"], ["Béal Feirste", "Belfast"], ["Bia", "Food"],
  ["Camógaíocht", "Camogie"], ["Ceol", "Music"], ["CLG", "GAA"], ["Coireacht", "Crime"],
  ["Comhshaol", "Environment"], ["Connachta", "Connacht"], ["Cúirt", "Courts"],
  ["Cultúr", "Culture"], ["Dornálaíocht", "Boxing"], ["Eacnamaíocht", "Economy"],
  ["Ealaíon", "Arts"], ["Eolaíocht", "Science"], ["Galf", "Golf"], ["Gnó", "Business"],
  ["Intleacht Shaorga", "AI"], ["Iomáint", "Hurling"], ["Laighin", "Leinster"],
  ["Leabhair", "Books"], ["Leadóg", "Tennis"], ["Liathróid Láimhe", "Handball"],
  ["Lúthchleasaíocht", "Athletics"], ["Meiriceá", "America"], ["Oideachas", "Education"],
  ["Peil", "Football"], ["Polaitíocht", "Politics"], ["Rásaíocht", "Racing"],
  ["Rothaíocht", "Cycling"], ["Rugbaí", "Rugby"], ["Sacar", "Soccer"], ["Saol", "Lifestyle"],
  ["Scannáin", "Films"], ["Siamsaíocht", "Entertainment"], ["Sláinte", "Health"],
  ["Snúcar", "Snooker"], ["Taisteal", "Travel"], ["Teicneolaíocht", "Technology"],
  ["Teilifís", "Television"], ["Tithíocht", "Housing"], ["Toghchán", "Election"],
  ["Tuaisceart Éireann", "Northern Ireland"], ["Ulaidh", "Ulster"],
];

const titleCase = s => s.replace(/(^|\s)[a-z]/g, c => c.toUpperCase());

/** A lookup from an Irish label to its English, or null (places: scripts/places.json). */
export function glossFinder(places) {
  const map = new Map();
  for (const [en, ga] of Object.entries(places || {})) {
    if (typeof ga === "string" && ga && !map.has(ga.toLowerCase())) map.set(ga.toLowerCase(), titleCase(en));
  }
  // The hand-written list wins over a place of the same name.
  for (const [ga, en] of GLOSS_PAIRS) map.set(ga.toLowerCase(), en);
  // A place spelt the same in both (Laois, Mayo) needs no English after it.
  return irish => {
    const k = String(irish || "").trim().toLowerCase();
    const en = map.get(k);
    return en && en.toLowerCase() !== k ? en : null;
  };
}
