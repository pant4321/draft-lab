import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../worker/index.ts';

const site = 'https://draftedge.website';
const endpoint = 'https://api.draftedge.website/v1/current-game';
const puuid = 'P'.repeat(78);
const lookup = { riotId: 'Éclair One#EUW', platform: 'euw1' };

function request({ origin = site, url = endpoint, method = 'POST', body = lookup } = {}) {
  return new Request(url, {
    method,
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: method === 'POST' ? JSON.stringify(body) : undefined,
  });
}

function payload() {
  return {
    mapId: 11,
    gameQueueConfigId: 420,
    gameId: 456789,
    observers: { encryptionKey: 'SPECTATE' },
    participants: Array.from({ length: 10 }, (_, index) => ({
      teamId: index < 5 ? 100 : 200,
      championId: index + 1,
      puuid: index === 6 ? puuid : null,
      perks: { perkIds: [123] },
    })),
    bannedChampions: [{ championId: 111 }, { championId: -1 }, { championId: 111 }, { championId: 112 }],
  };
}

describe('Current game Worker', () => {
  let upstream, bindings;

  beforeEach(() => {
    upstream = vi.fn();
    vi.stubGlobal('fetch', upstream);
    bindings = { RIOT_API_KEY: 'example-key', LOOKUP_LIMIT: { limit: vi.fn().mockResolvedValue({ success: true }) } };
  });

  afterEach(() => vi.unstubAllGlobals());

  it('looks up Riot ID and projects the selected player’s draft without identifiers', async () => {
    upstream.mockResolvedValueOnce(Response.json({ puuid })).mockResolvedValueOnce(Response.json(payload()));
    const result = await worker.fetch(request(), bindings);
    expect(result.status).toBe(200);
    expect(result.headers.get('Access-Control-Allow-Origin')).toBe(site);
    expect(result.headers.get('Cache-Control')).toBe('no-store');
    expect(await result.json()).toEqual({
      focus: 7, allies: [6, 7, 8, 9, 10], enemies: [1, 2, 3, 4, 5], bans: [111, 112],
    });
    expect(upstream.mock.calls.map(([url]) => url)).toEqual([
      'https://europe.api.riotgames.com/riot/account/v1/accounts/by-riot-id/%C3%89clair%20One/EUW',
      `https://euw1.api.riotgames.com/lol/spectator/v5/active-games/by-summoner/${puuid}`,
    ]);
    for (const [, init] of upstream.mock.calls) {
      expect(init.headers['X-Riot-Token']).toBe(bindings.RIOT_API_KEY);
      expect(init.redirect).toBe('error');
    }
  });

  it.each(['anonymous', 'custom', 'incomplete'])('keeps %s drafts unavailable', async (mode) => {
    const game = payload();
    if (mode === 'anonymous') game.participants[6].puuid = null;
    if (mode === 'custom') game.gameQueueConfigId = 0;
    if (mode === 'incomplete') game.participants.pop();
    upstream.mockResolvedValueOnce(Response.json({ puuid })).mockResolvedValueOnce(Response.json(game));
    const result = await worker.fetch(request(), bindings);
    expect(result.status).toBe(404);
    expect(await result.json()).toEqual({ code: 'no_current_game' });
    expect(upstream).toHaveBeenCalledTimes(2);
  });

  it('does not turn a user-supplied host or oversized request into a Riot API call', async () => {
    for (const body of [
      { ...lookup, platform: 'euw1.attacker.example' },
      { ...lookup, riotId: 'Name#../Other' },
      { ...lookup, padding: 'x'.repeat(1024) },
    ]) {
      const result = await worker.fetch(request({ body }), bindings);
      expect(result.status).toBe(400);
    }
    expect(upstream).not.toHaveBeenCalled();
  });

  it('allows local browser development only against a local Worker', async () => {
    const origin = 'http://127.0.0.1:8765';
    const denied = await worker.fetch(request({ origin, method: 'OPTIONS' }), bindings);
    expect(denied.status).toBe(403);
    expect(denied.headers.has('Access-Control-Allow-Origin')).toBe(false);
    const preview = await worker.fetch(request({ origin, method: 'OPTIONS' }), { ...bindings, LOCAL_PREVIEW: 'true' });
    expect(preview.status).toBe(204);
    expect(preview.headers.get('Access-Control-Allow-Origin')).toBe(origin);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('honors local limits and Riot retry information', async () => {
    bindings.LOOKUP_LIMIT.limit.mockResolvedValueOnce({ success: false });
    const limited = await worker.fetch(request(), bindings);
    expect(limited.status).toBe(429);
    expect(upstream).not.toHaveBeenCalled();

    upstream.mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': '13' } }));
    const askNa = () => request({ body: { riotId: 'Example#NA1', platform: 'na1' } });
    const throttled = await worker.fetch(askNa(), bindings);
    expect(throttled.status).toBe(429);
    expect(throttled.headers.get('Retry-After')).toBe('13');
    expect((await worker.fetch(askNa(), bindings)).status).toBe(429);
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it('distinguishes an unknown Riot ID, a player without a current game, and missing configuration', async () => {
    upstream.mockResolvedValueOnce(new Response(null, { status: 404 }));
    expect(await (await worker.fetch(request(), bindings)).json()).toEqual({ code: 'account_not_found' });
    upstream.mockResolvedValueOnce(Response.json({ puuid })).mockResolvedValueOnce(new Response(null, { status: 404 }));
    expect(await (await worker.fetch(request(), bindings)).json()).toEqual({ code: 'no_current_game' });
    const offline = await worker.fetch(request(), { ...bindings, RIOT_API_KEY: undefined });
    expect(offline.status).toBe(503);
    expect(upstream).toHaveBeenCalledTimes(3);
  });

  it('routes Oceania accounts through Account-V1’s Asia cluster and matches through OC1', async () => {
    upstream.mockResolvedValueOnce(Response.json({ puuid })).mockResolvedValueOnce(new Response(null, { status: 404 }));
    await worker.fetch(request({ body: { riotId: 'Example#OCE', platform: 'oc1' } }), bindings);
    expect(upstream.mock.calls.map(([url]) => new URL(url).hostname)).toEqual([
      'asia.api.riotgames.com', 'oc1.api.riotgames.com',
    ]);
  });
});
