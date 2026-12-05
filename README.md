# DraftEdge

A free, open-source League of Legends draft assistant that scores champion synergy, lane and cross-role matchups, blindability, and champion-pool coverage.

[Open DraftEdge](https://draftedge.website/) · [Download Windows Companion](https://github.com/pant4321/draft-lab/releases) · [Privacy](https://draftedge.website/privacy.html) · [Terms of Service](https://draftedge.website/terms.html)

## Features

- **Draft Edge & Team Draft Edge** rank candidate picks and full five-player lineups using sample-adjusted teammate synergy and enemy matchups, with optional base win-rate weighting.
- **Blindability** scores counterpick safety (`0–100`) against the enemy roles still open on the board and updates as opponents lock in.
- **Your pool** saves preferred champions per role, checks coverage against open enemy roles, and lists up to five **Suggested bans for your pool** for uncovered threats.
- **Build recommendations** show Ranked Solo/Duo runes, summoner spells, ability order, and items for the revealed enemy draft, with **Draft pick** and **Draft option** badges showing matchup sample sizes.
- **Current game** looks up an active Summoner's Rift match by Riot ID (`Name#TAG`) and server so you can import its picks and bans or swap sides to review either draft.
- **Windows Companion (optional)** connects locally to the League client during champion select to sync revealed picks, bans, and hovers, and writes selected runes and summoner spells to a temporary League rune page when you click **Apply**. See [companion/README.md](companion/README.md).

## Game integrity

DraftEdge is built for pre-game drafting and stays within Riot Games' developer policies:

- Uses static, pre-game aggregated statistics with no in-game coaching, cooldown trackers, or jungle timers.
- Reads only revealed champion-select picks, bans, and teammate hovers. Enemy roles are estimated from public role pick rates rather than hidden lobby data.
- Connects to the League client over local HTTPS endpoints only, reads no process memory, and applies runes or spells only when you click **Apply**.
- Free to use with no ads or paid features.
- Uses Riot Data Dragon for champion and item metadata and artwork, with active-game lookup (`spectator-v5`) supported via the Cloudflare Worker.

## Scores and data

- **Draft edge:** sample-adjusted synergy and counter contributions (`games / (games + 1,000)`) weighted by role multipliers in **Settings**. **Include base WR** adds win rate above 50%.
- **Team draft edge:** compares both teams' synergy pairs and all cross-team matchups from each side's perspective.
- **Blindability:** `0–100` counterpick-safety percentile within your role across open enemy roles.
- **Rank and patch filters:** switch between **All ranks** and **Emerald+** snapshots, or exclude individual patches under **Settings → Patches**.

See [Scoring reference](docs/scoring.md), [Build recommendation approach](docs/build-recommendation-approach.md), [Data collection and updates](docs/data.md), and the [live dataset index](https://draftedge.website/data/datasets.json).

## Run locally

Requires Node 24+ and Python 3.10+, plus access to the private dataset submodule for full snapshots.

```sh
git submodule update --init -- dist/data
npm ci
npm run dev
```

Open [http://127.0.0.1:8765/](http://127.0.0.1:8765/). Vite serves the React frontend in `web/` with the same staged public data used in production.

- `web/src/domain/` holds draft state, scoring, blindability, and pool analysis.
- `web/src/services/` holds dataset loading, browser storage, analytics, and companion/worker adapters.
- `companion/` holds the optional Windows PySide6 companion app and local bridge ([companion/README.md](companion/README.md)).
- `worker/` holds the Cloudflare Worker for Riot `spectator-v5` Current Game lookups ([worker/README.md](worker/README.md)).

## Check and publish

```sh
npm run typecheck
npm test
python -m unittest discover -s companion/tests
python -m unittest discover -s tests/python
(cd dist/data && python -m unittest discover -s tests)
npx playwright install chromium
npm run build
npm run test:e2e
```

Pushes to `main` check out the pinned datasets, run these checks, and deploy `build/pages` to GitHub Pages (`draftedge.website`). See [AGENTS.md](AGENTS.md) for repository rules.

When updating the website icon, refresh the `v` query for `favicon.ico` in HTML files and for `assets/draft-lab-mark.png` in the React header using the first 12 SHA-256 characters of each binary file.

## License

DraftEdge's original source code is licensed under the [GNU Affero General Public License v3.0](LICENSE) (`AGPL-3.0-only`). Third-party assets and dependencies retain their own terms.

DraftEdge isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc.
