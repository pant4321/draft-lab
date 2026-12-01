import { CURRENT_GAME_PATH, readCurrentGame } from '../../../shared/current-game';
import { isRecord } from '../domain/types';
import type { Roster } from '../domain/types';
import { isLiveSite } from './site-location';

export function currentGameEndpoint(page: URL) {
  if (page.protocol === 'http:' && page.hostname === '127.0.0.1')
    return `http://127.0.0.1:8787${CURRENT_GAME_PATH}`;
  if (isLiveSite(page) && import.meta.env.VITE_CURRENT_GAME_API === 'https://api.draftedge.website')
    return `https://api.draftedge.website${CURRENT_GAME_PATH}`;
  return null;
}

export function requestWorkerCurrentGame(
  endpoint: string,
  riotId: string,
  platform: string,
  signal: AbortSignal,
) {
  return fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ riotId, platform }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    redirect: 'error',
  });
}

export async function readCurrentGameResponse(response: Response, roster?: Roster) {
  const result: unknown = await response.json();
  if (response.ok) {
    if (!roster) return readCurrentGame(result);
    if (!isRecord(result) || !Array.isArray(result.bans) || result.bans.length > 10 ||
        !result.bans.every((key) => typeof key === 'string' && /^[a-z0-9]{1,32}$/i.test(key))) return null;
    const ids = new Map([...roster.values()].map(({ key, id }) => [key.toLowerCase(), id]));
    const monkeyKing = ids.get('monkeyking');
    if (monkeyKing !== undefined) ids.set('wukong', monkeyKing);
    const bans = [...new Set(result.bans.flatMap((key: string) => {
      const id = ids.get(key.toLowerCase());
      return id === undefined ? [] : [id];
    }))];
    return readCurrentGame({ ...result, bans });
  }
  const code = isRecord(result) ? result.code : null;
  switch (code) {
    case 'invalid_lookup':
      throw Error('Enter a full Riot ID in the format Name#TAG and choose the League server.');
    case 'account_not_found':
      throw Error('Riot ID not found. Check the spelling, tag, and server.');
    case 'no_current_game':
      throw Error('No current draft is available for that player. Check the server and try again once the match has started.');
    case 'rate_limited':
      throw Error('Too many searches. Wait a moment and try again.');
    default:
      return null;
  }
}
