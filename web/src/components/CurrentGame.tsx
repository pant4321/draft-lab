import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { LEAGUE_SERVERS, parseRiotId } from '../../../shared/current-game';
import type { CurrentGame } from '../../../shared/current-game';
import { ROLE_NAMES, scoreCandidate } from '../domain/draft-math';
import { assignTeamRoles } from '../domain/draft-roles';
import { ROLES, SIDES, isRole } from '../domain/types';
import type { Draft, Profiles, Role, Roster, Side, Slots } from '../domain/types';
import {
  addRecentSearch, readCurrentGameResponse, readRecentSearches, requestWorkerCurrentGame, writeRecentSearches,
} from '../services/current-game';
import type { CurrentGameSearch } from '../services/current-game';
import type { DatasetSelection } from '../services/datasets';
import { ContributionBreakdown } from './Breakdown';
import { Dialog, Portrait } from './shared';

function estimateRoles(ids: number[], roster: Roster): Slots {
  const unknown = ids.filter((id) => !roster.has(id));
  const { slots } = assignTeamRoles(ids.filter((id) => roster.has(id)), roster);
  for (const role of ROLES) if (slots[role] === null) slots[role] = unknown.shift() ?? null;
  return slots;
}

function Matchup({
  focus, draft, roster, selection,
}: {
  focus: number;
  draft: Draft;
  roster: Roster;
  selection: DatasetSelection;
}) {
  const { role } = draft;
  const [loaded, setLoaded] = useState<{
    role: Role;
    selection: DatasetSelection;
    profiles: Profiles | null;
  }>();
  useEffect(() => {
    let active = true;
    const receive = (profiles: Profiles | null) => {
      if (active) setLoaded({ role, selection, profiles });
    };
    void selection.role(role).then(receive, () => receive(null));
    return () => { active = false; };
  }, [role, selection]);

  if (loaded?.role !== role || loaded.selection !== selection)
    return <p role="status">Loading matchup analysis…</p>;
  const profile = loaded.profiles?.[focus];
  if (!profile) return <p role="status">Matchup data is unavailable for this champion and role.</p>;
  return (
    <section className="breakdown" aria-label="Matchup analysis">
      <ContributionBreakdown
        row={scoreCandidate(profile, draft)}
        roster={roster}
        includeStrength={false}
        profile={profile}
      />
    </section>
  );
}

