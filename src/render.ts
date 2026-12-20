// Canvas 描画
import { type Board, CELLS, CENTER_CELLS, SIZE, type Shape, type Target, WALL_BIT, xy } from './board';

export const ROBOT_COLORS = ['#e5484d', '#30a46c', '#3e63dd', '#f0b100'] as const;
export const ROBOT_NAMES = ['赤', '緑', '青', '黄'] as const;
const RAINBOW = ['#e5484d', '#f0b100', '#30a46c', '#3e63dd'];

export interface RobotView {
  /** 描画位置（アニメーション中は小数） */
  x: number;
  y: number;
}

export interface RenderState {
  board: Board;
  robots: RobotView[];
  selected: number;
  target: Target | null;
  /** 手順のなぞり（ロボットごとの軌跡） */
  trails: { robot: number; from: number; to: number }[];
  celebrate: number; // 0..1 クリア演出
}

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  cell = 40;

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
  }

  resize(cssSize: number): void {
    const dpr = window.devicePixelRatio || 1;
    this.canvas.style.width = `${cssSize}px`;
    this.canvas.style.height = `${cssSize}px`;
    this.canvas.width = Math.round(cssSize * dpr);
    this.canvas.height = Math.round(cssSize * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.cell = cssSize / SIZE;
  }

  /** CSS ピクセル座標 → マス座標（小数） */
  toCell(px: number, py: number): [number, number] {
    return [px / this.cell, py / this.cell];
  }

  draw(s: RenderState): void {
    const { ctx, cell } = this;
    const W = cell * SIZE;
    ctx.clearRect(0, 0, W, W);

    // マス
    for (let i = 0; i < CELLS; i++) {
      const [x, y] = xy(i);
      ctx.fillStyle = (x + y) % 2 === 0 ? '#f4efe6' : '#efe8dc';
      ctx.fillRect(x * cell, y * cell, cell, cell);
    }
    // グリッド線
    ctx.strokeStyle = 'rgba(80, 60, 40, 0.12)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let k = 1; k < SIZE; k++) {
      ctx.moveTo(k * cell, 0);
      ctx.lineTo(k * cell, W);
      ctx.moveTo(0, k * cell);
      ctx.lineTo(W, k * cell);
    }
    ctx.stroke();

    // 中央ブロック
    const [cx, cy] = xy(CENTER_CELLS[0]);
    ctx.fillStyle = '#2b2a33';
    roundRect(ctx, cx * cell + 2, cy * cell + 2, cell * 2 - 4, cell * 2 - 4, cell * 0.25);
    ctx.fill();
    if (s.target) {
      ctx.fillStyle = '#f4efe6';
      roundRect(ctx, cx * cell + cell * 0.3, cy * cell + cell * 0.3, cell * 1.4, cell * 1.4, cell * 0.2);
      ctx.fill();
      drawTargetMark(ctx, s.target, (cx + 1) * cell, (cy + 1) * cell, cell * 1.1, 1);
    }

    // ターゲット
    for (const t of s.board.targets) {
      const [x, y] = xy(t.cell);
      const active = s.target === t;
      if (active) {
        const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 250);
        ctx.fillStyle = `rgba(255, 220, 120, ${0.45 + 0.35 * pulse})`;
        ctx.fillRect(x * cell, y * cell, cell, cell);
      }
      drawTargetMark(ctx, t, (x + 0.5) * cell, (y + 0.5) * cell, cell * 0.62, active ? 1 : 0.35);
    }

    // 軌跡
    for (const tr of s.trails) {
      const [fx, fy] = xy(tr.from);
      const [tx, ty] = xy(tr.to);
      ctx.strokeStyle = ROBOT_COLORS[tr.robot];
      ctx.globalAlpha = 0.35;
      ctx.lineWidth = cell * 0.14;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo((fx + 0.5) * cell, (fy + 0.5) * cell);
      ctx.lineTo((tx + 0.5) * cell, (ty + 0.5) * cell);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // 壁
    ctx.strokeStyle = '#2b2a33';
    ctx.lineWidth = Math.max(3, cell * 0.12);
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let i = 0; i < CELLS; i++) {
      const w = s.board.walls[i];
      const [x, y] = xy(i);
      const x0 = x * cell;
      const y0 = y * cell;
      // 上と左だけ描けば対称性で全て描ける（外周の右・下は別途）
      if (w & WALL_BIT[0]) line(ctx, x0, y0, x0 + cell, y0);
      if (w & WALL_BIT[3]) line(ctx, x0, y0, x0, y0 + cell);
      if (x === SIZE - 1 && w & WALL_BIT[1]) line(ctx, x0 + cell, y0, x0 + cell, y0 + cell);
      if (y === SIZE - 1 && w & WALL_BIT[2]) line(ctx, x0, y0 + cell, x0 + cell, y0 + cell);
    }
    ctx.stroke();

    // ロボット
    s.robots.forEach((r, i) => drawRobot(ctx, i, (r.x + 0.5) * cell, (r.y + 0.5) * cell, cell, i === s.selected));

    // クリア演出
    if (s.celebrate > 0 && s.target) {
      const [x, y] = xy(s.target.cell);
      const p = 1 - s.celebrate;
      ctx.strokeStyle = `rgba(240, 177, 0, ${s.celebrate})`;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc((x + 0.5) * cell, (y + 0.5) * cell, cell * (0.5 + p * 2.5), 0, Math.PI * 2);
      ctx.stroke();
    }
  }
}

