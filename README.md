# Daily Scéal 📰

**Cad é an scéal? · Learn Irish through today's news**

**Live site:** [dailysceal.com](https://dailysceal.com) · **Instagram:** [@dailysceal](https://instagram.com/dailysceal)

[![Sponsor on GitHub](https://img.shields.io/badge/Sponsor%20on-GitHub-black?logo=github&style=for-the-badge)](https://github.com/joelucadooley)
[![Support me on Ko-fi](https://ko-fi.com/img/githubbutton_sm.svg)](https://ko-fi.com/joelucadooley)

Daily Scéal takes real news from RTÉ and lets you read it at whatever level of Irish you like. A slider moves the balance from mostly English at one end towards fully Irish at the other. Tap any blue word to see what it means.

---

## How it works

Each morning at 08:30 Irish time, a GitHub Action automatically:

1. Fetches the top stories from RTÉ News
2. Scrapes the full article text from each story page
3. Swaps words for Irish at the preset levels, from the word lists in `scripts/`. A word on none of the lists stays in English
4. Saves everything as a static `today.json` file
5. Deploys the updated site to GitHub Pages

The run is started by a scheduled job at [cron-job.org](https://cron-job.org) that POSTs to
`daily.yml`'s dispatches endpoint. GitHub's own scheduler queued the job for several hours,
so there is deliberately no `cron:` in the workflow.

To add a story the morning run did not pick (an older feature, say), run **Add a story**
from the Actions tab or the GitHub app and paste the RTÉ link. It reads and marks that one
page the same way and adds it to the end of today's stories, leaving the rest alone.

Every user gets the same pre-generated content. No AI calls per user, no ongoing cost.

## Levels

| Level | Irish | What gets translated |
|-------|-------|----------------------|
| Beginner | 10% | Key nouns only |
| Foundation | 25% | Nouns and verbs |
| Intermediate | 50% | Most content words |
| Advanced | 75% | Near-fluent |
| As Gaeilge | 100% | Full Irish (in development) |

Every Irish word comes from the lists in `scripts/`, and corrections go in `scripts/overrides.json`, which always wins. Full, accurate Irish at the **As Gaeilge** level requires specialist linguistic resources and is the next goal for the project; in the app it is shown as a locked preview.

## The method

The approach draws on the idea of comprehensible input: you absorb a language best when you can follow most of what you are reading but meet enough unfamiliar words to learn from. Each level is built around that.

## Sharing

Every page has its own address:

| Address | Page |
|---------|------|
| `dailysceal.com` (or `#inniu`) | Inniu |
| `#eire`, `#sport`, `#domhan`, `#eile` | The news tabs |
| `#bearnai` | Bearnaí |
| `#faoi` | Faoi |
| `#story/2026-11-22/3/25` | The third story in that day's file, at Foundation |

A story's level is 10, 25 or 50; leave it off to open at the reader's own level. Its number is its place in `today.json` or `archive/<date>.json`, not its place on the home page. Add a story puts new stories at the end, so numbers never move; rerunning the morning run would renumber that day.

The reading view can generate a 1080×1080 share card for any story at the chosen level, drawn with the Canvas API (no external libraries). A private export page at `/#export` generates a full Instagram carousel for the day: a cover slide, one card per story, and a closing slide.

## Tech stack

- [React](https://react.dev/) and [Vite](https://vitejs.dev/)
- [GitHub Actions](https://github.com/features/actions) for daily generation
- [GitHub Pages](https://pages.github.com/) for hosting
- [GoatCounter](https://www.goatcounter.com/) for privacy-friendly analytics
- News sourced from [RTÉ News](https://www.rte.ie/news/)

## Project structure

```
daily-sceal/
├── src/
│   ├── App.jsx          # Main React app (feed, reader, export, share cards)
│   └── main.jsx         # Entry point
├── scripts/
│   ├── generate.js      # Daily story generation script
│   ├── add-story.js     # Adds one RTÉ link to today's stories (Add a story workflow)
│   ├── overrides.json   # Curated english -> Irish dictionary, always first
│   ├── extra-words.json # Extra words; overrides win, never in focail.json
│   └── checked-words.json # Everyday news words, by how each is used in a sentence; after both
├── public/
│   ├── og-image.png     # Social preview image
│   └── data/
│       ├── today.json   # Generated daily, do not edit manually
│       └── archive/     # Dated copy of every day's stories
├── .github/
│   └── workflows/
│       ├── daily.yml    # Runs generate.js; triggered 08:30 from cron-job.org
│       ├── add-story.yml # Runs add-story.js with a link, from the Actions tab
│       └── deploy.yml   # Deploys to GitHub Pages on every push
├── index.html
├── vite.config.js
└── package.json
```

## Running locally

```bash
npm install
npm run dev
```

To generate fresh stories locally:

```bash
npm install @xmldom/xmldom
node scripts/generate.js
```

---

Created by [Joe Luca Dooley](https://github.com/joelucadooley) · Open source · Made with 💚 for the Irish language
