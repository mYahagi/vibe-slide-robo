// 最短手数ソルバー（IDA* + 置換表）
import { CELLS, DIRS, type Dir, type Target, STEP, WALL_BIT, isGoal, slide } from './board';

export interface Move {
  robot: number;
  dir: Dir;
}

export interface SolveResult {
  /** 最短手順。見つからなければ null */
  moves: Move[] | null;
  /** 探索を打ち切ったか */
  aborted: boolean;
}

/**
 * ロボット同士の衝突を無視し「直線上のどこでも止まれる」と緩和したときの、
 * 各マスからターゲットまでの最小手数。実際の手数の下界になる（許容的ヒューリスティック）。
 */
export function lowerBounds(walls: Uint8Array, targetCell: number): Uint8Array {
  const dist = new Uint8Array(CELLS).fill(255);
  dist[targetCell] = 0;
  const queue = [targetCell];
  for (let qi = 0; qi < queue.length; qi++) {
    const c = queue[qi];
    const nd = dist[c] + 1;
    for (const d of DIRS) {
      // c から d 方向に壁にぶつかるまでのマスは、c へ 1 手で届きうる
      let p = c;
      while (!(walls[p] & WALL_BIT[d])) {
        p += STEP[d];
        if (dist[p] === 255) {
          dist[p] = nd;
          queue.push(p);
        }
      }
    }
  }
  return dist;
}

export function solve(
  walls: Uint8Array,
  start: readonly number[],
  target: Target,
  opts: { maxDepth?: number; maxNodes?: number } = {},
): SolveResult {
  const maxDepth = opts.maxDepth ?? 30;
  const maxNodes = opts.maxNodes ?? 30_000_000;
  const lb = lowerBounds(walls, target.cell);
  const n = start.length;
  const robots = Int32Array.from(start);
  const anyColor = target.color === -1;

  const heuristic = (): number => {
    if (anyColor) {
      let h = 255;
      for (let r = 0; r < n; r++) {
        // ターゲット上に既にいるロボットは一度離れて戻る必要があるので 0 にはしない
        const v = lb[robots[r]] === 0 ? 1 : lb[robots[r]];
        if (v < h) h = v;
      }
      return h;
    }
    const v = lb[robots[target.color]];
    return v === 0 ? 1 : v;
  };

  // 状態キー: 目的ロボット以外は区別不要なので並べ替えて正規化
  const sortBuf = new Int32Array(n);
  const keyOf = (): number => {
    if (anyColor) {
      sortBuf.set(robots);
      sortBuf.sort();
      return (sortBuf[0] | (sortBuf[1] << 8) | (sortBuf[2] << 16) | (sortBuf[3] << 24)) >>> 0;
    }
    const tc = target.color as number;
    let k = 0;
    for (let r = 0; r < n; r++) if (r !== tc) sortBuf[k++] = robots[r];
    const others = sortBuf.subarray(0, k).sort();
    return (robots[tc] | (others[0] << 8) | (others[1] << 16) | (others[2] << 24)) >>> 0;
  };

  if (heuristic() >= 255) return { moves: null, aborted: false };

  const path: Move[] = [];
  let nodes = 0;
  let aborted = false;
  let seen = new Map<number, number>();

  const dfs = (g: number, limit: number): boolean => {
    for (let r = 0; r < n; r++) {
      const from = robots[r];
      for (const d of DIRS) {
        const to = slide(walls, robots, r, d);
        if (to === from) continue;
        if (++nodes > maxNodes) {
          aborted = true;
          return false;
        }
        robots[r] = to;
        path.push({ robot: r, dir: d });
        if (isGoal(target, r, to)) return true;
        if (g + 1 + heuristic() <= limit) {
          const key = keyOf();
          const prev = seen.get(key);
          if (prev === undefined || prev > g + 1) {
            seen.set(key, g + 1);
            if (dfs(g + 1, limit)) return true;
            if (aborted) return false;
          }
        }
        path.pop();
        robots[r] = from;
      }
    }
    return false;
  };

  for (let limit = Math.max(1, heuristic()); limit <= maxDepth; limit++) {
    seen = new Map();
    seen.set(keyOf(), 0);
    if (dfs(0, limit)) return { moves: path.slice(), aborted: false };
    if (aborted) return { moves: null, aborted: true };
  }
  return { moves: null, aborted: false };
}
