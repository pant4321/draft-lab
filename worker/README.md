# Current game lookup

The Worker resolves the Riot ID and League server submitted from the Current game dialog. It reads picks and bans from Riot’s Spectator API for active Summoner’s Rift Normal Draft, Ranked Solo/Duo, or Ranked Flex games. DraftEdge estimates lane assignments from its selected dataset and lets the user correct them in the review dialog.

The response contains champion IDs, with the searched player’s champion as the focus. The Worker requires Riot to identify that participant in the response and leaves anonymous lookups unavailable. It skips custom games and discards account identifiers and observer fields. The client sends the Riot ID in a POST body. The Worker disables response caching and observability and keeps a per-IP request limit. DraftEdge discards the review when the dialog closes.

## Local preview

1. Run `npm ci` and `npm run dev` from the repository root.
2. For a private API test, set `RIOT_API_KEY` in the ignored `worker/.dev.vars` file using a development key from the Riot Developer Portal. Keep this file local.
3. In a second terminal, run `npm run worker:dev`. The site runs at `http://127.0.0.1:8765` and the Worker at `http://127.0.0.1:8787`.
4. Open **Current game**, select **Riot API**, and enter the Riot ID and server for a supported match. Verify the lineup, bans, and role corrections.

`npm test` exercises the Worker with synthetic Riot responses. `npm run build` and `npm run test:e2e` check the browser flow without a Riot key or Cloudflare account.

## Public deployment

1. Get Riot approval for the public feature and a production API key for DraftEdge. Confirm the active-game availability in a private test before exposing the search.
2. Run `npx wrangler login`, then `npx wrangler secret put RIOT_API_KEY --config worker/wrangler.jsonc`. Enter the production key at the prompt.
3. Run `npm run worker:deploy`. Cloudflare attaches `api.draftedge.website` and issues its HTTPS certificate.
4. Verify that Current game works in the deployed Worker and accepts requests from the DraftEdge site. Set the GitHub repository variable `DRAFTEDGE_CURRENT_GAME_API` to `https://api.draftedge.website` and run the Pages deployment. The site then offers **Riot API** as an alternative to the default **Via Companion** lookup.