function line(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number): void {
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function shapePath(ctx: CanvasRenderingContext2D, shape: Shape, cx: number, cy: number, size: number): void {
  const r = size / 2;
  ctx.beginPath();
  switch (shape) {
    case 'circle':
      ctx.arc(cx, cy, r * 0.8, 0, Math.PI * 2);
      break;
    case 'square':
      ctx.rect(cx - r * 0.72, cy - r * 0.72, r * 1.44, r * 1.44);
      break;
    case 'triangle':
      ctx.moveTo(cx, cy - r * 0.9);
      ctx.lineTo(cx + r * 0.9, cy + r * 0.7);
      ctx.lineTo(cx - r * 0.9, cy + r * 0.7);
      ctx.closePath();
      break;
    case 'diamond':
      ctx.moveTo(cx, cy - r);
      ctx.lineTo(cx + r * 0.8, cy);
      ctx.lineTo(cx, cy + r);
      ctx.lineTo(cx - r * 0.8, cy);
      ctx.closePath();
      break;
    case 'star':
      for (let k = 0; k < 10; k++) {
        const a = -Math.PI / 2 + (k * Math.PI) / 5;
        const rr = k % 2 === 0 ? r : r * 0.45;
        const px = cx + Math.cos(a) * rr;
        const py = cy + Math.sin(a) * rr;
        if (k === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      break;
  }
}

export function drawTargetMark(
  ctx: CanvasRenderingContext2D,
  t: Target,
  cx: number,
  cy: number,
  size: number,
  alpha: number,
): void {
  ctx.save();
  ctx.globalAlpha = alpha;
  shapePath(ctx, t.shape, cx, cy, size);
  if (t.color === -1) {
    const g = ctx.createConicGradient(0, cx, cy);
    RAINBOW.forEach((c, i) => g.addColorStop(i / RAINBOW.length, c));
    g.addColorStop(1, RAINBOW[0]);
    ctx.fillStyle = g;
  } else {
    ctx.fillStyle = ROBOT_COLORS[t.color];
  }
  ctx.fill();
  ctx.lineWidth = Math.max(1, size * 0.06);
  ctx.strokeStyle = 'rgba(43, 42, 51, 0.6)';
  ctx.stroke();
  ctx.restore();
}

function drawRobot(
  ctx: CanvasRenderingContext2D,
  i: number,
  cx: number,
  cy: number,
  cell: number,
  selected: boolean,
): void {
  const r = cell * 0.36;
  if (selected) {
    ctx.fillStyle = 'rgba(43, 42, 51, 0.15)';
    ctx.beginPath();
    ctx.arc(cx, cy, r * 1.35, 0, Math.PI * 2);
    ctx.fill();
  }
  // 影
  ctx.fillStyle = 'rgba(0,0,0,0.2)';
  ctx.beginPath();
  ctx.ellipse(cx, cy + r * 0.85, r * 0.85, r * 0.3, 0, 0, Math.PI * 2);
  ctx.fill();
  // 胴体（角丸の四角）
  ctx.fillStyle = ROBOT_COLORS[i];
  ctx.strokeStyle = '#2b2a33';
  ctx.lineWidth = Math.max(1.5, cell * 0.05);
  ctx.beginPath();
  ctx.roundRect(cx - r, cy - r * 0.9, r * 2, r * 1.8, r * 0.5);
  ctx.fill();
  ctx.stroke();
  // アンテナ
  ctx.beginPath();
  ctx.moveTo(cx, cy - r * 0.9);
  ctx.lineTo(cx, cy - r * 1.25);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy - r * 1.3, r * 0.14, 0, Math.PI * 2);
  ctx.fillStyle = '#2b2a33';
  ctx.fill();
  // 目（バイザー）
  ctx.fillStyle = '#fdfbf7';
  ctx.beginPath();
  ctx.roundRect(cx - r * 0.65, cy - r * 0.45, r * 1.3, r * 0.6, r * 0.3);
  ctx.fill();
  ctx.fillStyle = '#2b2a33';
  ctx.beginPath();
  ctx.arc(cx - r * 0.3, cy - r * 0.15, r * 0.13, 0, Math.PI * 2);
  ctx.arc(cx + r * 0.3, cy - r * 0.15, r * 0.13, 0, Math.PI * 2);
  ctx.fill();
  if (selected) {
    ctx.strokeStyle = '#fdfbf7';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 1.35, 0, Math.PI * 2);
    ctx.stroke();
  }
}
