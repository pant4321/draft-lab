import type { Blindability } from './blindability';
import { counterDownside } from './blindability';
import { pairContribution } from './draft-math';
import { PAIR_KINDS, ROLES } from './types';
import type { Champion, PairKind, Profiles, Role } from './types';

export type PoolAnalysisOptions = {
  floor?: number;
  minGames?: number;
  priorGames?: number;
  badMatchupCutoff?: number;
  sharedCounterCutoff?: number;
  redundancyThreshold?: number;
  additionLimit?: number;
  holeLimit?: number;
  includeFullDraft?: boolean;
};

type PoolSlot = { kind: PairKind; role: Role; weight: number };

export type PoolHole = {
  id: number;
  pickShare: number;
  bestPickId: number;
  bestAdjusted: number;
  games: number;
  risk: number;
};

type SlotHole = PoolHole & Pick<PoolSlot, 'kind' | 'role'>;

export type PoolSlotCoverage = PoolSlot & {
  measuredShare: number | null;
  coveredPercent: number | null;
};

export type FullDraftCoverage = {
  coveredPercent: number | null;
  slots: PoolSlotCoverage[];
  hardestPairings: { group: 'Lane' | 'Other enemies' | 'Allies'; hole: SlotHole }[];
  recommendedAdditions: PoolAddition[];
};

export type PoolRedundancy = {
  a: number;
  b: number;
  correlation: number;
  sharedCounters: number[];
  sharedCounterShare: number;
  compared: number;
  redundant: boolean;
};

export type PoolAddition = {
  id: number;
  downsideRelief: number;
  deltaGain: number;
  holesFixed: number;
  blindScore: number | null;
  mainGap: Pick<SlotHole, 'id' | 'kind' | 'role'> & { adjusted: number };
};

export type PoolAnalysis = {
  role: Role;
  poolSize: number;
  opponentCount: number;
  coveredShare: number | null;
  coveredPercent: number | null;
  weightedBestDelta: number | null;
  bestBlind: { id: number; score: number; counterRisk: number | null } | null;
  needsBlindPick: boolean;
  gapCount: number;
  uncoveredHoles: PoolHole[];
  redundancies: PoolRedundancy[];
  recommendedAdditions: PoolAddition[];
  fullDraft: FullDraftCoverage | null;
};

type Opponent = { id: number; pickRate: number };
type CoverageOptions = { minGames: number; priorGames: number; badMatchupCutoff: number };
type WeightedHole = SlotHole & { share: number };

function commonOpponents(
  champions: readonly Champion[],
  role: Role,
  floor: number,
): Opponent[] {
  const list: Opponent[] = [];
  for (const champion of champions) {
    const pickRate = champion.roles[role]?.pickRate;
    if (pickRate !== undefined && Number.isFinite(pickRate) && pickRate >= floor)
      list.push({ id: champion.id, pickRate });
  }
  return list;
}

function pairAdjusted(
  profiles: Profiles,
  championId: number,
  kind: PairKind,
  targetRole: Role,
  otherId: number,
  minGames: number,
  priorGames: number,
) {
  const pair = pairContribution(
    profiles[championId]?.[kind]?.[targetRole]?.[otherId],
    priorGames,
  );
  if (!pair || pair.games < minGames) return null;
  return pair;
}

function weightedPearson(
  xs: readonly number[],
  ys: readonly number[],
  ws: readonly number[],
) {
  const totalW = ws.reduce((sum, w) => sum + w, 0);
  if (totalW <= 0 || xs.length < 3) return null;
  let meanX = 0,
    meanY = 0;
  for (let i = 0; i < xs.length; i++) {
    const w = ws[i] / totalW;
    meanX += w * xs[i];
    meanY += w * ys[i];
  }
  let cov = 0,
    varX = 0,
    varY = 0;
  for (let i = 0; i < xs.length; i++) {
    const w = ws[i] / totalW;
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
    cov += w * dx * dy;
    varX += w * dx * dx;
    varY += w * dy * dy;
  }
  const denom = Math.sqrt(varX * varY);
  if (denom <= 1e-12) return null;
  return Math.max(-1, Math.min(1, cov / denom));
}

function displayCoverage(share: number | null, gapCount: number) {
  if (share === null) return null;
  return Math.min(gapCount ? 99 : 100, Math.round(share * 100));
}

