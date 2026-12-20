// 進捗の保存と復元（localStorage）
//
// 盤面そのものは盤面番号（シード）から毎回同じものが作れるので、保存するのは
// 「どこまで進んだか」「各ステージの成績」「各ステージ開始時のロボット位置」
// 「今のステージでの手順」「各ステージで解いた自分の手数」だけ。盤面番号ごとに別々に保存する。

import { CELLS, ROBOT_COUNT } from './board';

export type RoundResult = 'optimal' | 'solved' | 'skipped' | null;

export interface HistoryEntry {
  robot: number;
  from: number;
  to: number;
}

export interface SavedGame {
  seed: number;
  /** 今いるステージ（0 始まり） */
  round: number;
  /** ステージごとの成績 */
  results: RoundResult[];
  /** ステージごとの、クリアした中で一番少ない自分の手数（未クリアは null） */
  moves: (number | null)[];
  /** ステージごとの最短手数（クリアしたときに分かっていた値。未クリアは null） */
  optimal: (number | null)[];
  /** ステージごとの開始時のロボット位置（まだ到達していないステージは null） */
  starts: (number[] | null)[];
  /** 今のロボット位置 */
  robots: number[];
  /** 今のステージで動かした手順 */
  history: HistoryEntry[];
  /** 今のステージをクリア済みか */
  cleared: boolean;
}

/** localStorage と同じ形のもの（テストでは差し替える） */
export type KeyValueStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const PREFIX = 'slide-robo:v1:';
const GAME_KEY = (seed: number) => `${PREFIX}game:${seed}`;
const SEEDS_KEY = `${PREFIX}seeds`; // 最近遊んだ盤面番号（新しい順）
/** 保存しておく盤面の数（古いものから消す） */
export const MAX_SAVED_GAMES = 20;

const RANK: Record<string, number> = { optimal: 3, solved: 2, skipped: 1 };

/** 成績を比べて良いほうを返す（最短 > クリア > スキップ > 未挑戦） */
export function betterResult(a: RoundResult, b: RoundResult): RoundResult {
  return (RANK[b ?? ''] ?? 0) > (RANK[a ?? ''] ?? 0) ? b : a;
}

export function saveGame(storage: KeyValueStorage, game: SavedGame): void {
  try {
    storage.setItem(GAME_KEY(game.seed), JSON.stringify(game));
    const seeds = [game.seed, ...readSeeds(storage).filter((s) => s !== game.seed)];
    for (const old of seeds.slice(MAX_SAVED_GAMES)) storage.removeItem(GAME_KEY(old));
    storage.setItem(SEEDS_KEY, JSON.stringify(seeds.slice(0, MAX_SAVED_GAMES)));
  } catch {
    // 容量オーバーやプライベートブラウズなどで保存できなくても、ゲームは続けられる
  }
}

/** 保存された進捗を読む。無い・壊れている・盤面と合わない場合は null */
export function loadGame(storage: KeyValueStorage, seed: number, roundCount: number): SavedGame | null {
  try {
    const raw = storage.getItem(GAME_KEY(seed));
    if (!raw) return null;
    const g = JSON.parse(raw) as SavedGame;
    // 手数の記録を追加する前に保存されたデータにも対応する
    if (g && g.moves === undefined) g.moves = Array(roundCount).fill(null);
    if (g && g.optimal === undefined) g.optimal = Array(roundCount).fill(null);
    return isValidGame(g, seed, roundCount) ? g : null;
  } catch {
    return null;
  }
}

/** その盤面の進捗を消す（最初からやり直すとき） */
export function clearGame(storage: KeyValueStorage, seed: number): void {
  try {
    storage.removeItem(GAME_KEY(seed));
    storage.setItem(SEEDS_KEY, JSON.stringify(readSeeds(storage).filter((s) => s !== seed)));
  } catch {
    // 消せなくてもゲームは続けられる
  }
}

/** 最後に遊んだ盤面番号 */
export function loadLastSeed(storage: KeyValueStorage): number | null {
  try {
    return readSeeds(storage)[0] ?? null;
  } catch {
    return null;
  }
}

function readSeeds(storage: KeyValueStorage): number[] {
  const raw = storage.getItem(SEEDS_KEY);
  if (!raw) return [];
  const list: unknown = JSON.parse(raw);
  return Array.isArray(list) ? list.filter((s): s is number => Number.isInteger(s) && s >= 0) : [];
}

const isCell = (c: unknown): c is number => Number.isInteger(c) && (c as number) >= 0 && (c as number) < CELLS;
const isCounts = (a: unknown, len: number): boolean =>
  Array.isArray(a) && a.length === len && a.every((n) => n === null || (Number.isInteger(n) && n > 0));
const isRobots = (r: unknown): r is number[] => Array.isArray(r) && r.length === ROBOT_COUNT && r.every(isCell);

function isValidGame(g: SavedGame, seed: number, roundCount: number): boolean {
  if (!g || g.seed !== seed) return false;
  if (!Number.isInteger(g.round) || g.round < 0 || g.round >= roundCount) return false;
  if (!Array.isArray(g.results) || g.results.length !== roundCount) return false;
  if (!g.results.every((r) => r === null || r in RANK)) return false;
  if (!isCounts(g.moves, roundCount) || !isCounts(g.optimal, roundCount)) return false;
  if (!Array.isArray(g.starts) || g.starts.length !== roundCount) return false;
  if (!g.starts.every((s) => s === null || isRobots(s))) return false;
  if (!g.starts[g.round]) return false;
  if (!isRobots(g.robots)) return false;
  if (!Array.isArray(g.history)) return false;
  if (!g.history.every((h) => Number.isInteger(h?.robot) && h.robot >= 0 && h.robot < ROBOT_COUNT && isCell(h.from) && isCell(h.to)))
    return false;
  return typeof g.cleared === 'boolean';
}
