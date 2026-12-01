import { isChampionId, isRecord } from '../web/src/domain/types';

export const CURRENT_GAME_PATH = '/v1/current-game';

export const LEAGUE_SERVERS = [
  ['na1', 'americas', 'North America'],
  ['euw1', 'europe', 'Europe West'],
  ['eun1', 'europe', 'Europe Nordic & East'],
  ['kr', 'asia', 'Korea'],
  ['br1', 'americas', 'Brazil'],
  ['jp1', 'asia', 'Japan'],
  ['la1', 'americas', 'Latin America North'],
  ['la2', 'americas', 'Latin America South'],
  ['oc1', 'asia', 'Oceania'],
  ['ru', 'europe', 'Russia'],
  ['sg2', 'asia', 'Southeast Asia'],
  ['tw2', 'asia', 'Taiwan, Hong Kong & Macau'],
  ['tr1', 'europe', 'Türkiye'],
  ['vn2', 'asia', 'Vietnam'],
] as const;

export type CurrentGame = {
  focus: number;
  allies: number[];
  enemies: number[];
  bans: number[];
};

export function parseRiotId(value: string): [gameName: string, tagLine: string] | null {
  const match = /^([\p{L}\p{M}\p{N}\p{Zs}]{1,40})#([\p{L}\p{M}\p{N}]{1,12})$/u.exec(value.trim());
  const name = match?.[1].trim();
  return name && match ? [name, match[2]] : null;
}

export function readCurrentGame(value: unknown): CurrentGame | null {
  if (!isRecord(value)) return null;
  const { focus, allies, enemies, bans } = value;
  if (!isChampionId(focus) || !Array.isArray(allies) || !Array.isArray(enemies) ||
      allies.length !== 5 || enemies.length !== 5 || !allies.includes(focus) ||
      !Array.isArray(bans) || bans.length > 10) return null;
  const ids: unknown[] = [...allies, ...enemies, ...bans];
  if (!ids.every(isChampionId) || new Set(ids).size !== ids.length) return null;
  return { focus, allies, enemies, bans };
}
