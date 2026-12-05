import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { roleBlindability } from '../domain/blindability';
import { sortPickerChampions } from '../domain/draft-list';
import { ROLE_NAMES } from '../domain/draft-math';
import { analyzePool } from '../domain/pool-analysis';
import type { FullDraftCoverage } from '../domain/pool-analysis';
import { defaultMultipliers } from '../domain/draft-weights';
import { ROLES, SIDES } from '../domain/types';
import type { Role, Side } from '../domain/types';
import type { DraftLab } from '../useDraftLab';
import type { PickerTarget } from './DraftBoard';
import { Dialog, norm, Portrait, signed, tone } from './shared';

export function ChampionPicker({
  lab,
  target,
  close,
}: {
  lab: DraftLab;
  target: PickerTarget | null;
  close: () => void;
}) {
  const {
    state: { draft, roster },
    dispatch,
  } = lab;
  const [search, setSearch] = useState('');
  const searchBox = useRef<HTMLInputElement>(null);
  const position = target && 'side' in target ? target : null;
  const ban = target !== null && 'ban' in target;
  const role = position?.role ?? draft.role;
  const taken = new Set([
    ...Object.values(draft.allies),
    ...Object.values(draft.enemies),
  ]);
  if (position) taken.delete(draft[position.side][position.role]);
  const champions = useMemo(
    () => sortPickerChampions(roster.values(), role),
    [roster, role],
  );
  const visible = target
    ? champions.filter((champion) => norm(champion.name).includes(norm(search)))
    : [];
  function pick(id: number) {
    if (ban) {
      dispatch({ type: 'ban', id });
      searchBox.current?.focus();
    } else if (position) {
      dispatch({ type: 'pick', ...position, id });
      close();
    }
  }
  return (
    <Dialog
      id="champion-picker"
      open={target !== null}
      close={close}
      focus="#picker-search"
      aria-labelledby="picker-title"
    >
      <div className="picker-head">
        <h2 id="picker-title">
          {ban
            ? 'Choose bans'
            : position
              ? `Choose ${position.side === 'allies' ? 'allied' : 'enemy'} ${ROLE_NAMES[role]}`
              : 'Choose champion'}
        </h2>
        <button
          id="close-picker"
          aria-label="Close champion picker"
          onClick={close}
        >
          ×
        </button>
      </div>
      <input
        ref={searchBox}
        id="picker-search"
        type="search"
        placeholder="Search champions…"
        aria-label="Search champions"
        autoComplete="off"
        value={search}
        onChange={(event) => setSearch(event.currentTarget.value)}
      />
      <p id="picker-order" className="picker-order">
        Most played in {ROLE_NAMES[role]}
      </p>
      <div id="picker-list" className="picker-list">
        {visible.length ? (
          visible.map((champion) => {
            const banned = draft.bans.includes(champion.id);
            return (
              <button
                key={champion.id}
                className={'champ-option' + (banned ? ' banned' : '')}
                data-pick={champion.id}
                disabled={taken.has(champion.id) || (!ban && banned)}
                aria-label={
                  (ban ? (banned ? 'Unban ' : 'Ban ') : 'Pick ') + champion.name
                }
                onClick={() => pick(champion.id)}
              >
                <Portrait champion={champion} className="" />
                <span>{champion.name}</span>
              </button>
            );
          })
        ) : (
          <p>No champions found.</p>
        )}
      </div>
    </Dialog>
  );
}

