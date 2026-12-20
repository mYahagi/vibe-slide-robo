// URL の # 以降の読み書き。
//   #338839           … 盤面番号だけ（17 ステージを通しで遊ぶ）
//   #338839-4-1a2b3c4d … 盤面番号・ステージ番号（1 始まり）・開始時のロボット位置（1 台 2 桁の 16 進数）
import { CELLS, CENTER_CELLS, ROBOT_COUNT } from './board';

export type HashState =
  | { kind: 'game'; seed: number }
  | { kind: 'stage'; seed: number; round: number; robots: number[] };

/** round は 0 始まりで受け取り、URL には 1 始まりで書く */
export function stageHash(seed: number, round: number, robots: number[]): string {
  const cells = robots.map((c) => c.toString(16).padStart(2, '0')).join('');
  return `${seed}-${round + 1}-${cells}`;
}

/** # 以降（# は付いていてもいなくてもよい）を読む。読めなければ null */
export function parseHash(hash: string, roundCount: number): HashState | null {
  const s = hash.replace(/^#/, '');
  const m = /^(\d{1,9})(?:-(\d{1,3})-([0-9a-f]+))?$/i.exec(s);
  if (!m) return null;
  const seed = Number(m[1]);
  if (m[2] === undefined) return { kind: 'game', seed };

  const round = Number(m[2]) - 1;
  if (round < 0 || round >= roundCount) return null;
  if (m[3].length !== ROBOT_COUNT * 2) return null;
  const robots: number[] = [];
  for (let i = 0; i < ROBOT_COUNT; i++) robots.push(parseInt(m[3].slice(i * 2, i * 2 + 2), 16));
  // 盤の外・中央のブロック・重なりはありえない配置なので受け付けない
  const center = new Set<number>(CENTER_CELLS);
  if (robots.some((c) => c >= CELLS || center.has(c))) return null;
  if (new Set(robots).size !== robots.length) return null;
  return { kind: 'stage', seed, round, robots };
}