function Review({ game, roster, selection, onImport }: {
  game: CurrentGame;
  roster: Roster;
  selection: DatasetSelection;
  onImport: (draft: Draft, focus: number) => void;
}) {
  const [teams, setTeams] = useState(() => ({
    allies: estimateRoles(game.allies, roster),
    enemies: estimateRoles(game.enemies, roster),
  }));
  const focusRole = ROLES.find((role) => teams.allies[role] === game.focus);
  const draft = focusRole ? {
    role: focusRole,
    allies: { ...teams.allies, [focusRole]: null },
    enemies: teams.enemies,
    bans: game.bans,
  } : null;

  function swap(side: Side, from: Role, to: Role) {
    setTeams((teams) => ({
      ...teams,
      [side]: { ...teams[side], [from]: teams[side][to], [to]: teams[side][from] },
    }));
  }

  return (
    <div className="current-game-review">
      <div className="current-game-review-actions">
        <p>Roles are estimated. Change a role to swap champions on that team.</p>
        {draft && (
          <button type="button" className="ghost" title="Replace the current draft with this match"
            onClick={() => onImport(draft, game.focus)}>
            Import match
          </button>
        )}
      </div>
      <div className="current-game-teams">
        {SIDES.map((side) => {
          const heading = side === 'allies' ? 'Player’s team' : 'Opposing team';
          return (
            <section key={side} aria-label={heading}>
              <h3>{heading}</h3>
              <ul>
                {ROLES.map((role) => {
                  const id = teams[side][role];
                  const champion = id === null ? undefined : roster.get(id);
                  const name = champion?.name ?? `Champion ${id}`;
                  return (
                    <li key={id ?? role} className={id === game.focus ? 'current-game-focus' : undefined}>
                      <Portrait champion={champion} />
                      <span>{name}{id === game.focus && <small>Searched player</small>}</span>
                      <select
                        aria-label={`${name} role`}
                        value={role}
                        onChange={(event) => {
                          const to = event.currentTarget.value;
                          if (isRole(to)) swap(side, role, to);
                        }}
                      >
                        {ROLES.map((position) => <option key={position} value={position}>{ROLE_NAMES[position]}</option>)}
                      </select>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>
      <section className="current-game-bans" aria-label="Current game bans">
        <h3>Bans</h3>
        {game.bans.length ? (
          <ul>
            {game.bans.map((id) => (
              <li key={id} className="ban-chip">
                <Portrait champion={roster.get(id)} />
                {roster.get(id)?.name ?? `Champion ${id}`}
              </li>
            ))}
          </ul>
        ) : <p>No bans reported</p>}
      </section>
      {draft && <Matchup focus={game.focus} draft={draft} roster={roster} selection={selection} />}
    </div>
  );
}

type LookupSource = 'companion' | 'worker';

export function CurrentGameDialog({ workerEndpoint, companionLookup, companionNeedsUpdate, openCompanion,
  open, close, roster, selection, onImport }: {
  workerEndpoint: string | null;
  companionLookup?: (riotId: string, platform: string, signal: AbortSignal) => Promise<Response>;
  companionNeedsUpdate: boolean;
  openCompanion: () => void;
  open: boolean;
  close: () => void;
  roster: Roster;
  selection: DatasetSelection;
  onImport: (draft: Draft, focus: number) => void;
}) {
  const [game, setGame] = useState<CurrentGame | null>(null);
  const [recentSearches, setRecentSearches] = useState(readRecentSearches);
  const [selectedSource, setSelectedSource] = useState<LookupSource | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const serverSelect = useRef<HTMLSelectElement>(null);
  const source = selectedSource ?? 'companion';
  const canSearch = Boolean(source === 'companion' ? companionLookup : workerEndpoint);

  useEffect(() => () => request.current?.abort(), []);

  function updateRecentSearches(next: CurrentGameSearch[]) {
    setRecentSearches(next);
    writeRecentSearches(next);
  }

  function repeatSearch({ riotId, platform }: CurrentGameSearch) {
    if (!input.current || !serverSelect.current || !form.current) return;
    input.current.value = riotId;
    serverSelect.current.value = platform;
    form.current.requestSubmit();
  }

  function closeDialog() {
    request.current?.abort();
    request.current = null;
    form.current?.reset();
    setLoading(false);
    setGame(null);
    setError('');
    setSelectedSource(null);
    close();
  }

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (request.current || !canSearch) return;
    const data = new FormData(event.currentTarget);
    const riotId = parseRiotId(String(data.get('riotId') ?? ''));
    if (!riotId) {
      setError('Enter a full Riot ID in the format Name#TAG.');
      input.current?.focus();
      return;
    }
    const query = riotId.join('#');
    const platform = String(data.get('platform'));
    updateRecentSearches(addRecentSearch(recentSearches, { riotId: query, platform }));
    const attempt = new AbortController();
    request.current = attempt;
    setSelectedSource(source);
    setError('');
    setGame(null);
    setLoading(true);
    try {
      const response = source === 'companion'
        ? await companionLookup?.(query, platform, attempt.signal)
        : workerEndpoint ? await requestWorkerCurrentGame(workerEndpoint, query, platform, attempt.signal) : undefined;
      const result = response && await readCurrentGameResponse(response, source === 'companion' ? roster : undefined);
      if (attempt.signal.aborted) return;
      if (!result) throw Error('Current game lookup is unavailable. Try again shortly.');
      if (input.current) input.current.value = '';
      setGame(result);
    } catch (error) {
      if (!attempt.signal.aborted)
        setError(error instanceof TypeError || error instanceof DOMException || error instanceof SyntaxError
          ? 'Current game lookup is unavailable. Try again shortly.'
          : error instanceof Error ? error.message : 'Current game lookup failed.');
    } finally {
      if (request.current === attempt) {
        request.current = null;
        setLoading(false);
      }
    }
  }

  return (
    <Dialog id="current-game-dialog" open={open} close={closeDialog} focus="#current-game-id" aria-labelledby="current-game-title">
      <div className="picker-head">
        <h2 id="current-game-title">Current game</h2>
        <button type="button" onClick={closeDialog} aria-label="Close current game">×</button>
      </div>
      {workerEndpoint ? (
        <label className="current-game-source">
          Lookup source
          <select value={source} disabled={loading} onChange={(event) => {
            setSelectedSource(event.currentTarget.value === 'companion' ? 'companion' : 'worker');
            setError('');
            setGame(null);
          }}>
            <option value="companion">Via Companion</option>
            <option value="worker">Riot API</option>
          </select>
        </label>
      ) : <p className="current-game-source-note">Via Companion</p>}
      {canSearch ? <form className="current-game-search" ref={form} onSubmit={search} aria-busy={loading}>
        <label>
          Riot ID
          <input id="current-game-id" name="riotId" ref={input} placeholder="Name#TAG" required
            maxLength={60} autoComplete="off" autoCapitalize="off" spellCheck={false} />
        </label>
        <label>
          League server
          <select name="platform" ref={serverSelect}>
            {LEAGUE_SERVERS.map(([server, , label]) => <option key={server} value={server}>{label}</option>)}
          </select>
        </label>
        <button type="submit" className="ghost" disabled={loading}>{loading ? 'Searching…' : 'Find game'}</button>
      </form>
      : <button type="button" className="ghost" onClick={() => {
          closeDialog();
          openCompanion();
        }}>
          {companionNeedsUpdate ? 'Update Companion' : 'Connect Companion'}
        </button>}
      {recentSearches.length > 0 && (
        <section className="current-game-recent" aria-labelledby="current-game-recent-title">
          <div className="current-game-recent-heading">
            <h3 id="current-game-recent-title">Recent searches</h3>
            <button type="button" className="ghost" onClick={() => {
              updateRecentSearches([]);
              input.current?.focus();
            }}>Clear recent searches</button>
          </div>
          <ul>
            {recentSearches.map((entry) => {
              const server = LEAGUE_SERVERS.find(([id]) => id === entry.platform)?.[2];
              return (
                <li key={`${entry.platform}/${entry.riotId}`}>
                  <button type="button" className="ghost" disabled={loading || !canSearch}
                    onClick={() => repeatSearch(entry)}>
                    {entry.riotId} <small>{server}</small>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {error && <p className="status" role="alert">{error}</p>}
      {game && <Review key={JSON.stringify(game)} game={game} roster={roster} selection={selection}
        onImport={(draft, focus) => {
          onImport(draft, focus);
          closeDialog();
        }} />}
    </Dialog>
  );
}
