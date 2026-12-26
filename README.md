# Owned on Steam

A userscript that tells you which games you already own on Steam while you
browse Humble Bundle, GOG, Fanatical or Green Man Gaming — before you buy one
twice. It can also save your Humble library, keys and expiry dates included, as a
spreadsheet.

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Dependencies: none](https://img.shields.io/badge/dependencies-none-brightgreen)
![Build step: none](https://img.shields.io/badge/build%20step-none-brightgreen)

![Owned games badged across the Humble store grid](screenshot-1.png)

**No Steam API key. No profile URL. Nothing to edit in the source.**

---

## Install

1. Install a userscript manager — [Violentmonkey](https://violentmonkey.github.io/)
   or [Tampermonkey](https://www.tampermonkey.net/).
2. [**Install the script**](https://raw.githubusercontent.com/ibrahim-mousa/game-ownership-checker/master/owned-on-steam.user.js)
   — your manager will offer to install it and keep it updated.
3. Make sure you are **signed in to Steam** in the same browser.
4. Open [humblebundle.com/store](https://www.humblebundle.com/store),
   [gog.com](https://www.gog.com/en/games),
   [fanatical.com](https://www.fanatical.com/en/all-games) or
   [greenmangaming.com](https://www.greenmangaming.com/) and click
   **Connect Steam** in the bottom-right corner. Connecting once covers all four
   stores.

<img src="screenshot-2.png" alt="The Steam library panel, showing games found and last sync time" width="360">

### Display options

The panel offers one setting with three states:

| Mode | Owned games |
| --- | --- |
| **Normal** | badged, otherwise untouched |
| **Dimmed** | faded and desaturated; hover to restore |
| **Hidden** | removed from the page |

![Owned games dimmed on the Humble store, with the display-mode control in the panel](screenshot-3.png)

**Hidden only ever hides a certain match** — an appid, exact title or alias.
Inferred matches (*Base game owned*) are dimmed instead, because hiding one
would silently remove a game you may not actually own, leaving nothing on the
page to notice the mistake. A wrong badge is visible and correctable; a wrongly
hidden card is neither. Hiding would also leave empty spaces in the rotating
banners on GOG's home page and in the sliders on Fanatical and Green Man Gaming,
so owned games are dimmed there too.

### Download your Humble library

Open [your library on Humble](https://www.humblebundle.com/home/library), click
**Download library** in the bottom-right corner, then **Download CSV**. The file
opens in Excel, Google Sheets or LibreOffice, with one row per key:

| Column | What it says |
| --- | --- |
| **Status** | *Not revealed*, *Revealed*, *Expired*, *Gifted*, *Preorder*, *Out of stock*, … *Redeemed* means it went straight to a linked account, such as Epic, so there is no key. |
| **Key** | the key, once you have revealed it on Humble |
| **Expires** | reveal the key before this date, if Humble gives one |
| **Already on Steam** | *Yes*, *No*, or *Base game* if you own another edition; blank until you connect Steam |

The other columns are the game, its bundle, the platform and a link to its page.
Books and other downloads are in there too. Humble only knows that a key was
revealed, not whether you used it: *Revealed* but not on Steam may be a key you
forgot. If Excel puts everything in one column, open the file with *Data → From
Text/CSV* instead.

- **It never reveals a key.** It only reads the list, because revealing can cost
  you a refund or the chance to gift the key.
- **It saves what the page lists.** Search for something first and you get just
  that. For everything, clear the search and turn on *Show redeemed* under
  *Sort & Filter*.
- **Keep the file private:** anyone who has it can use your unused keys. The script
  puts them in the file and nowhere else.
- **Big libraries are fine.** The script asks Humble for the list the way its own
  page does, but for 800 items at a time instead of 50, so 6,000 items take 10 to 20
  requests instead of 120. It sends at most one a second, and settles for fewer items
  at a time if Humble refuses. Keep the tab open until it is done.

Your Steam library is cached locally and refreshed automatically once a day.

**Updates are automatic.** Your userscript manager polls the script and installs
new versions. The panel also shows a one-line notice when a newer version is
available, in case auto-update is off or hasn't run yet.

---

## Why no API key?

Your library is read through the Steam session already in your browser. The
userscript manager's `GM_xmlhttpRequest` sends your Steam cookies, so the
request is made **as you**:

| Endpoint | Gives us |
| --- | --- |
| `steamcommunity.com/my/games?tab=all` | your library, from the data inside the page |
| `api.steampowered.com/…/GetOwnedGames` | the same list, if the page carries a web API token (Steam had dropped it by December 2026) |
| `store.steampowered.com/dynamicstore/userdata/` | owned appids (optional supplement) |

This means **private libraries work** — you do not have to make your game
details public. The only requirement is being signed in to Steam.

Nothing is uploaded anywhere. Your library is stored by your userscript manager
and only ever compared against titles on the page.

---

## How matching works

Stores and Steam rarely spell a title the same way, so matches are tried in
descending order of confidence:

| # | Tier | Badge | Example |
| --- | --- | --- | --- |
| 1 | **Steam appid** | Owned on Steam | appid `292030` on both sides |
| 2 | **Exact normalised title** | Owned on Steam | `The Witcher® 3: Wild Hunt` |
| 3 | **Alias** — curated by hand | Owned on Steam | see [`ALIASES`](owned-on-steam.user.js) |
| 4 | **Edition suffix** | depends on direction | `Borderlands 2` ↔ `Borderlands 2 GOTY` |
| — | No match | *no badge* | |

**There is no fuzzy matching.** The matcher only does what it can justify from
the text; anything normalisation cannot bridge belongs in `ALIASES`, where a
human has checked it. You can review an alias — you cannot easily review a
heuristic. A missing badge is a much better failure than a wrong one.

Normalising strips `™ ® © ℠`, accents, apostrophes and punctuation, expands `&`,
converts multi-letter roman numerals (`VI` → `6`), ignores spacing differences
(Steam's `HunterX` is Humble's `Hunter X`), and removes trailing edition names. A bare qualifier is only stripped when unambiguous (`GOTY`,
`Remastered`, `Digital Deluxe`); otherwise the word *Edition* must actually be present — which is
what stops `Persona 5 Royal` collapsing to `Persona 5`, and `Portal Reloaded`
to `Portal`.

<details>
<summary>Why edition matches are directional</summary>

- **Your Steam name has the edition suffix, the store's doesn't** — you own a
  superset, and an edition always contains the base game. Badged as owned.
  This is the common case, because Steam renames base apps outright: appid
  `292030` is titled `The Witcher 3: Wild Hunt - Complete Edition` for everyone
  who bought it in 2015.
- **The store's listing has the edition suffix, your Steam name doesn't** — you own
  less than what is on sale. Badged as *Base game owned*, with a dashed border.

Steam is inconsistent here and you cannot tell from the name alone:
`Borderlands 2` (`49520`) and `Borderlands 2 Game of the Year` (`32848`) are
separate apps, while `The Witcher 3 … Complete Edition` is the same app renamed.

Demos, open betas and playtests are excluded from your library before matching —
`GetOwnedGames` includes played free games, so having tried the
`Street Fighter 6 Open Beta` would otherwise badge `Street Fighter 6` as owned.
The filter is deliberately specific: a bare `/beta|alpha/` would discard real
games such as `Alpha Protocol`.

</details>

Hover any badge to see which Steam title it matched and why.

---

## Contributing

Contributions are welcome — especially aliases and selector fixes, which are a
small edit to one file.

The code lives in `src/` and is built into `owned-on-steam.user.js`, the one file
people install. Don't edit that file by hand: the next build overwrites it.

[mise](https://mise.jdx.dev/getting-started.html) gets the right versions of Node
and pnpm, which are set in `mise.toml`. On Ubuntu and Debian, first run
`sudo apt install libatomic1`, because Node needs it.

```bash
mise install    # once: Node and pnpm
pnpm install    # once: Rollup, which builds the script
pnpm dev        # rebuilds on every save
pnpm test       # builds, then runs every test
```

If `pnpm` isn't found or is another version, [turn mise on in your
terminal](https://mise.jdx.dev/getting-started.html#activate-mise), or put
`mise exec --` in front of the command.

To try a change, install the built file in your userscript manager. Violentmonkey
can [reinstall it each time you save](https://violentmonkey.github.io/posts/how-to-edit-scripts-with-your-favorite-editor).

### Where things are

```text
src/
  header.txt              name, version, permissions
  main.js                 start-up
  config.js               addresses, storage keys, timings
  state.js                shared state; changing it redraws the panel
  settings.js             Normal / Dimmed / Hidden
  actions.js              refresh, disconnect, download
  library-csv.js          turns your Humble library into a CSV file
  browser.js              storage and web requests, through the userscript manager
  update-check.js         tells you when a newer version is out
  console.js              steamowned.diagnose() and friends
  steam/
    library.js            fetches and saves the library
    games-page.js         reads every layout of Steam's games page
    connection-test.js    the test, its verdict and the GitHub report
  matching/
    aliases.js            hand-checked title fixes: start here for a wrong match
    titles.js             turns two stores' spellings into one comparable key
    match.js              the tiers: appid, exact, alias, edition
  stores/
    index.js              the list of stores, and what they share
    humble.js             Humble's selectors: start here for a broken page
    humble-library.js     asks Humble for the list on its library page
    gog.js                GOG's selectors: the same
    fanatical.js          Fanatical's selectors: the same
    greenmangaming.js     Green Man Gaming's selectors: the same
  page/
    scan.js               walks the page, again whenever it changes
    badge.js              builds and places the badge
  ui/
    panel.js              the panel
    styles.css            all styles
```

When something changes, call `setState()` and the panel redraws itself, so no
other file needs to know about the panel. The build fails if imports form a loop.

### Adding an alias

Aliases handle renamed, bundled and oddly-worded titles. They live in
[`src/matching/aliases.js`](src/matching/aliases.js). On the store's page, open
the browser console and run `steamowned.unmatched()`, then copy the `normalized`
column as your key.

Note that the name in your Steam **library** can differ from the name on the
Steam **store page** — `GetOwnedGames` reports app `534380` as
`Dying Light 2: Reloaded Edition`, while the store calls it
`Dying Light 2 Stay Human: Reloaded Edition`. Key the alias on what the *store
you are browsing* calls it. Take the appid from the Steam store URL
(`store.steampowered.com/app/945360/`):

```js
export const ALIASES = {
  'among us 4 pack': 945360,   // multi-copy pack; owning the game covers it
};
```

Values may be an appid (preferred, most precise) or a normalised Steam title.
Please include a comment saying why the entry is needed, and add a case to
[`test/matcher.test.js`](test/matcher.test.js).

### One name, two games

GOG sells the original *Resident Evil 2* under the very name Steam uses for the
remake. A name like that goes into `namesakes` in the store's own file, here
[`src/stores/gog.js`](src/stores/gog.js), with the appid of the game the store
means, or `null` if Steam doesn't have it. Only that app counts there, whatever
else has the same name.

An edition can mislead in the same way: *System Shock: Enhanced Edition* is the
game from 1994, while plain *System Shock* is the remake. Such an edition goes
into `NOT_AN_EDITION` in [`src/matching/titles.js`](src/matching/titles.js), for
all stores.

### Fixing a broken page

Stores change their markup regularly. Every DOM hook lives in the store's own file in
[`src/stores/`](src/stores), as an ordered list of candidate selectors, so fixing a page
usually means adding one selector. Run `steamowned.diagnose()` to see which selectors
match on the page you are looking at.

The library download has no selectors: it copies the request Humble's page sends for
its list and repeats that with other numbers in it. If Humble changes that request or
its answer, fix [`src/stores/humble-library.js`](src/stores/humble-library.js).

### Adding a store

1. Write `src/stores/<store>.js`: its address, what a link to a game looks like, the
   title on a game's page, and where the cards are. `gog.js` is a good example.
2. Add it to the list in [`src/stores/index.js`](src/stores/index.js).
3. Add its `@match` line to [`src/header.txt`](src/header.txt).
4. Copy a few of its real cards into [`test/panel.test.js`](test/panel.test.js).

### Releasing

1. Bump `@version` in [`src/header.txt`](src/header.txt).
2. Run `pnpm test`, which also rebuilds `owned-on-steam.user.js`.
3. Commit everything, **including the rebuilt file**, and push to `master`.

That's the whole process — userscript managers poll `@updateURL` and install the
new version.

Ship a change without bumping `@version` and nobody ever receives it, silently
and with no error anywhere. `test/meta.test.js` fails if any host the script
fetches is missing from `@connect`.

### Running the tests

```bash
pnpm test
```

The suites load the built file, so they test exactly what people install.

| Suite | Covers |
| --- | --- |
| [`meta.test.js`](test/meta.test.js) | release hygiene: version sync, update URLs, `@connect` coverage, grants |
| [`matcher.test.js`](test/matcher.test.js) | normalisation, tiers, aliases — and the false positives each guard exists to prevent |
| [`parser.test.js`](test/parser.test.js) | scraping Steam's profile page, every layout so far, and the failure modes that must not look like an empty library |
| [`library.test.js`](test/library.test.js) | the Humble library download: what each row says, refusals and incomplete lists, and keys staying in the file |
| [`panel.test.js`](test/panel.test.js) | the UI and the page selectors against a small DOM stub, including interaction bugs a syntax check cannot see |

The "must **not** match" cases are the important half. If you change
normalisation or add an alias, add a case there.

---

## Troubleshooting

Open the panel and click **Run connection test**. It probes one thing at a time
and explains the result in plain English.

When something needs reporting, the panel shows a **Report this on GitHub**
link that opens a pre-filled issue — script version, browser, every probe
result and the page structure. No copying tables by hand. Your Steam ID, profile
name and session are left out, because issues are public.

A `200` from Steam proves nothing on its own — signed out, Steam answers `200`
with a login page or an empty payload — so the test reads response *bodies*:
the `steamcommunity.com` row reports `signed in` or `SIGNED OUT`, and the games
row reports how many games were parsed.

| Symptom | Cause |
| --- | --- |
| Every row `blocked (status 0)` | The userscript manager is denying cross-origin access, or the extension's site access is limited |
| `SIGNED OUT` | Cookies are not reaching Steam — check you are signed in at steamcommunity.com |
| `markup not recognised` | Steam changed its page. The panel shows a **Report this on GitHub** link with the diagnostics already filled in |
| `xml feed (retired)` failing | **Expected.** Shown for reference only |

### Console helpers

The script exposes `steamowned` on the page. Userscript managers sandbox scripts
that use `@grant`, so depending on your browser this may not be reachable from
the console — the panel button always is.

| Command | Does |
| --- | --- |
| `steamowned.unmatched()` | page items that did **not** match, with their normalised forms |
| `steamowned.diagnose()` | which card selectors matched, and how many are products |
| `steamowned.badges()` | every badge in the page, and whether it actually renders |
| `steamowned.match('Some Title')` | tests one title against your library |
| `steamowned.debugAll()` | the connection test, with full response objects |
| `steamowned.sync()` / `steamowned.rescan()` / `steamowned.reset()` | force a refresh, re-badge, clear |

---

## Roadmap

- [x] **Phase 1 — Humble Bundle.** Zero-config connect, tiered matching,
      badges, display modes.
- [x] **Phase 2 — GOG.** Each store is now one entry, so a new one is a small
      file rather than a fork. One script covers every store: userscript storage
      is per-script, so separate scripts would mean syncing and storing your
      library once per store.
- [x] **Phase 3 — Fanatical.**
- [x] **Phase 4 — Green Man Gaming.**
- [ ] **Later** — resolving store titles to appids via Steam's keyless
      `storesearch` endpoint, which would make every match certain and retire
      most of `ALIASES`. Smarter caching. An optional API key for checking an
      account you are not signed in to.

The badge is *information*, not a warning — it says "you already own this on
Steam", and what you do with that is your business. That holds on GOG as much
as anywhere: plenty of people mean to buy a DRM-free copy of something they own
on Steam, and plenty of others simply forgot they owned it at all.

## License

[MIT](LICENSE) © Ibrahim Mousa
