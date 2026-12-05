# DraftEdge

A free, open-source League of Legends draft assistant that scores champion synergy, lane and cross-role matchups, dynamic blindability, and champion-pool coverage.

[Open DraftEdge](https://draftedge.website/) · [Download Windows Companion](https://github.com/pant4321/draft-lab/releases) · [Privacy](https://draftedge.website/privacy.html) · [Terms of Service](https://draftedge.website/terms.html)

## Features

- **Draft Edge & Team Draft Edge:** Ranks candidate picks by sample-adjusted teammate synergy and enemy counter matchups across all five roles, with optional base win-rate weighting and full team-vs-team comparison.
- **Dynamic Blindability:** Scores counterpick safety (`0–100`) against the enemy roles still open on the board using noise-corrected matchup spreads, updating live as opponents lock in.
- **Pool Builder & Full-Draft Pool Analysis:** Save your champion pool per role, inspect pool-wide coverage against every open enemy threat, and surface **Suggested bans for your pool** targeting uncovered high-impact threats.
- **Draft-Aware Builds:** Opens Ranked Solo/Duo runes, summoner spells, ability order, and item recommendations tailored to the revealed enemy lineup, with **Draft pick** / **Draft option** badges showing matchup sample support.
- **Current Game Lookup:** Search an active Summoner's Rift match by Riot ID (`Name#TAG`) and server, import its picks and bans onto the draft board, or swap sides to review the draft from either perspective.
- **Windows Companion (Optional):** Connects locally to the League client during champion select to sync revealed picks, bans, and hovers automatically, and applies selected runes and summoner spells to a temporary League rune page in one click. See [companion/README.md](companion/README.md).

## Riot Games Policy & Game Integrity

DraftEdge is designed to comply with Riot Games' Developer Policies and League of Legends Game Integrity standards:

- **Pre-game & draft phase only:** Recommendations use static, pre-game aggregated statistics. DraftEdge does not provide real-time in-game coaching, enemy cooldown trackers, jungle timers, or dynamic mid-game prescriptions.
- **No hidden information:** Only publicly revealed champion-select picks, bans, and teammate hovers are read. Enemy roles are estimated from public role-distribution statistics—never hidden lobby data.
- **No client memory reading or automation:** The optional Windows companion uses local HTTPS client endpoints only, never reads process memory, and only imports runes/spells on explicit user click (**Apply**).
- **100% free & ad-free:** DraftEdge is completely free to use with no in-client or in-game advertisements, no gambling/betting, and no pay-to-win features.
- **Official Riot API transition:** DraftEdge uses Riot Data Dragon for champion/item metadata and artwork, and is transitioning its ranked match statistics, player search, and active-game lookups (`league-v4`, `match-v5`, `account-v1`, `spectator-v5`) to Riot's official APIs upon Production key approval.

## Scores and Data

- **Draft edge:** Sample-adjusted synergy and counter contributions (`games / (games + 1,000)`) weighted by role multipliers in **Settings**. Optional **Include base WR** adds win rate above 50%.
- **Team draft edge:** Compares both teams' synergy pairs and all cross-team matchups from each side's perspective.
- **Blindability:** Dynamic `0–100` counterpick-safety percentile within your role across remaining open enemy roles, assuming deliberate counterpicking from an enemy pool.
- **Rank & patch filters:** Switch between **All ranks** and **Emerald+** snapshots, or toggle individual patches in **Settings → Patches**.

See [Scoring reference](docs/scoring.md), [Build recommendation approach](docs/build-recommendation-approach.md), [Data collection and updates](docs/data.md), and the [live dataset index](https://draftedge.website/data/datasets.json).

## Run Locally

Requires Node 24+ and Python 3.10+ (plus access to the private dataset submodule for full snapshots).

```sh
git submodule update --init -- dist/data
npm ci
npm run dev
```

Open [http://127.0.0.1:8765/](http://127.0.0.1:8765/). Vite serves the React frontend in `web/` with the same staged public data used in production.

- `web/src/domain/`: Draft state, scoring, blindability, and pool analysis.
- `web/src/services/`: Dataset loading, browser storage, analytics, and companion/worker adapters.
- `companion/`: Optional Windows PySide6 companion app and local bridge ([companion/README.md](companion/README.md)).
- `worker/`: Cloudflare Worker for Riot `spectator-v5` Current Game lookups ([worker/README.md](worker/README.md)).

## Check and Publish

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

## License & Legal

DraftEdge's original source code is licensed under the [GNU Affero General Public License v3.0](LICENSE) (`AGPL-3.0-only`). Third-party assets and dependencies retain their own terms.

DraftEdge isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc.