function PoolRoleCoverage({ slots }: { slots: FullDraftCoverage['slots'] }) {
  return (
    <>
      <table>
        <thead><tr><th scope="col">Pairing</th><th scope="col">Covered</th><th scope="col">Data sampled</th></tr></thead>
        <tbody>
          {slots.map((slot) => (
            <tr key={`${slot.kind}:${slot.role}`}>
              <th scope="row">{slot.kind === 'enemy' ? 'Enemy' : 'Allied'} {ROLE_NAMES[slot.role]}</th>
              <td>
                {slot.coveredPercent === null ? 'Low data' : (
                  <span className="pool-role-coverage">
                    <span className="pool-role-track" aria-hidden="true">
                      <span style={{ width: `${slot.coveredPercent}%` }} />
                    </span>
                    <span>{slot.coveredPercent}%</span>
                  </span>
                )}
              </td>
              <td>{slot.measuredShare === null ? '—' : `${Math.round(slot.measuredShare * 100)}%`}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>A role needs data for at least five common picks and 80% of their pick share. The lane counts twice as much as any other pairing.</p>
    </>
  );
}

export function PoolPicker({
  lab,
  role,
  close,
}: {
  lab: DraftLab;
  role: Role | null;
  close: () => void;
}) {
  const {
    state: { pools, roster, draft },
    data,
    catalog,
    dispatch,
  } = lab;
  const activeRole = role ?? draft.role;
  const chosen = pools[activeRole];
  const hasPool = chosen.length > 0;
  const profiles = data?.profiles[activeRole];
  const [search, setSearch] = useState('');
  const [showFullDraft, setShowFullDraft] = useState(true);
  const [mobilePane, setMobilePane] = useState<'champions' | 'analysis' | null>(null);
  const pane = mobilePane ?? (hasPool ? 'analysis' : 'champions');
  const analysisHeading = useRef<HTMLHeadingElement>(null);
  const searchField = useRef<HTMLInputElement>(null);
  const poolBlind = useMemo(
    () =>
      role && profiles && catalog && hasPool
        ? roleBlindability(profiles, catalog.champions)
        : {},
    [role, profiles, catalog, hasPool],
  );
  const analysis = useMemo(
    () =>
      role && profiles && catalog && chosen.length
        ? analyzePool(activeRole, profiles, chosen, catalog.champions, poolBlind, { includeFullDraft: showFullDraft })
        : null,
    [role, activeRole, profiles, catalog, chosen, poolBlind, showFullDraft],
  );
  const fullDraft = analysis?.fullDraft;
  const coveredPercent = fullDraft ? fullDraft.coveredPercent : analysis?.coveredPercent;
  const additions = fullDraft?.recommendedAdditions ?? analysis?.recommendedAdditions ?? [];
  const gaps = fullDraft
    ? fullDraft.hardestPairings.map(({ hole, group }) => ({
        hole,
        label: group === 'Lane' ? 'Lane' : `${hole.kind === 'ally' ? 'Allied' : 'Enemy'} ${ROLE_NAMES[hole.role]}`,
        answer: hole.kind === 'ally' ? 'Best with' : 'Best answer',
      }))
    : (analysis?.uncoveredHoles.slice(0, 3) ?? []).map((hole) => ({ hole, label: '', answer: 'Best answer' }));
  const redundantPairs = useMemo(
    () => analysis?.redundancies.filter((pair) => pair.redundant) ?? [],
    [analysis],
  );
  const results = useRef<HTMLDivElement>(null);
  const champions = useMemo(
    () => sortPickerChampions(roster.values(), activeRole),
    [roster, activeRole],
  );
  const visible = role
    ? champions.filter(
        (champion) =>
          profiles?.[champion.id] && norm(champion.name).includes(norm(search)),
      )
    : [];
  const roleName = ROLE_NAMES[activeRole];
  function closePool() {
    setShowFullDraft(true);
    setMobilePane(null);
    close();
  }
  function toggle(id: number) {
    setMobilePane(pane);
    dispatch({ type: 'pool', role: activeRole, id });
    const option = results.current?.querySelector<HTMLButtonElement>(`[data-pool-pick="${id}"]`);
    (option ?? searchField.current)?.focus({ preventScroll: true });
  }
  return (
    <Dialog
      id="pool-picker"
      open={role !== null}
      close={closePool}
      focus="#pool-search"
      aria-labelledby="pool-title"
    >
      <div className="picker-head">
        <h2 id="pool-title">Your {roleName} pool</h2>
        <button
          id="close-pool"
          aria-label="Close champion pool"
          onClick={closePool}
        >
          ×
        </button>
      </div>
      <div id="pool-selected" className="pool-selected">
        {chosen.map((id) => {
          const champion = roster.get(id);
          return (
            champion && (
              <button
                key={id}
                className="pool-chip"
                data-pool-remove={id}
                aria-label={`Remove ${champion.name} from your ${roleName} pool`}
                onClick={() => toggle(id)}
              >
                <Portrait champion={champion} className="" />
                <span>{champion.name} ×</span>
              </button>
            )
          );
        })}
      </div>
      <div className="pool-mobile-nav" role="group" aria-label="Pool panel">
        <button type="button" aria-controls="pool-champions-pane" aria-pressed={pane === 'champions'} onClick={() => setMobilePane('champions')}>Champions</button>
        <button type="button" aria-controls="pool-analysis-pane" aria-pressed={pane === 'analysis'} onClick={() => setMobilePane('analysis')}>Analysis</button>
      </div>
      <div className="pool-workspace" data-pane={pane}>
        <section id="pool-champions-pane" className="pool-champions" aria-label="Champions">
          <input
            id="pool-search"
            type="search"
            placeholder="Search champions…"
            aria-label="Search your champion pool"
            autoComplete="off"
            ref={searchField}
            value={search}
            onChange={(event) => setSearch(event.currentTarget.value)}
          />
          <div id="pool-list" className="picker-list" ref={results}>
            {visible.length ? (
              visible.map((champion) => {
                const included = chosen.includes(champion.id);
                return (
                  <button
                    key={champion.id}
                    className={
                      'champ-option pool-choice' + (included ? ' in-pool' : '')
                    }
                    data-pool-pick={champion.id}
                    aria-pressed={included}
                    aria-label={
                      included
                        ? `Remove ${champion.name} from your ${roleName} pool`
                        : `Add ${champion.name} to your ${roleName} pool`
                    }
                    onClick={() => toggle(champion.id)}
                  >
                    <Portrait champion={champion} className="" />
                    <span>{champion.name}</span>
                  </button>
                );
              })
            ) : (
              <p>No champions found.</p>
            )}
          </div>
        </section>
        <section id="pool-analysis-pane" className="pool-analysis" aria-labelledby="pool-analysis-title">
          <div className="pool-analysis-header">
            <h3 id="pool-analysis-title" ref={analysisHeading} tabIndex={-1}>Pool analysis</h3>
            {analysis && (
              <div className="pool-scope" role="group" aria-label="Coverage view">
                <button type="button" aria-pressed={showFullDraft} onClick={() => setShowFullDraft(true)}>Full draft</button>
                <button type="button" aria-pressed={!showFullDraft} onClick={() => setShowFullDraft(false)}>Lane</button>
              </div>
            )}
          </div>
          {analysis ? (
            <>
            <dl className="pool-analysis-metrics">
              <div title="Share of sampled matchups where your best pool answer is even or favored">
                <dt>{fullDraft ? 'Draft coverage' : 'Lane coverage'}</dt>
                <dd>{coveredPercent == null ? '—' : `${coveredPercent}%`}</dd>
              </div>
              <div>
                <dt>Best blind pick</dt>
                <dd>
                  {analysis.bestBlind
                    ? <>{roster.get(analysis.bestBlind.id)?.name ?? analysis.bestBlind.id}{' '}<span>{analysis.bestBlind.score}/100</span></>
                    : '—'}
                </dd>
              </div>
            </dl>
            {analysis.needsBlindPick && (
              <p className="pool-analysis-warn">Your best blind pick is below the role median.</p>
            )}
            {additions.length > 0 && (
              <section className="pool-analysis-block" aria-labelledby="pool-additions-title">
                <h3 id="pool-additions-title">Best additions</h3>
                <div className="pool-additions">
                  {additions.map((pick) => {
                    const champion = roster.get(pick.id);
                    const target = roster.get(pick.mainGap.id)?.name ?? pick.mainGap.id;
                    const reasonId = `pool-addition-reason-${pick.id}`;
                    return (
                      <button
                        key={pick.id}
                        type="button"
                        className="pool-addition-chip"
                        onClick={() => {
                          setMobilePane('analysis');
                          dispatch({ type: 'pool', role: activeRole, id: pick.id });
                          analysisHeading.current?.focus({ preventScroll: true });
                        }}
                        aria-label={`Add ${champion?.name ?? pick.id} to your pool`}
                        aria-describedby={`${reasonId} ${reasonId}-delta`}
                        title={`Reduces pool downside by ${pick.downsideRelief.toFixed(2)} pp ${fullDraft ? 'across the draft' : 'in lane'}`}
                      >
                        <Portrait champion={champion} className="" />
                        <span>
                          {champion?.name ?? pick.id}
                          <small className="pool-addition-reason" id={reasonId}>
                            {pick.mainGap.kind === 'ally' ? 'Helps with' : 'Helps against'} {target}
                          </small>
                        </span>
                        <span id={`${reasonId}-delta`} className={`pool-addition-delta ${tone(pick.mainGap.adjusted)}`}>
                          <span className="sr-only">Matchup estimate </span>{signed(pick.mainGap.adjusted)} pp
                        </span>
                        <span className="pool-addition-icon" aria-hidden="true">+</span>
                      </button>
                    );
                  })}
                </div>
              </section>
            )}
            {gaps.length > 0 && (
              <section className="pool-analysis-block" aria-labelledby="pool-gaps-title">
                <h3 id="pool-gaps-title">Biggest gaps</h3>
                <ul className="pool-gaps">
                  {gaps.map(({ hole, label, answer }) => {
                    const champion = roster.get(hole.id);
                    const best = roster.get(hole.bestPickId)?.name ?? hole.bestPickId;
                    return (
                      <li key={`${label}:${hole.id}`}>
                        <Portrait champion={champion} className="" />
                        <span>
                          {champion?.name ?? hole.id}
                          <small>{label && `${label} · `}{answer} {best}</small>
                        </span>
                        <strong className="negative">{signed(hole.bestAdjusted)} pp</strong>
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}
            <details className="pool-analysis-details">
              <summary>Coverage details</summary>
              {fullDraft ? <PoolRoleCoverage slots={fullDraft.slots} /> : (
                <p>
                  Avg. best lane{' '}
                  <strong>{analysis.weightedBestDelta === null ? '—' : `${signed(analysis.weightedBestDelta)} pp`}</strong>
                </p>
              )}
            </details>
            {redundantPairs.length > 0 && (
              <details className="pool-analysis-details">
                <summary>Shared weaknesses</summary>
                <ul className="pool-redundant">
                  {redundantPairs.slice(0, 3).map((pair) => (
                    <li key={`${pair.a}-${pair.b}`} title={`Matchup and synergy correlation ${pair.correlation.toFixed(2)}`}>
                      {roster.get(pair.a)?.name ?? pair.a} &amp;{' '}
                      {roster.get(pair.b)?.name ?? pair.b}{' '}
                      <small>· {pair.sharedCounters.length} shared bad pairings</small>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            </>
          ) : <p className="pool-analysis-empty">Add champions to see your coverage and suggested additions.</p>}
        </section>
      </div>
      <div className="pool-footer">
        <span id="pool-count">
          {chosen.length} {chosen.length === 1 ? 'champion' : 'champions'}
        </span>
        <div>
          <button
            id="clear-pool"
            className="ghost"
            hidden={!chosen.length}
            onClick={() => {
              setMobilePane('champions');
              dispatch({ type: 'pool', role: activeRole });
            }}
          >
            Clear pool
          </button>
          <button id="pool-done" className="ghost" onClick={closePool}>
            Done
          </button>
        </div>
      </div>
    </Dialog>
  );
}

export function SettingsDialog({
  lab,
  open,
  close,
}: {
  lab: DraftLab;
  open: boolean;
  close: () => void;
}) {
  const { state, dispatch, data, pending, exclusions, requestDataset } = lab;
  const [unchecked, setUnchecked] = useState<string[]>([]);
  const [invalid, setInvalid] = useState<
    Partial<Record<`${Side}:${Role}`, string>>
  >({});
  const disclosure = useRef<HTMLDetailsElement>(null);
  const table = useRef<HTMLTableSectionElement>(null);
  const selection = data?.selection;
  const patches = selection?.entry.patches ?? [];
  const count = patches.length - unchecked.length;
  useLayoutEffect(() => {
    if (open) setUnchecked(exclusions);
  }, [open, exclusions]);
  useLayoutEffect(() => {
    if (open && disclosure.current) disclosure.current.open = false;
    setInvalid({});
  }, [open]);

  function done() {
    const input = Array.from(
      table.current?.querySelectorAll('input') ?? [],
    ).find((input) => !input.validity.valid);
    if (input) {
      input.reportValidity();
      return;
    }
    close();
    if (
      selection &&
      !pending &&
      patches.some(
        (patch) => unchecked.includes(patch) !== exclusions.includes(patch),
      )
    ) {
      requestDataset(selection.entry.id, unchecked);
    }
  }

  return (
    <Dialog
      id="draft-settings-dialog"
      open={open}
      close={close}
      aria-labelledby="settings-title"
      aria-describedby="settings-description"
    >
      <div className="picker-head">
        <h2 id="settings-title">Draft settings</h2>
        <button
          id="close-settings"
          aria-label="Close draft settings"
          onClick={close}
        >
          ×
        </button>
      </div>
      <p id="settings-description">
        Choose the patches used for recommendations and adjust how much each
        role contributes to Draft Edge.
      </p>
      <table className="weight-table">
        <thead>
          <tr>
            <th scope="col">Role</th>
            <th scope="col">
              Synergy<small>Your team</small>
            </th>
            <th scope="col">
              Counters<small>Enemy team</small>
            </th>
          </tr>
        </thead>
        <tbody id="weight-rows" ref={table}>
          {ROLES.map((role) => (
            <tr key={role}>
              <th scope="row">{ROLE_NAMES[role]}</th>
              {SIDES.map((side) => {
                const key = `${side}:${role}` as const;
                return (
                  <td key={side}>
                    <label className="weight-input">
                      <input
                        type="number"
                        min="0"
                        max="5"
                        step="0.1"
                        required
                        data-weight-side={side}
                        data-weight-role={role}
                        value={invalid[key] ?? state.weights[side][role]}
                        aria-label={`${ROLE_NAMES[role]} ${side === 'allies' ? 'synergy' : 'counter'} multiplier`}
                        onChange={(event) => {
                          const input = event.currentTarget;
                          if (!input.validity.valid) {
                            setInvalid((previous) => ({
                              ...previous,
                              [key]: input.value,
                            }));
                            return;
                          }
                          setInvalid((previous) => ({
                            ...previous,
                            [key]: undefined,
                          }));
                          dispatch({
                            type: 'weights',
                            weights: {
                              ...state.weights,
                              [side]: {
                                ...state.weights[side],
                                [role]: input.valueAsNumber,
                              },
                            },
                          });
                        }}
                      />
                      <span aria-hidden="true">×</span>
                    </label>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="weights-hint">0 ignores · 1 normal · 2 doubles</p>
      <p id="weights-error" role="alert">
        {Object.values(invalid).some((value) => value !== undefined)
          ? 'Use a number from 0 to 5 in steps of 0.1.'
          : ''}
      </p>
      <section className="settings-role-guess">
        <label className="settings-toggle">
          <input
            id="auto-roles"
            type="checkbox"
            checked={state.autoRoles}
            aria-describedby="auto-roles-help auto-roles-sync-note"
            disabled={state.syncing}
            onChange={(event) =>
              dispatch({
                type: 'autoRoles',
                enabled: event.currentTarget.checked,
              })
            }
          />
          <span>Auto guess roles</span>
        </label>
        <p id="auto-roles-help">
          Estimate enemy champions’ roles based on their positional popularity.
        </p>
        <p id="auto-roles-sync-note" hidden={!state.syncing}>
          Enabled automatically while live sync is active.
        </p>
      </section>
      <section className="settings-role-guess">
        <label className="settings-toggle settings-flash">
          <span>Flash position</span>
          <select value={lab.flashPosition ?? ''} aria-describedby="flash-position-help" onChange={(event) => {
            const value = event.currentTarget.value;
            lab.changeFlashPosition(value === 'left' || value === 'right' ? value : null);
          }}>
            <option value="">Unset</option>
            <option value="left">Left</option>
            <option value="right">Right</option>
          </select>
        </label>
        <p id="flash-position-help">When unset, DraftEdge remembers where League has Flash when you enter champion select.</p>
      </section>
      <details id="patch-settings" ref={disclosure} hidden={patches.length < 2}>
        <summary>Patches</summary>
        <fieldset
          id="patch-controls"
          aria-describedby="patch-warning"
          disabled={pending}
        >
          <legend>Include patches</legend>
          <div id="patch-options">
            {patches.map((patch) => {
              const checked = !unchecked.includes(patch);
              return (
                <label className="patch-choice" key={patch}>
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={checked && count === 1}
                    onChange={(event) => {
                      const included = event.currentTarget.checked;
                      setUnchecked((previous) =>
                        included
                          ? previous.filter((value) => value !== patch)
                          : [...previous, patch],
                      );
                    }}
                  />
                  {patch}
                </label>
              );
            })}
          </div>
          <p id="patch-count" aria-live="polite">
            {count} of {patches.length} patches selected
            {count === 1 ? ' · Keep at least one patch' : ''}
          </p>
          <p id="patch-warning">
            Fewer games make the stats more variable. With very few games,
            apparent matchup or synergy effects may just be noise.
          </p>
        </fieldset>
      </details>
      <div className="settings-footer">
        <button
          id="reset-weights"
          className="ghost"
          onClick={() => {
            setInvalid({});
            dispatch({ type: 'weights', weights: defaultMultipliers() });
          }}
        >
          Reset multipliers
        </button>
        <button id="settings-done" className="ghost" onClick={done}>
          Done
        </button>
      </div>
    </Dialog>
  );
}