function analyzeSlot(
  slot: PoolSlot,
  profiles: Profiles,
  pool: readonly number[],
  opponents: Opponent[],
  { minGames, priorGames, badMatchupCutoff }: CoverageOptions,
) {
  let eligibleWeight = 0;
  let measuredWeight = 0;
  let coveredWeight = 0;
  let weightedDelta = 0;
  let opponentCount = 0;
  const holes: SlotHole[] = [];
  for (const opponent of opponents) {
    if (pool.length === 1 && pool[0] === opponent.id) continue;
    eligibleWeight += opponent.pickRate;
    let best: { id: number; adjusted: number; games: number } | null = null;
    for (const id of pool) {
      if (id === opponent.id) continue;
      const pair = pairAdjusted(profiles, id, slot.kind, slot.role, opponent.id, minGames, priorGames);
      if (pair && (!best || pair.adjusted > best.adjusted)) best = { id, ...pair };
    }
    if (!best) continue;
    opponentCount++;
    measuredWeight += opponent.pickRate;
    weightedDelta += opponent.pickRate * best.adjusted;
    if (best.adjusted >= badMatchupCutoff) {
      coveredWeight += opponent.pickRate;
    } else {
      holes.push({
        id: opponent.id, kind: slot.kind, role: slot.role, pickShare: opponent.pickRate,
        bestPickId: best.id, bestAdjusted: best.adjusted, games: best.games,
        risk: (opponent.pickRate / 100) * counterDownside(best.adjusted),
      });
    }
  }
  holes.sort((a, b) => b.risk - a.risk || a.id - b.id);
  return {
    slot, holes, measuredWeight, opponentCount,
    measuredShare: eligibleWeight > 0 ? measuredWeight / eligibleWeight : null,
    coveredShare: measuredWeight > 0 ? coveredWeight / measuredWeight : null,
    weightedBestDelta: measuredWeight > 0 ? weightedDelta / measuredWeight : null,
  };
}

function rankAdditions(
  role: Role,
  profiles: Profiles,
  pool: readonly number[],
  holes: WeightedHole[],
  blindability: Blindability,
  { minGames, priorGames, badMatchupCutoff }: CoverageOptions,
  limit: number,
) {
  if (!holes.length) return [];
  const poolSet = new Set(pool);
  const additions: PoolAddition[] = [];
  for (const profile of Object.values(profiles)) {
    if (profile.role !== role || poolSet.has(profile.id)) continue;
    let downsideRelief = 0;
    let deltaGain = 0;
    let holesFixed = 0;
    let mainGap: PoolAddition['mainGap'] | null = null;
    let largestRelief = 0;
    for (const hole of holes) {
      if (hole.id === profile.id) continue;
      const pair = pairAdjusted(profiles, profile.id, hole.kind, hole.role, hole.id, minGames, priorGames);
      if (!pair) continue;
      const improved = Math.max(hole.bestAdjusted, pair.adjusted);
      const oldDownside = Math.max(0, -hole.bestAdjusted);
      const newDownside = Math.max(0, -improved);
      const relief = hole.share * (oldDownside - newDownside);
      downsideRelief += relief;
      if (relief > largestRelief) {
        largestRelief = relief;
        mainGap = { id: hole.id, kind: hole.kind, role: hole.role, adjusted: pair.adjusted };
      }
      deltaGain += hole.share * (improved - hole.bestAdjusted);
      if (pair.adjusted >= badMatchupCutoff) holesFixed++;
    }
    if (mainGap) additions.push({
      id: profile.id, downsideRelief, deltaGain, holesFixed,
      blindScore: blindability[profile.id]?.score ?? null,
      mainGap,
    });
  }
  return additions.sort((a, b) =>
    b.downsideRelief - a.downsideRelief || b.deltaGain - a.deltaGain || a.id - b.id,
  ).slice(0, limit);
}

function summarizeFullDraft(
  role: Role,
  results: ReturnType<typeof analyzeSlot>[],
  recommendedAdditions: (holes: WeightedHole[]) => PoolAddition[],
): FullDraftCoverage {
  const scored = results.filter((result) => result.opponentCount >= 5 && (result.measuredShare ?? 0) >= 0.8);
  const scoredSet = new Set(scored);
  const weight = scored.reduce((sum, result) => sum + result.slot.weight, 0);
  const holes = scored.flatMap((result) => result.holes.map((hole) => ({
    ...hole,
    risk: hole.risk * result.slot.weight * 100 / result.measuredWeight,
    share: result.slot.weight * hole.pickShare / (weight * result.measuredWeight),
  }))).sort((a, b) => b.risk - a.risk || a.id - b.id);
  const coveredShare = weight > 0
    ? scored.reduce((sum, result) => sum + (result.coveredShare ?? 0) * result.slot.weight, 0) / weight
    : null;
  const hardestPairings: FullDraftCoverage['hardestPairings'] = [];
  for (const group of ['Lane', 'Other enemies', 'Allies'] as const) {
    const hole = holes.find((entry) =>
      (entry.kind === 'ally' ? 'Allies' : entry.role === role ? 'Lane' : 'Other enemies') === group,
    );
    if (hole) hardestPairings.push({ group, hole });
  }
  return {
    coveredPercent: displayCoverage(coveredShare, holes.length),
    slots: results.map((result) => ({
      ...result.slot,
      measuredShare: result.measuredShare,
      coveredPercent: scoredSet.has(result) ? displayCoverage(result.coveredShare, result.holes.length) : null,
    })),
    hardestPairings,
    recommendedAdditions: recommendedAdditions(holes),
  };
}

