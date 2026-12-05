import { PAIR_KINDS } from './types';
import type {
  Champion,
  Draft,
  PairTable,
  Profile,
  Profiles,
  Role,
} from './types';
import { ROLES, pairContribution } from './draft-math';

export const DEFAULT_LANE_POOL_SIZE = 5;
export const DEFAULT_CROSS_POOL_SIZE = 2;

// Exact -E[min(Z_1, ..., Z_N)] for i.i.d. standard normal draws.
const ORDER_STAT_MIN: Record<number, number> = {
  1: 0,
  2: 0.5641895835,
  3: 0.8462843753,
  4: 1.029375373,
  5: 1.1629644736,
  6: 1.2672063606,
  7: 1.3521783756,
};

export function orderStatMinConstant(poolSize: number) {
  const constant = ORDER_STAT_MIN[poolSize];
  if (constant === undefined) throw Error('Pool size must be an integer from 1 to 7.');
  return constant;
}

export type SpreadOptions = {
  floor?: number;
  minGames?: number;
  minCoverage?: number;
  openRoles?: readonly Role[];
  lanePoolSize?: number;
  crossPoolSize?: number;
};
type ThreatOptions = { ownChampion?: number | null };
export type Blindability = Record<
  number,
  ReturnType<typeof estimateCounterSafety> & {
    score: number | null;
    comparedWith: number;
  }
>;
export type SpreadRow = NonNullable<
  ReturnType<typeof groupSpread>['rows']
>[number];
export type PoolThreat = NonNullable<
  ReturnType<typeof suggestedPoolBans>
>[number];
export type CounterThreat = NonNullable<
  ReturnType<typeof remainingCounters>
>[number];
export type RoleCounterRisk = ReturnType<typeof roleOrderStatRisk>;

export function groupSpread(
  pairs: PairTable | undefined,
  weights: Record<number, number>,
  { minGames = 100, minCoverage = 0.8 }: SpreadOptions = {},
) {
  let availableWeight = 0,
    coveredWeight = 0;
  const rows = [];
  for (const [id, weight] of Object.entries(weights)) {
    if (!Number.isFinite(weight) || weight <= 0) continue;
    availableWeight += weight;
    const p = pairs?.[Number(id)];
    if (
      !p ||
      !Number.isFinite(p[0]) ||
      !Number.isInteger(p[1]) ||
      p[1] < minGames ||
      p[2] === undefined ||
      !Number.isFinite(p[2]) ||
      p[2] < 0 ||
      p[2] > 1
    )
      continue;
    coveredWeight += weight;
    rows.push({ id: Number(id), delta: p[0], n: p[1], p: p[2], weight });
  }
  const coverage = availableWeight > 0 ? coveredWeight / availableWeight : 0;
  if (rows.length < 5 || coverage < minCoverage)
    return { resolved: false as const, coverage, count: rows.length };
  const mean = rows.reduce(
    (sum, r) => sum + (r.weight / coveredWeight) * r.delta,
    0,
  );
  const observedVariance = rows.reduce(
    (sum, r) => sum + (r.weight / coveredWeight) * (r.delta - mean) ** 2,
    0,
  );
  const noiseVariance = rows.reduce((sum, r) => {
    const w = r.weight / coveredWeight;
    return sum + (w * (1 - w) * 10000 * r.p * (1 - r.p)) / (r.n - 1);
  }, 0);
  return {
    resolved: true as const,
    coverage,
    count: rows.length,
    mean,
    rows: rows.map((r) => ({ ...r, weight: r.weight / coveredWeight })),
    observedVariance,
    noiseVariance,
    trueVariance: observedVariance - noiseVariance,
  };
}

