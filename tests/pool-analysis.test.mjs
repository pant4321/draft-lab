import { test } from 'vitest';
import assert from 'node:assert/strict';
import { analyzePool } from '../web/src/domain/pool-analysis.ts';
import { roleBlindability } from '../web/src/domain/blindability.ts';
import { ROLES } from '../web/src/domain/types.ts';

test('full-draft coverage weights lane twice as much and excludes poorly sampled roles', () => {
  const champions = [1, 2, 3, 4, 5].map((id) => makeChamp(id, 20));
  for (const id of [6, 7, 8]) champions.push({ id, roles: { top: { pickRate: 20 } } });
  const pairs = (first) => Object.fromEntries([first, 1, 1, 1, 1].map((delta, index) => [index + 1, [delta, 10000, 0.5]]));
  const profiles = {
    10: { id: 10, role: 'jungle', enemy: { jungle: pairs(1), middle: pairs(-3), top: pairs(-8) }, ally: { bottom: pairs(-2) } },
    11: { id: 11, role: 'jungle', enemy: { jungle: pairs(1), middle: pairs(2), top: pairs(1) }, ally: { bottom: pairs(2) } },
    12: { id: 12, role: 'jungle', enemy: { top: pairs(4) } },
  };
  const options = { priorGames: 0, includeFullDraft: true };
  const result = analyzePool('jungle', profiles, [10], champions, {}, options);
  const draft = result.fullDraft;
  assert.equal(result.coveredPercent, 100);
  assert.deepEqual(result.recommendedAdditions, []);
  assert.equal(draft.coveredPercent, 90); // (100 + 0.5 × 80 + 0.5 × 80) / 2.
  assert.equal(draft.slots.filter((slot) => slot.coveredPercent !== null).length, 3);
  assert.equal(draft.slots.length, 9);
  const top = draft.slots.find((slot) => slot.kind === 'enemy' && slot.role === 'top');
  near(top.measuredShare, 0.625);
  assert.equal(top.coveredPercent, null);
  assert.deepEqual(draft.hardestPairings.map(({ group, hole }) => [group, hole.role]), [
    ['Other enemies', 'middle'], ['Allies', 'bottom'],
  ]);
  assert.deepEqual(draft.recommendedAdditions.map((item) => item.id), [11]);
  near(draft.recommendedAdditions[0].downsideRelief, 0.25);
  assert.equal(draft.recommendedAdditions[0].holesFixed, 2);
  assert.deepEqual(draft.recommendedAdditions[0].mainGap, {
    id: 1, kind: 'enemy', role: 'middle', adjusted: 2,
  });
  assert.equal(analyzePool('jungle', profiles, [10], champions).fullDraft, null);
});

const near = (a, b, eps = 1e-6) =>
  assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

const makeChamp = (id, pickRate) => ({
  id,
  key: 'C' + id,
  name: 'Champ ' + id,
  roles: Object.fromEntries(ROLES.map((r) => [r, { games: 10000, wr: 0.5, pickRate }])),
});

test('pool analysis computes best-pick meta coverage and excludes self-mirror matchups', () => {
  const champions = [1, 2, 3, 4, 5].map((id) => makeChamp(id, 20));
  const profiles = {
    1: {
      id: 1,
      role: 'top',
      wr: 0.5,
      games: 10000,
      enemy: {
        top: {
          2: [-4, 10000, 0.46],
          3: [-3, 10000, 0.47],
          4: [2, 10000, 0.52],
          5: [1, 10000, 0.51],
        },
      },
    },
    2: {
      id: 2,
      role: 'top',
      wr: 0.5,
      games: 10000,
      enemy: {
        top: {
          1: [4, 10000, 0.54],
          3: [-2.5, 10000, 0.475],
          4: [-2, 10000, 0.48],
          5: [2, 10000, 0.52],
        },
      },
    },
  };

  const result = analyzePool('top', profiles, [1, 2], champions, {}, { priorGames: 0 });
  assert.equal(result.poolSize, 2);
  // Champion 2 cannot mirror itself. Only 1, 4, and 5 have a qualifying answer.
  near(result.coveredShare, 0.6);
  assert.equal(result.gapCount, 2);
  assert.deepEqual(result.uncoveredHoles.map(({ id, bestPickId, bestAdjusted }) =>
    [id, bestPickId, bestAdjusted]), [[2, 1, -4], [3, 2, -2.5]]);
  const compact = analyzePool('top', profiles, [1, 2], champions, {}, { priorGames: 0, holeLimit: 1 });
  assert.equal(compact.gapCount, 2);
  assert.equal(compact.uncoveredHoles.length, 1);
});

