import { describe, expect, it } from 'vitest';
import {
  CELLS, CENTER_CELLS, DIRS, WALL_BIT, OPPOSITE, generateBoard, idx, isGoal, makeRng, neighbor, placeRobots, slide,
  type Target,
} from './board';
import { solve } from './solver';

/** 幅優先探索による素朴な最短手数（検証用） */
function bfs(walls: Uint8Array, start: number[], target: Target, maxDepth: number): number | null {
  const key = (r: number[]) => r.join(',');
  let frontier = [start];
  const seen = new Set([key(start)]);
  for (let depth = 1; depth <= maxDepth; depth++) {
    const next: number[][] = [];
    for (const s of frontier) {
      for (let r = 0; r < s.length; r++) {
        for (const d of DIRS) {
          const to = slide(walls, s, r, d);
          if (to === s[r]) continue;
          if (isGoal(target, r, to)) return depth;
          const ns = s.slice();
          ns[r] = to;
          const k = key(ns);
          if (!seen.has(k)) { seen.add(k); next.push(ns); }
        }
      }
    }
    frontier = next;
  }
  return null;
}

describe('board', () => {
  it('walls are symmetric and the border is closed', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const b = generateBoard(makeRng(seed));
      expect(b.targets).toHaveLength(17);
      for (let c = 0; c < CELLS; c++) {
        for (const d of DIRS) {
          const n = neighbor(c, d);
          if (n < 0) expect(b.walls[c] & WALL_BIT[d]).toBeTruthy();
          else expect(!!(b.walls[c] & WALL_BIT[d])).toBe(!!(b.walls[n] & WALL_BIT[OPPOSITE[d]]));
        }
      }
      for (const t of b.targets) expect(CENTER_CELLS).not.toContain(t.cell);
    }
  });

  it('slide stops at walls and robots', () => {
    const walls = generateBoard(makeRng(1)).walls.fill(0);
    for (let k = 0; k < 16; k++) {
      walls[idx(k, 0)] |= 1; walls[idx(15, k)] |= 2; walls[idx(k, 15)] |= 4; walls[idx(0, k)] |= 8;
    }
    const robots = [idx(0, 0), idx(5, 0), idx(0, 9), idx(9, 9)];
    expect(slide(walls, robots, 0, 1)).toBe(idx(4, 0));
    expect(slide(walls, robots, 0, 2)).toBe(idx(0, 8));
    expect(slide(walls, robots, 3, 1)).toBe(idx(15, 9));
    expect(slide(walls, robots, 0, 0)).toBe(idx(0, 0));
  });
});

describe('solver', () => {
  it('matches brute-force BFS on small cases', () => {
    let checked = 0;
    for (let seed = 1; seed <= 15; seed++) {
      const rng = makeRng(seed);
      const b = generateBoard(rng);
      const robots = placeRobots(b, rng);
      const target = b.targets[seed % 17];
      const expected = bfs(b.walls, robots, target, 5);
      const res = solve(b.walls, robots, target, { maxDepth: 5 });
      if (expected === null) {
        expect(res.moves).toBeNull();
        continue;
      }
      checked++;
      expect(res.moves).not.toBeNull();
      expect(res.moves!.length).toBe(expected);
      // 手順を再生して本当にゴールするか
      const r = robots.slice();
      let last = -1;
      for (const m of res.moves!) { r[m.robot] = slide(b.walls, r, m.robot, m.dir); last = m.robot; }
      expect(isGoal(target, last, r[last])).toBe(true);
    }
    expect(checked).toBeGreaterThan(3);
  });
});
