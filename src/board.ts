// 盤面・ルールのコアロジック（DOM 非依存。Web Worker からも使う）

export const SIZE = 16;
export const CELLS = SIZE * SIZE;

/** 方向: 0=上, 1=右, 2=下, 3=左 */
export type Dir = 0 | 1 | 2 | 3;
export const DIRS: readonly Dir[] = [0, 1, 2, 3];
/** 各方向の壁ビット */
export const WALL_BIT = [1, 2, 4, 8] as const;
const DX = [0, 1, 0, -1] as const;
const DY = [-1, 0, 1, 0] as const;
export const OPPOSITE: readonly Dir[] = [2, 3, 0, 1];
/** 方向ごとの index 差分 */
export const STEP = [-SIZE, 1, SIZE, -1] as const;

export const ROBOT_COUNT = 4;
/** ロボット色: 0=赤, 1=緑, 2=青, 3=黄 */
export type RobotColor = 0 | 1 | 2 | 3;
export type Shape = 'circle' | 'triangle' | 'square' | 'diamond' | 'star';
export const SHAPES: readonly Shape[] = ['circle', 'triangle', 'square', 'diamond'];

export interface Target {
  cell: number;
  /** -1 はどの色のロボットでも OK のワイルドターゲット */
  color: RobotColor | -1;
  shape: Shape;
}

export interface Board {
  /** 各マスの壁ビットマスク（隣接マスとは常に対称） */
  walls: Uint8Array;
  targets: Target[];
}

export const idx = (x: number, y: number): number => y * SIZE + x;
export const xy = (i: number): [number, number] => [i % SIZE, Math.floor(i / SIZE)];

export const CENTER_CELLS: readonly number[] = [idx(7, 7), idx(8, 7), idx(7, 8), idx(8, 8)];
export const isCenter = (i: number): boolean => CENTER_CELLS.includes(i);

export function neighbor(i: number, d: Dir): number {
  const [x, y] = xy(i);
  const nx = x + DX[d];
  const ny = y + DY[d];
  if (nx < 0 || ny < 0 || nx >= SIZE || ny >= SIZE) return -1;
  return idx(nx, ny);
}

/** i の d 側に壁を置く（反対側のマスにも対称に置く） */
export function addWall(walls: Uint8Array, i: number, d: Dir): void {
  walls[i] |= WALL_BIT[d];
  const n = neighbor(i, d);
  if (n >= 0) walls[n] |= WALL_BIT[OPPOSITE[d]];
}

/**
 * ロボット r を方向 d に動かしたときの停止位置を返す。
 * robots は各ロボットの現在位置。動けない場合は元の位置を返す。
 */
export function slide(walls: Uint8Array, robots: ArrayLike<number>, r: number, d: Dir): number {
  let c = robots[r];
  const bit = WALL_BIT[d];
  const step = STEP[d];
  for (;;) {
    if (walls[c] & bit) return c;
    const n = c + step;
    for (let k = 0; k < robots.length; k++) {
      if (robots[k] === n) return c;
    }
    c = n;
  }
}

// ---------- 乱数 ----------

export type Rng = () => number;

/** シード付き乱数（mulberry32） */
export function makeRng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const randInt = (rng: Rng, n: number): number => Math.floor(rng() * n);