test('pool analysis flags redundant pairs with high matchup correlation and shared counters', () => {
  const champions = [1, 2, 3, 4, 5, 6, 7].map((id) => makeChamp(id, 10));
  const profiles = {
    // Champions 10 and 11 lose to the exact same opponents (1, 2, 3) and beat (5, 6, 7).
    10: {
      id: 10,
      role: 'top',
      wr: 0.5,
      games: 10000,
      enemy: {
        top: {
          1: [-3, 10000, 0.47],
          2: [-2.5, 10000, 0.475],
          3: [-2, 10000, 0.48],
          4: [0, 10000, 0.5],
          5: [2, 10000, 0.52],
          6: [2.5, 10000, 0.525],
          7: [3, 10000, 0.53],
        },
      },
    },
    11: {
      id: 11,
      role: 'top',
      wr: 0.5,
      games: 10000,
      enemy: {
        top: {
          1: [-2.8, 10000, 0.472],
          2: [-2.2, 10000, 0.478],
          3: [-1.8, 10000, 0.482],
          4: [0.1, 10000, 0.501],
          5: [1.9, 10000, 0.519],
          6: [2.4, 10000, 0.524],
          7: [2.9, 10000, 0.529],
        },
      },
    },
    // Champion 12 is complementary (beats 1, 2, 3; loses to 5, 6, 7).
    12: {
      id: 12,
      role: 'top',
      wr: 0.5,
      games: 10000,
      enemy: {
        top: {
          1: [3, 10000, 0.53],
          2: [2.5, 10000, 0.525],
          3: [2, 10000, 0.52],
          4: [0, 10000, 0.5],
          5: [-2, 10000, 0.48],
          6: [-2.5, 10000, 0.475],
          7: [-3, 10000, 0.47],
        },
      },
    },
  };

  const result = analyzePool('top', profiles, [10, 11], champions, {}, { priorGames: 0 });
  assert.equal(result.redundancies.length, 1);
  assert.equal(result.redundancies[0].redundant, true);
  assert.ok(result.redundancies[0].correlation > 0.99);
  assert.deepEqual(result.redundancies[0].sharedCounters, [1, 2, 3]);

  // Champion 12 should be recommended as the top gap-filler addition.
  assert.equal(result.recommendedAdditions[0].id, 12);
  assert.ok(result.recommendedAdditions[0].downsideRelief > 0.5);
  assert.equal(result.recommendedAdditions[0].holesFixed, 3);
});

test('pool analysis surfaces best blind pick and flags pools lacking a safe blind pick', () => {
  const champions = [1, 2, 3, 4, 5].map((id) => makeChamp(id, 20));
  const makeProfile = (id, scale) => {
    const pairs = Object.fromEntries(
      [1, 2, 3, 4, 5].map((cid, i) => [cid, [(i - 2) * scale, 10001, 0.5]]),
    );
    return {
      id,
      role: 'jungle',
      wr: 0.5,
      games: 10000,
      enemy: Object.fromEntries(ROLES.map((r) => [r, structuredClone(pairs)])),
      ally: Object.fromEntries(
        ROLES.filter((r) => r !== 'jungle').map((r) => [r, structuredClone(pairs)]),
      ),
    };
  };
  const profiles = {
    90: makeProfile(90, 0),
    91: makeProfile(91, 1),
    92: makeProfile(92, 2),
  };
  const blind = roleBlindability(profiles, champions);

  const riskyPool = analyzePool('jungle', profiles, [92], champions, blind);
  assert.equal(riskyPool.bestBlind?.id, 92);
  assert.equal(riskyPool.needsBlindPick, true);

  const safePool = analyzePool('jungle', profiles, [90, 92], champions, blind);
  assert.equal(safePool.bestBlind?.id, 90);
  assert.equal(safePool.needsBlindPick, false);
});

test('lane coverage uses 0.0 pp cutoff and caps display at 99% when any gap remains', () => {
  const champions = [
    makeChamp(1, 0.5),
    makeChamp(2, 99.5),
    makeChamp(3, 50),
  ];
  const profiles = {
    10: {
      id: 10,
      role: 'top',
      wr: 0.5,
      games: 10000,
      enemy: {
        top: {
          1: [-0.4, 10000, 0.496],
          2: [1.5, 10000, 0.515],
          3: [0.0, 10000, 0.5],
        },
      },
    },
  };
  const result = analyzePool('top', profiles, [10], champions, {}, { priorGames: 0 });
  assert.equal(result.gapCount, 1);
  assert.ok(result.coveredShare > 0.995);
  assert.equal(result.coveredPercent, 99);
});

test('shared weaknesses correlate across cross-role enemy and ally slots', () => {
  const champions = [1, 2, 3, 4, 5].map((id) => makeChamp(id, 20));
  const shared = {
    1: [-2.5, 10000, 0.475],
    2: [-2.0, 10000, 0.48],
    3: [0.0, 10000, 0.5],
    4: [2.0, 10000, 0.52],
    5: [2.5, 10000, 0.525],
  };
  const profiles = {
    10: {
      id: 10,
      role: 'support',
      wr: 0.5,
      games: 10000,
      enemy: { bottom: shared },
      ally: { bottom: shared },
    },
    11: {
      id: 11,
      role: 'support',
      wr: 0.5,
      games: 10000,
      enemy: { bottom: shared },
      ally: { bottom: shared },
    },
  };
  const result = analyzePool('support', profiles, [10, 11], champions, {}, { priorGames: 0 });
  assert.equal(result.redundancies.length, 1);
  assert.equal(result.redundancies[0].redundant, true);
  assert.equal(result.redundancies[0].sharedCounters.length, 4);
});
