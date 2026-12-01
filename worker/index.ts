import { CURRENT_GAME_PATH, LEAGUE_SERVERS, parseRiotId, readCurrentGame } from '../shared/current-game';
import { isChampionId, isRecord } from '../web/src/domain/types';

type Environment = {
  RIOT_API_KEY?: string;
  LOCAL_PREVIEW?: string;
  LOOKUP_LIMIT: { limit(input: { key: string }): Promise<{ success: boolean }> };
};

const siteOrigins = new Set(['https://draftedge.website', 'https://pant4321.github.io']);
const draftQueues = new Set([400, 420, 440]);
const maxBodyBytes = 1024;
const retryUntil = new Map<string, number>();

async function readLookup(request: Request): Promise<unknown> {
  if (request.headers.get('Content-Type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  try {
    const bytes = new Uint8Array(maxBodyBytes);
    let length = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (length + value.byteLength > bytes.length) {
        void reader.cancel().catch(() => {});
        return null;
      }
      bytes.set(value, length);
      length += value.byteLength;
    }
    return JSON.parse(new TextDecoder().decode(bytes.subarray(0, length))) as unknown;
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

function retrySeconds(header: string | null) {
  return header && /^\d{1,5}$/.test(header) ? Number(header) : 60;
}

async function riotRequest(route: string, path: string, token: string) {
  const retryIn = Math.ceil(((retryUntil.get(route) ?? 0) - Date.now()) / 1000);
  if (retryIn > 0)
    return new Response(null, { status: 429, headers: { 'Retry-After': String(retryIn) } });

  const response = await fetch(`https://${route}.api.riotgames.com${path}`, {
    headers: { 'X-Riot-Token': token, Accept: 'application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(4500),
  });
  if (response.status === 429) {
    const deadline = Date.now() + retrySeconds(response.headers.get('Retry-After')) * 1000;
    retryUntil.set(route, Math.max(deadline, retryUntil.get(route) ?? 0));
  }
  return response;
}

function projectGame(game: unknown, puuid: string) {
  if (!isRecord(game) || game.mapId !== 11 || typeof game.gameQueueConfigId !== 'number' ||
      !draftQueues.has(game.gameQueueConfigId) || !Array.isArray(game.participants)) return null;

  // Riot omits the PUUID of an anonymous participant. Only use its explicit match.
  const players = game.participants.filter(isRecord);
  const player = players.find((entry) => entry.puuid === puuid);
  if (!player || (player.teamId !== 100 && player.teamId !== 200)) return null;
  const enemyTeam = player.teamId === 100 ? 200 : 100;
  const champions = (teamId: number) => players.filter((entry) => entry.teamId === teamId)
    .map((entry) => entry.championId);
  const bans = Array.isArray(game.bannedChampions)
    ? [...new Set(game.bannedChampions.filter(isRecord).map((ban) => ban.championId).filter(isChampionId))]
    : [];
  return readCurrentGame({
    focus: player.championId,
    allies: champions(player.teamId),
    enemies: champions(enemyTeam),
    bans,
  });
}

export default {
  async fetch(request: Request, environment: Environment): Promise<Response> {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin') ?? '';
    const preview = environment.LOCAL_PREVIEW === 'true' && origin === 'http://127.0.0.1:8765';
    const headers = new Headers({ 'Cache-Control': 'no-store', Vary: 'Origin' });
    const respond = (data: object, status = 200) => Response.json(data, { status, headers });
    const error = (code: string, status: number) => respond({ code }, status);
    const rateLimited = (retry: string | null) => {
      headers.set('Retry-After', String(retrySeconds(retry)));
      return error('rate_limited', 429);
    };

    if (!siteOrigins.has(origin) && !preview) return error('origin_denied', 403);
    headers.set('Access-Control-Allow-Origin', origin);
    if (url.pathname !== CURRENT_GAME_PATH || url.search) return error('not_found', 404);
    if (request.method === 'OPTIONS') {
      headers.set('Access-Control-Allow-Methods', 'POST');
      headers.set('Access-Control-Allow-Headers', 'Content-Type');
      return new Response(null, { status: 204, headers });
    }
    if (request.method !== 'POST') return error('method_not_allowed', 405);

    const token = environment.RIOT_API_KEY?.trim();
    if (!token) return error('unavailable', 503);
    try {
      const limit = await environment.LOOKUP_LIMIT.limit({
        key: request.headers.get('CF-Connecting-IP') ?? 'local',
      });
      if (!limit.success) return rateLimited(null);

      const body = await readLookup(request);
      if (!isRecord(body) || typeof body.riotId !== 'string') return error('invalid_lookup', 400);
      const id = parseRiotId(body.riotId);
      const server = LEAGUE_SERVERS.find(([platform]) => platform === body.platform);
      if (!id || !server) return error('invalid_lookup', 400);
      const [platform, accountRegion] = server;
      const riotId = id.map(encodeURIComponent).join('/');

      const account = await riotRequest(accountRegion, `/riot/account/v1/accounts/by-riot-id/${riotId}`, token);
      if (account.status === 404) return error('account_not_found', 404);
      if (account.status === 429) return rateLimited(account.headers.get('Retry-After'));
      if (!account.ok) return error('unavailable', 502);
      const owner: unknown = await account.json();
      if (!isRecord(owner) || typeof owner.puuid !== 'string' || !/^[\w-]{78}$/.test(owner.puuid))
        return error('unavailable', 502);

      const match = await riotRequest(platform, `/lol/spectator/v5/active-games/by-summoner/${owner.puuid}`, token);
      if (match.status === 404) return error('no_current_game', 404);
      if (match.status === 429) return rateLimited(match.headers.get('Retry-After'));
      if (!match.ok) return error('unavailable', 502);
      const game = projectGame(await match.json(), owner.puuid);
      return game ? respond(game) : error('no_current_game', 404);
    } catch {
      return error('unavailable', 502);
    }
  },
};