export function shuffle<T>(arr: T[], rng: Rng): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = randInt(rng, i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// ---------- 盤面生成 ----------

/**
 * ランダムな盤面を作る。
 * - 外周と中央 2x2 は壁で囲う
 * - 4 つの象限それぞれに L 字の壁（ターゲット付き）を 4 つ、外周から伸びる壁を 2 つ
 * - どこか 1 つの象限にワイルドターゲットを追加（計 17 ターゲット）
 */
export function generateBoard(rng: Rng): Board {
  for (;;) {
    const b = tryGenerateBoard(rng);
    if (b) return b;
  }
}

export function tryGenerateBoard(rng: Rng): Board | null {
  const walls = new Uint8Array(CELLS);
  // 外周
  for (let k = 0; k < SIZE; k++) {
    addWall(walls, idx(k, 0), 0);
    addWall(walls, idx(SIZE - 1, k), 1);
    addWall(walls, idx(k, SIZE - 1), 2);
    addWall(walls, idx(0, k), 3);
  }
  // 中央ブロック
  addWall(walls, idx(7, 7), 0);
  addWall(walls, idx(8, 7), 0);
  addWall(walls, idx(8, 7), 1);
  addWall(walls, idx(8, 8), 1);
  addWall(walls, idx(8, 8), 2);
  addWall(walls, idx(7, 8), 2);
  addWall(walls, idx(7, 8), 3);
  addWall(walls, idx(7, 7), 3);

  // 色×形 16 通りを象限に割り振る（各象限に全色・全形が 1 つずつ）
  const shapeOrder = shuffle([...SHAPES], rng);
  const quadrantTargets: Array<Array<{ color: RobotColor | -1; shape: Shape }>> = [[], [], [], []];
  for (let q = 0; q < 4; q++) {
    for (let c = 0; c < 4; c++) {
      quadrantTargets[q].push({ color: c as RobotColor, shape: shapeOrder[(c + q) % 4] });
    }
  }
  quadrantTargets[randInt(rng, 4)].push({ color: -1, shape: 'star' });

  const used = new Set<number>(); // L 字を置いたマス（近接禁止判定用）
  const targets: Target[] = [];

  for (let q = 0; q < 4; q++) {
    const ox = (q % 2) * 8;
    const oy = Math.floor(q / 2) * 8;
    for (const t of quadrantTargets[q]) {
      let placed = false;
      for (let attempt = 0; attempt < 200 && !placed; attempt++) {
        const lx = 1 + randInt(rng, 6);
        const ly = 1 + randInt(rng, 6);
        const x = ox + lx;
        const y = oy + ly;
        const cell = idx(x, y);
        if (isCenter(cell)) continue;
        // 中央ブロックに接するマスは避ける
        if (x >= 6 && x <= 9 && y >= 6 && y <= 9) continue;
        let tooClose = false;
        for (const u of used) {
          const [ux, uy] = xy(u);
          if (Math.abs(ux - x) <= 1 && Math.abs(uy - y) <= 1) {
            tooClose = true;
            break;
          }
        }
        if (tooClose) continue;
        const d1 = randInt(rng, 4) as Dir;
        const d2 = ((d1 + 1) % 4) as Dir;
        addWall(walls, cell, d1);
        addWall(walls, cell, d2);
        used.add(cell);
        targets.push({ cell, color: t.color, shape: t.shape });
        placed = true;
      }
      if (!placed) return null;
    }

    // 外周から伸びる壁: 上下の辺に 1 つ、左右の辺に 1 つ
    const edgeY = oy === 0 ? 0 : SIZE - 1;
    const edgeX = ox === 0 ? 0 : SIZE - 1;
    if (!placeEdgeWall(walls, used, rng, (k) => idx(ox + k, edgeY), 1)) return null;
    if (!placeEdgeWall(walls, used, rng, (k) => idx(edgeX, oy + k), 2)) return null;
  }

  return { walls, targets };
}

/** 辺沿いのマス k(=2..5) の、方向 d 側に壁を置く */
function placeEdgeWall(
  walls: Uint8Array,
  used: Set<number>,
  rng: Rng,
  cellAt: (k: number) => number,
  d: Dir,
): boolean {
  for (let attempt = 0; attempt < 50; attempt++) {
    const k = 2 + randInt(rng, 4);
    const cell = cellAt(k);
    const n = cellAt(k + 1);
    const [cx, cy] = xy(cell);
    let near = false;
    for (const u of used) {
      const [ux, uy] = xy(u);
      if (Math.abs(ux - cx) <= 1 && Math.abs(uy - cy) <= 1) near = true;
    }
    if (near) continue;
    if (walls[cell] & WALL_BIT[d]) continue;
    addWall(walls, cell, d);
    used.add(cell);
    used.add(n);
    return true;
  }
  return false;
}

/** ロボットの初期配置（中央・ターゲット上・重複を避ける） */
export function placeRobots(board: Board, rng: Rng): number[] {
  const forbidden = new Set<number>([...CENTER_CELLS, ...board.targets.map((t) => t.cell)]);
  const robots: number[] = [];
  while (robots.length < ROBOT_COUNT) {
    const c = randInt(rng, CELLS);
    if (forbidden.has(c) || robots.includes(c)) continue;
    robots.push(c);
  }
  return robots;
}

/** ロボット r が target に到達したらクリア */
export function isGoal(target: Target, r: number, cell: number): boolean {
  return cell === target.cell && (target.color === -1 || target.color === r);
}
