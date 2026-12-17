# Daily Scéal website

Joe runs Daily Scéal (dailysceal.com): yesterday's Irish news with Irish words woven in at three levels, plus Bearnaí, a daily word game. These notes are for Claude, wherever it runs.

## How Joe works
- Joe isn't technical. Write plain English, keep it short, and say what you did.
- Once a plan is agreed, carry it through. A small fix that follows these rules: do it, then say so. Don't end with "want me to...?".
- Pushing to main needs no asking. Always `git pull --rebase` first, as Joe and the daily bots commit too.
- Joe types every password, token and sign-in himself. Never read or print secrets.
- Nothing goes to the App Store or Google Play without Joe's say.

## Copy rules (app, website, captions, commit messages and replies to Joe)
- No em dashes.
- Use 💚, never the Irish flag, in copy you write. But no code may filter or block flags.
- "as Gaeilge" with a capital G.
- As few words as possible: no filler, no apologies in advance, no lists of what the app doesn't do. State positives plainly.
- Irish tab names are short single words.
- Add no analytics, tracking, accounts or payment links.

## This repo
- React and Vite; most of the site is `src/App.jsx`. GitHub Pages deploys every push to main (`.github/workflows/deploy.yml`).
- Stories arrive about 08:38 Dublin time each morning from `.github/workflows/daily.yml`, which cron-job.org starts.
- Never edit `scripts/overrides.json`: it's Joe's own word list. Reading it is fine.
- Town and village names as Gaeilge come from Logainm: `scripts/places-logainm.json`, rebuilt by running the "Logainm places" workflow (its key is the LOGAINM_API_KEY secret). `scripts/places.json` wins; names to leave out go in `TOWN_SKIP` (`scripts/lib/dict.js`). Keep the Logainm credit in Faoi (website and app): its licence is CC BY 4.0.
- Joe sometimes edits files on GitHub himself. Never overwrite his changes.
- Faoi, the news tabs and Bearnaí have their own pages (dailysceal.com/faoi, /eire), made at build by `scripts/pages.mjs`. Stories and earlier days stay on # (/#story/2026-12-17/3), so the site doesn't grow a page a story.
- Before pushing: `npm test` and `npm run build`.
- Bearnaí is `src/Game.jsx` and `src/gameText.js`. The shared score is three lines: the score and day, the ☘️/❌ row, then the link on its own line (the iPhone and Android apps match). The link is the score's own page, dailysceal.com/bearnai/11011 (1 right, 0 wrong). Its 32 preview pages and pictures in `public/bearnai/` come from `scripts/bearnai-cards.mjs`, which needs Chrome on a Mac.
