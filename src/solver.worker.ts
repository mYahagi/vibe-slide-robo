// ソルバーを UI スレッドから切り離して実行する Web Worker
import type { Target } from './board';
import { solve } from './solver';

export interface SolveRequest {
  id: number;
  walls: Uint8Array;
  robots: number[];
  target: Target;
}

export interface SolveResponse {
  id: number;
  moves: { robot: number; dir: 0 | 1 | 2 | 3 }[] | null;
  aborted: boolean;
  ms: number;
}

self.onmessage = (e: MessageEvent<SolveRequest>) => {
  const { id, walls, robots, target } = e.data;
  const t0 = performance.now();
  const result = solve(walls, robots, target);
  const res: SolveResponse = { id, ...result, ms: performance.now() - t0 };
  (self as unknown as Worker).postMessage(res);
};