export function estimateBlindSpread(
  profile: Profile,
  champions: readonly Champion[],
  { floor = 0.5, minGames = 100, minCoverage = 0.8 }: SpreadOptions = {},
) {
  const groups = [];
  for (const kind of PAIR_KINDS)
    for (const role of ROLES) {
      if (kind === 'ally' && role === profile.role) continue;
      const weights: Record<number, number> = {};
      for (const c of champions) {
        if (c.id === profile.id) continue;
        const weight = c.roles[role]?.pickRate ?? 0;
        if (weight >= floor) weights[c.id] = weight;
      }
      groups.push({
        kind,
        role,
        ...groupSpread(profile[kind]?.[role], weights, {
          minGames,
          minCoverage,
        }),
      });
    }
  const ready = groups.every((g) => g.resolved);
  const variance = ready
    ? groups.reduce((sum, g) => sum + (g.trueVariance ?? 0), 0) / groups.length
    : null;
  return {
    id: profile.id,
    groups,
    resolved: variance != null && variance > 0,
    spread: variance != null && variance > 0 ? Math.sqrt(variance) : null,
    reason: !ready
      ? 'Not enough common matchup data across all roles.'
      : variance != null && variance <= 0
        ? 'Sampling noise is too large to resolve consistency.'
        : null,
  };
}

export function roleOrderStatRisk(
  role: Role,
  group: ReturnType<typeof groupSpread> | undefined,
  poolSize: number,
) {
  const c = orderStatMinConstant(poolSize);
  if (!group?.resolved) {
    return {
      role,
      resolved: false as const,
      poolSize,
      sigma: null,
      mean: null,
      expectedWorst: null,
      risk: null,
      coverage: group?.coverage ?? 0,
      count: group?.count ?? 0,
    };
  }
  const sigma = Math.sqrt(Math.max(0, group.trueVariance));
  const expectedWorst = group.mean - c * sigma;
  const risk = Math.max(0, -expectedWorst);
  return {
    role,
    resolved: true as const,
    poolSize,
    sigma,
    mean: group.mean,
    expectedWorst,
    risk,
    coverage: group.coverage,
    count: group.count,
  };
}

function takenChampions(draft: Draft, ownChampion: number | null) {
  return new Set([
    ownChampion,
    ...Object.values(draft.allies),
    ...Object.values(draft.enemies),
    ...(draft.bans ?? []),
  ]);
}

export function counterDownside(adjusted: number) {
  const downside = Math.max(0, -adjusted);
  return downside * Math.exp(0.4 * Math.min(downside, 4));
}

function rankCounterThreats(
  profiles: Profile[],
  champions: readonly Champion[],
  draft: Draft,
  taken: ReadonlySet<number | null>,
  limit: number,
) {
  const openRoles = ROLES.filter((role) => draft.enemies[role] == null);
  if (!openRoles.length) return null;
  if (!profiles.length) return [];
  const threats = new Map<
    number,
    {
      id: number;
      role: Role;
      pickShare: number;
      risk: number;
      pairs: NonNullable<ReturnType<typeof pairContribution>>[];
    }
  >();
  for (const champion of champions) {
    if (taken.has(champion.id)) continue;
    for (const role of openRoles) {
      const pickShare = champion.roles[role]?.pickRate;
      if (
        pickShare === undefined ||
        !Number.isFinite(pickShare) ||
        pickShare < 0.5
      )
        continue;
      const pairs = profiles
        .map((profile) =>
          pairContribution(profile.enemy?.[role]?.[champion.id]),
        )
        .filter((pair) => pair !== null)
        .filter((pair) => pair.games >= 5000);
      if (pairs.length !== profiles.length) continue;
      const bestAdjusted = Math.max(...pairs.map((pair) => pair.adjusted));
      const risk = (pickShare / 100) * counterDownside(bestAdjusted);
      if (risk > (threats.get(champion.id)?.risk ?? 0)) {
        threats.set(champion.id, {
          id: champion.id,
          role,
          pickShare,
          risk,
          pairs,
        });
      }
    }
  }
  return [...threats.values()]
    .sort((a, b) => b.risk - a.risk || a.id - b.id)
    .slice(0, limit);
}