export function analyzePool(
  role: Role,
  roleProfiles: Profiles,
  pool: readonly number[],
  champions: readonly Champion[],
  blindability: Blindability = {},
  {
    floor = 0.5,
    minGames = 100,
    priorGames = 1000,
    badMatchupCutoff = 0.0,
    sharedCounterCutoff = -1.0,
    redundancyThreshold = 0.55,
    additionLimit = 3,
    holeLimit = 5,
    includeFullDraft = false,
  }: PoolAnalysisOptions = {},
): PoolAnalysis {
  const validPool = [...new Set(pool)].filter((id) => Boolean(roleProfiles[id]));
  const slotOpponents = Object.fromEntries(
    ROLES.map((targetRole) => [targetRole, commonOpponents(champions, targetRole, floor)]),
  ) as Record<Role, Opponent[]>;
  const coverageOptions = { minGames, priorGames, badMatchupCutoff };
  const lane = analyzeSlot(
    { kind: 'enemy', role, weight: 1 }, roleProfiles, validPool, slotOpponents[role], coverageOptions,
  );

  // Blind-pick health of the pool.
  let bestBlind: PoolAnalysis['bestBlind'] = null;
  for (const id of validPool) {
    const info = blindability[id];
    if (info?.score == null) continue;
    if (!bestBlind || info.score > bestBlind.score) {
      bestBlind = { id, score: info.score, counterRisk: info.counterRisk };
    }
  }
  const needsBlindPick =
    validPool.length > 0 && bestBlind !== null && bestBlind.score < 50;

  // Pairwise redundancy across all 9 enemy and ally role groups.
  const redundancies: PoolRedundancy[] = [];
  for (let i = 0; i < validPool.length; i++) {
    for (let j = i + 1; j < validPool.length; j++) {
      const a = validPool[i],
        b = validPool[j];
      const xs: number[] = [],
        ys: number[] = [],
        ws: number[] = [];
      const sharedCounters: number[] = [];
      let sharedCounterWeight = 0;
      let pairWeight = 0;
      for (const kind of PAIR_KINDS) {
        for (const targetRole of ROLES) {
          if (kind === 'ally' && targetRole === role) continue;
          for (const other of slotOpponents[targetRole]) {
            if (other.id === a || other.id === b) continue;
            const pa = pairAdjusted(
              roleProfiles,
              a,
              kind,
              targetRole,
              other.id,
              minGames,
              priorGames,
            );
            const pb = pairAdjusted(
              roleProfiles,
              b,
              kind,
              targetRole,
              other.id,
              minGames,
              priorGames,
            );
            if (!pa || !pb) continue;
            xs.push(pa.adjusted);
            ys.push(pb.adjusted);
            ws.push(other.pickRate);
            pairWeight += other.pickRate;
            if (
              pa.adjusted < sharedCounterCutoff &&
              pb.adjusted < sharedCounterCutoff
            ) {
              sharedCounters.push(other.id);
              sharedCounterWeight += other.pickRate;
            }
          }
        }
      }
      const correlation = weightedPearson(xs, ys, ws);
      if (correlation === null) continue;
      const sharedCounterShare =
        pairWeight > 0 ? sharedCounterWeight / pairWeight : 0;
      redundancies.push({
        a,
        b,
        correlation,
        sharedCounters,
        sharedCounterShare,
        compared: xs.length,
        redundant:
          correlation >= redundancyThreshold && sharedCounters.length >= 2,
      });
    }
  }
  redundancies.sort(
    (left, right) =>
      Number(right.redundant) - Number(left.redundant) ||
      right.correlation - left.correlation ||
      left.a - right.a ||
      left.b - right.b,
  );

  const recommendations = (holes: WeightedHole[]) =>
    rankAdditions(role, roleProfiles, validPool, holes, blindability, coverageOptions, additionLimit);
  const fullDraft = includeFullDraft
    ? summarizeFullDraft(role, PAIR_KINDS.flatMap((kind) =>
        ROLES.flatMap((targetRole) => {
          if (targetRole === role) return kind === 'enemy' ? [lane] : [];
          return [analyzeSlot(
            { kind, role: targetRole, weight: 0.5 },
            roleProfiles, validPool, slotOpponents[targetRole], coverageOptions,
          )];
        })
      ), recommendations)
    : null;

  return {
    role,
    poolSize: validPool.length,
    opponentCount: lane.opponentCount,
    coveredShare: lane.coveredShare,
    coveredPercent: displayCoverage(lane.coveredShare, lane.holes.length),
    weightedBestDelta: lane.weightedBestDelta,
    bestBlind,
    needsBlindPick,
    gapCount: lane.holes.length,
    uncoveredHoles: lane.holes.slice(0, holeLimit),
    redundancies,
    recommendedAdditions: recommendations(lane.holes.map((hole) => ({
      ...hole, share: hole.pickShare / lane.measuredWeight,
    }))),
    fullDraft,
  };
}
