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
};

export type PoolHole = {
  id: number;
  pickShare: number;
  bestPickId: number;
  bestAdjusted: number;
  games: number;
  risk: number;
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
};

type Opponent = { id: number; pickRate: number };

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
  }: PoolAnalysisOptions = {},
): PoolAnalysis {
  const validPool = [...new Set(pool)].filter((id) => Boolean(roleProfiles[id]));
  const opponents = commonOpponents(champions, role, floor);

  // Best available pool answer against each common in-lane opponent.
  let opponentCount = 0;
  let totalWeight = 0;
  let coveredWeight = 0;
  let weightedDeltaSum = 0;
  const holes: PoolHole[] = [];

  if (validPool.length > 0) {
    for (const opponent of opponents) {
      let best: { id: number; adjusted: number; games: number } | null = null;
      for (const candidateId of validPool) {
        if (candidateId === opponent.id) continue;
        const pair = pairAdjusted(
          roleProfiles,
          candidateId,
          'enemy',
          role,
          opponent.id,
          minGames,
          priorGames,
        );
        if (!pair) continue;
        if (!best || pair.adjusted > best.adjusted) {
          best = { id: candidateId, adjusted: pair.adjusted, games: pair.games };
        }
      }
      if (!best) continue;
      opponentCount++;
      totalWeight += opponent.pickRate;
      weightedDeltaSum += opponent.pickRate * best.adjusted;
      if (best.adjusted >= badMatchupCutoff) coveredWeight += opponent.pickRate;
      if (best.adjusted < badMatchupCutoff) {
        holes.push({
          id: opponent.id,
          pickShare: opponent.pickRate,
          bestPickId: best.id,
          bestAdjusted: best.adjusted,
          games: best.games,
          risk: (opponent.pickRate / 100) * counterDownside(best.adjusted),
        });
      }
    }
  }

  holes.sort((a, b) => b.risk - a.risk || a.id - b.id);
  const uncoveredHoles = holes.slice(0, holeLimit);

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
  const slotOpponents = Object.fromEntries(
    ROLES.map((r) => [r, commonOpponents(champions, r, floor)]),
  ) as Record<Role, Opponent[]>;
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

  // Best unowned champions to add for covering pool gaps.
  const poolSet = new Set(validPool);
  const additions: PoolAddition[] = [];
  if (holes.length > 0 && totalWeight > 0) {
    for (const profile of Object.values(roleProfiles)) {
      if (profile.role !== role || poolSet.has(profile.id)) continue;
      let reliefSum = 0;
      let deltaGainSum = 0;
      let holesFixed = 0;
      for (const hole of holes) {
        if (hole.id === profile.id) continue;
        const pair = pairAdjusted(
          roleProfiles,
          profile.id,
          'enemy',
          role,
          hole.id,
          minGames,
          priorGames,
        );
        if (!pair) continue;
        const improved = Math.max(hole.bestAdjusted, pair.adjusted);
        const oldDownside = Math.max(0, -hole.bestAdjusted);
        const newDownside = Math.max(0, -improved);
        reliefSum += hole.pickShare * (oldDownside - newDownside);
        deltaGainSum += hole.pickShare * (improved - hole.bestAdjusted);
        if (pair.adjusted >= badMatchupCutoff) holesFixed++;
      }
      const downsideRelief = reliefSum / totalWeight;
      const deltaGain = deltaGainSum / totalWeight;
      if (downsideRelief <= 0) continue;
      additions.push({
        id: profile.id,
        downsideRelief,
        deltaGain,
        holesFixed,
        blindScore: blindability[profile.id]?.score ?? null,
      });
    }
  }
  additions.sort(
    (left, right) =>
      right.downsideRelief - left.downsideRelief ||
      right.deltaGain - left.deltaGain ||
      left.id - right.id,
  );

  const coveredShare = totalWeight > 0 ? coveredWeight / totalWeight : null;
  const coveredPercent =
    coveredShare === null
      ? null
      : holes.length > 0
        ? Math.min(99, Math.round(coveredShare * 100))
        : 100;
  return {
    role,
    poolSize: validPool.length,
    opponentCount,
    coveredShare,
    coveredPercent,
    weightedBestDelta: totalWeight > 0 ? weightedDeltaSum / totalWeight : null,
    bestBlind,
    needsBlindPick,
    gapCount: holes.length,
    uncoveredHoles,
    redundancies,
    recommendedAdditions: additions.slice(0, additionLimit),
  };
}