export function remainingCounters(
  profile: Profile,
  champions: readonly Champion[],
  draft: Draft,
  { ownChampion = null }: ThreatOptions = {},
) {
  const taken = takenChampions(draft, ownChampion);
  taken.add(profile.id);
  const threats = rankCounterThreats([profile], champions, draft, taken, 3);
  return (
    threats?.map(({ pairs, ...threat }) => ({ ...threat, ...pairs[0] })) ?? null
  );
}

export function suggestedPoolBans(
  roleProfiles: Profiles,
  pool: readonly number[],
  champions: readonly Champion[],
  draft: Draft,
  { ownChampion = null }: ThreatOptions = {},
) {
  const taken = takenChampions(draft, ownChampion);
  const available = pool
    .filter((id) => !taken.has(id) && roleProfiles[id])
    .map((id) => roleProfiles[id]);
  for (const id of pool) taken.add(id);
  const threats = rankCounterThreats(available, champions, draft, taken, 5);
  return (
    threats?.map(({ pairs, ...threat }) => {
      let affected = 0;
      let bestIndex = 0;
      for (const [index, pair] of pairs.entries()) {
        if (pair.adjusted < 0) affected++;
        if (pair.adjusted > pairs[bestIndex].adjusted) bestIndex = index;
      }
      const best = { id: available[bestIndex].id, ...pairs[bestIndex] };
      const contributions = pairs.map(({ adjusted, games }, index) => ({
        id: available[index].id,
        adjusted,
        games,
        isBest: index === bestIndex,
      }));
      return {
        ...threat,
        affected,
        poolSize: pairs.length,
        best,
        contributions,
      };
    }) ?? null
  );
}

export function estimateCounterSafety(
  profile: Profile,
  champions: readonly Champion[],
  options: SpreadOptions = {},
) {
  const {
    floor = 0.5,
    openRoles = ROLES,
    lanePoolSize = DEFAULT_LANE_POOL_SIZE,
    crossPoolSize = DEFAULT_CROSS_POOL_SIZE,
  } = options;
  const activeRoles = ROLES.filter((role) => openRoles.includes(role));
  // Common-champion noise-corrected spread powers both the visual curves and order-statistic risk.
  const visual = estimateBlindSpread(profile, champions, {
    ...options,
    floor,
  });
  const roleRisks = activeRoles.map((role) => {
    const group = visual.groups.find(
      (g) => g.kind === 'enemy' && g.role === role,
    );
    const poolSize = role === profile.role ? lanePoolSize : crossPoolSize;
    return roleOrderStatRisk(role, group, poolSize);
  });
  const hasOpenRoles = activeRoles.length > 0;
  const resolved = hasOpenRoles && roleRisks.every((g) => g.resolved);
  const counterRisk = resolved
    ? roleRisks.reduce((sum, g) => sum + (g.risk ?? 0), 0)
    : null;
  return {
    ...visual,
    resolved,
    wr: profile.wr,
    openRoles: activeRoles,
    roleRisks,
    counterRisk,
    reason: !hasOpenRoles
      ? 'All five enemy roles are revealed.'
      : !resolved
        ? 'Not enough enemy matchup data across open roles.'
        : null,
  };
}

export function roleBlindability(
  profiles: Profiles,
  champions: readonly Champion[],
  options: SpreadOptions = {},
): Blindability {
  const values = Object.values(profiles).map((p) =>
    estimateCounterSafety(p, champions, options),
  );
  const resolved = values.filter((v) => v.resolved);
  return Object.fromEntries(
    values.map((v) => {
      let score = null;
      if (v.resolved && resolved.length >= 2) {
        let worse = 0,
          ties = 0;
        for (const other of resolved) {
          if (other.id === v.id) continue;
          const difference = (other.counterRisk ?? 0) - (v.counterRisk ?? 0);
          if (difference > 1e-9) worse++;
          else if (Math.abs(difference) <= 1e-9) ties++;
        }
        score = Math.round(
          (100 * (worse + 0.5 * ties)) / (resolved.length - 1),
        );
      }
      return [v.id, { ...v, score, comparedWith: resolved.length }];
    }),
  );
}
