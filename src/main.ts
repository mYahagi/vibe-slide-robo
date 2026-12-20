import './style.css';
import {
  type Board,
  type Dir,
  ROBOT_COUNT,
  SIZE,
  type Target,
  generateBoard,
  isGoal,
  makeRng,
  placeRobots,
  shuffle,
  slide,
  xy,
} from './board';
import { ROBOT_COLORS, ROBOT_NAMES, Renderer, type RobotView, drawTargetMark } from './render';
import { normalizeKey } from './keys';
import type { Move } from './solver';
import type { SolveRequest, SolveResponse } from './solver.worker';

type RoundResult = 'optimal' | 'solved' | 'skipped' | null;

interface HistoryEntry {
  robot: number;
  from: number;
  to: number;
}

interface Anim {
  robot: number;
  from: number;
  to: number;
  start: number;
  duration: number;
}

const SHAPE_NAMES: Record<string, string> = {
  circle: '●',
  triangle: '▲',
  square: '■',
  diamond: '◆',
  star: '★',
};
const TIMER_SECONDS = 60;

// ---------- DOM ----------
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('board');
const renderer = new Renderer(canvas);
const ui = {
  round: $('round'),
  targetText: $('target-text'),
  targetIcon: $<HTMLCanvasElement>('target-icon'),
  moves: $('moves'),
  optimal: $('optimal'),
  timer: $('timer'),
  robotButtons: $('robot-buttons'),
  undo: $<HTMLButtonElement>('undo'),
  reset: $<HTMLButtonElement>('reset'),
  showOptimal: $<HTMLButtonElement>('show-optimal'),
  hint: $<HTMLButtonElement>('hint'),
  solution: $<HTMLButtonElement>('solution'),
  timerBtn: $<HTMLButtonElement>('timer-btn'),
  next: $<HTMLButtonElement>('next'),
  newGame: $<HTMLButtonElement>('new-game'),
  chips: $('chips'),
  score: $('score'),
  seed: $('seed'),
  toast: $('toast'),
};

// ---------- 状態 ----------
let seed = 0;
let board: Board;
let robots: number[] = [];
let roundStart: number[] = [];
let targets: Target[] = [];
let round = 0;
let results: RoundResult[] = [];
let history: HistoryEntry[] = [];
let selected = 0;
let cleared = false;
let replaying = false;
let optimalRevealed = false;

let solution: Move[] | null = null;
let solving = false;
let solveFailed = false;
let solveId = 0;

const views: RobotView[] = [];
const anims: Anim[] = [];
let celebrateStart = 0;
let timerEnd = 0;
let toastTimer = 0;

// ---------- ソルバー ----------
let worker: Worker | null = null;

function requestSolve(): void {
  worker?.terminate();
  worker = new Worker(new URL('./solver.worker.ts', import.meta.url), { type: 'module' });
  const id = ++solveId;
  solving = true;
  solveFailed = false;
  solution = null;
  worker.onmessage = (e: MessageEvent<SolveResponse>) => {
    if (e.data.id !== solveId) return;
    solving = false;
    solution = e.data.moves;
    solveFailed = !solution;
    updateUI();
  };
  const req: SolveRequest = { id, walls: board.walls, robots: robots.slice(), target: targets[round] };
  worker.postMessage(req);
  updateUI();
}

// ---------- ゲーム進行 ----------
function newGame(newSeed: number): void {
  seed = newSeed;
  history = [];
  const rng = makeRng(seed);
  board = generateBoard(rng);
  robots = placeRobots(board, rng);
  targets = shuffle([...board.targets], rng);
  results = targets.map(() => null);
  round = 0;
  location.hash = String(seed);
  syncViews();
  startRound();
}

function startRound(): void {
  roundStart = robots.slice();
  history = [];
  cleared = false;
  optimalRevealed = false;
  timerEnd = 0;
  ui.timer.textContent = '--';
  ui.timer.classList.remove('warn');
  hideToast();
  requestSolve();
}

function syncViews(): void {
  anims.length = 0;
  views.length = 0;
  for (const c of robots) {
    const [x, y] = xy(c);
    views.push({ x, y });
  }
}

/** 解答再生中は操作を受け付けない（通常の移動はアニメーション中でもキューに積む） */
function busy(): boolean {
  return replaying;
}

function tryMove(r: number, d: Dir, record = true): boolean {
  if (cleared) return false;
  const from = robots[r];
  const to = slide(board.walls, robots, r, d);
  if (to === from) return false;
  robots[r] = to;
  if (record) history.push({ robot: r, from, to });
  queueAnim(r, from, to);
  if (isGoal(targets[round], r, to)) onCleared();
  updateUI();
  return true;
}

function queueAnim(robot: number, from: number, to: number): void {
  const [fx, fy] = xy(from);
  const [tx, ty] = xy(to);
  const dist = Math.abs(fx - tx) + Math.abs(fy - ty);
  anims.push({ robot, from, to, start: 0, duration: 60 + dist * 35 });
}

function onCleared(): void {
  cleared = true;
  const n = history.length;
  const best = solution?.length;
  if (!replaying) {
    const result: RoundResult = best !== undefined && n <= best ? 'optimal' : 'solved';
    results[round] = result;
  }
  celebrateStart = performance.now() + (anims.length ? 300 : 0);
  timerEnd = 0;
  const msg = replaying
    ? `解答: ${n} 手`
    : best !== undefined && n <= best
      ? `🎉 クリア！ ${n} 手（最短）`
      : `クリア！ ${n} 手${best !== undefined ? `<br><small>最短は ${best} 手</small>` : ''}`;
  showToast(`${msg}<br><small>N キー / 「次のターゲット」で続行</small>`, 0);
}

function undo(): void {
  if (busy() || !history.length) return;
  if (cleared) {
    if (results[round] !== null && !replaying) results[round] = null;
    cleared = false;
    hideToast();
  }
  const h = history.pop()!;
  robots[h.robot] = h.from;
  queueAnim(h.robot, h.to, h.from);
  updateUI();
}

function resetPositions(): void {
  if (busy()) return;
  if (cleared && results[round] !== null) results[round] = null;
  robots = roundStart.slice();
  history = [];
  cleared = false;
  hideToast();
  syncViews();
  updateUI();
}

function nextTarget(): void {
  if (busy()) return;
  if (!cleared) {
    // 未クリアでスキップ: 位置はラウンド開始時に戻す
    if (results[round] === null) results[round] = 'skipped';
    robots = roundStart.slice();
    syncViews();
  }
  if (round + 1 >= targets.length) {
    const opt = results.filter((r) => r === 'optimal').length;
    const ok = results.filter((r) => r === 'solved').length;
    showToast(`全ターゲット終了！<br>最短 ${opt} / クリア ${ok} / ${targets.length}<br><small>「新しい盤面」で再挑戦</small>`, 0);
    cleared = true;
    updateUI();
    return;
  }
  round++;
  startRound();
}

async function playSolution(): Promise<void> {
  if (!solution || busy()) return;
  resetPositions();
  optimalRevealed = true;
  replaying = true;
  updateUI();
  for (const m of solution) {
    await waitAnims();
    await sleep(180);
    tryMove(m.robot, m.dir);
  }
  await waitAnims();
  replaying = false;
  updateUI();
}

function showHint(): void {
  if (!solution || busy() || cleared) return;
  // 現在位置がラウンド開始位置と一致する場合のみ、最短手順の次の 1 手を示す
  const atStart = history.length === 0;
  if (!atStart) {
    showToast('ヒントは開始位置から表示します。<br><small>R キーでリセットしてから押してください</small>', 2200);
    return;
  }
  const m = solution[0];
  const dirName = ['上', '右', '下', '左'][m.dir];
  selectRobot(m.robot);
  showToast(`最初の 1 手: <b style="color:${ROBOT_COLORS[m.robot]}">${ROBOT_NAMES[m.robot]}</b> を ${dirName} へ`, 2500);
}

function startTimer(): void {
  timerEnd = performance.now() + TIMER_SECONDS * 1000;
}

function selectRobot(r: number): void {
  selected = r;
  updateUI();
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitAnims(): Promise<void> {
  while (anims.length) await sleep(16);
}

// ---------- トースト ----------
function showToast(html: string, ms: number): void {
  ui.toast.innerHTML = html;
  ui.toast.hidden = false;
  clearTimeout(toastTimer);
  if (ms > 0) toastTimer = window.setTimeout(hideToast, ms);
}
function hideToast(): void {
  ui.toast.hidden = true;
}

// ---------- UI 更新 ----------
function targetLabel(t: Target): string {
  if (t.color === -1) return `どのロボットでも ${SHAPE_NAMES[t.shape]} へ`;
  return `${ROBOT_NAMES[t.color]}ロボットを ${SHAPE_NAMES[t.shape]} へ`;
}

function updateUI(): void {
  const t = targets[round];
  ui.round.textContent = `${round + 1} / ${targets.length}`;
  ui.targetText.textContent = targetLabel(t);
  const ictx = ui.targetIcon.getContext('2d')!;
  ictx.clearRect(0, 0, 56, 56);
  drawTargetMark(ictx, t, 28, 28, 40, 1);

  ui.moves.textContent = String(history.length);
  if (solving) ui.optimal.textContent = '…';
  else if (solveFailed) ui.optimal.textContent = '—';
  else ui.optimal.textContent = optimalRevealed || cleared ? String(solution!.length) : '?';

  const noSol = solving || !solution;
  ui.showOptimal.disabled = noSol || optimalRevealed;
  ui.hint.disabled = noSol || cleared || busy();
  ui.solution.disabled = noSol || busy();
  ui.undo.disabled = busy() || history.length === 0;
  ui.reset.disabled = busy() || history.length === 0;
  ui.next.disabled = busy();

  [...ui.robotButtons.children].forEach((b, i) => b.classList.toggle('selected', i === selected));

  ui.chips.innerHTML = '';
  targets.forEach((tg, i) => {
    const chip = document.createElement('div');
    chip.className = `chip ${results[i] ?? ''} ${i === round ? 'current' : ''}`;
    chip.textContent = SHAPE_NAMES[tg.shape];
    chip.style.color = results[i] ? '' : tg.color === -1 ? '#fff' : ROBOT_COLORS[tg.color];
    chip.title = targetLabel(tg);
    ui.chips.appendChild(chip);
  });
  const opt = results.filter((r) => r === 'optimal').length;
  ui.score.textContent = `（最短 ${opt} / ${targets.length}）`;
  ui.seed.textContent = String(seed);
}

function buildRobotButtons(): void {
  for (let i = 0; i < ROBOT_COUNT; i++) {
    const b = document.createElement('button');
    b.textContent = ROBOT_NAMES[i];
    b.style.background = ROBOT_COLORS[i];
    b.style.borderColor = ROBOT_COLORS[i];
    b.style.color = i === 3 ? '#1d1c22' : '#fff';
    b.addEventListener('click', () => selectRobot(i));
    ui.robotButtons.appendChild(b);
  }
}

// ---------- 入力 ----------
let drag: { robot: number; x: number; y: number } | null = null;

function pointerCell(e: PointerEvent): [number, number] {
  const rect = canvas.getBoundingClientRect();
  return renderer.toCell(e.clientX - rect.left, e.clientY - rect.top);
}

function dirFromDelta(dx: number, dy: number): Dir {
  if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? 1 : 3;
  return dy > 0 ? 2 : 0;
}

canvas.addEventListener('pointerdown', (e) => {
  if (busy()) return;
  const [fx, fy] = pointerCell(e);
  const cell = Math.floor(fy) * SIZE + Math.floor(fx);
  const r = robots.indexOf(cell);
  if (r >= 0) {
    drag = { robot: r, x: fx, y: fy };
    canvas.setPointerCapture(e.pointerId);
    return;
  }
  // 空きマスをクリック: 選択中ロボットをその方向へ
  const [rx, ry] = xy(robots[selected]);
  const dx = fx - (rx + 0.5);
  const dy = fy - (ry + 0.5);
  if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;
  tryMove(selected, dirFromDelta(dx, dy));
});

canvas.addEventListener('pointerup', (e) => {
  if (!drag) return;
  const [fx, fy] = pointerCell(e);
  const dx = fx - drag.x;
  const dy = fy - drag.y;
  const r = drag.robot;
  drag = null;
  selectRobot(r);
  if (Math.hypot(dx, dy) > 0.35) tryMove(r, dirFromDelta(dx, dy));
});

canvas.addEventListener('pointercancel', () => (drag = null));

const KEY_DIRS: Record<string, Dir> = {
  ArrowUp: 0, ArrowRight: 1, ArrowDown: 2, ArrowLeft: 3,
  w: 0, d: 1, s: 2, a: 3,
};

window.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const k = normalizeKey(e);
  if (k === null) return;
  if (k in KEY_DIRS) {
    e.preventDefault();
    if (!busy()) tryMove(selected, KEY_DIRS[k]);
  } else if (k >= '1' && k <= '4') {
    selectRobot(Number(k) - 1);
  } else if (k === 'Tab') {
    e.preventDefault();
    selectRobot((selected + (e.shiftKey ? ROBOT_COUNT - 1 : 1)) % ROBOT_COUNT);
  } else if (k === 'z' || k === 'Backspace') {
    undo();
  } else if (k === 'r') {
    resetPositions();
  } else if (k === 'n' || k === 'Enter') {
    nextTarget();
  } else if (k === 't') {
    startTimer();
  }
});

document.querySelectorAll<HTMLButtonElement>('.dpad button').forEach((b) =>
  b.addEventListener('click', () => {
    if (!busy()) tryMove(selected, Number(b.dataset.dir) as Dir);
  }),
);
ui.undo.addEventListener('click', undo);
ui.reset.addEventListener('click', resetPositions);
ui.showOptimal.addEventListener('click', () => {
  optimalRevealed = true;
  updateUI();
});
ui.hint.addEventListener('click', showHint);
ui.solution.addEventListener('click', () => void playSolution());
ui.timerBtn.addEventListener('click', startTimer);
ui.next.addEventListener('click', nextTarget);
ui.newGame.addEventListener('click', () => {
  if (busy()) return;
  newGame(randomSeed());
});

// ---------- ループ ----------
function frame(now: number): void {
  // ロボットのアニメーション（キューの先頭から 1 つずつ）
  const a = anims[0];
  if (a) {
    if (!a.start) a.start = now;
    const p = Math.min(1, (now - a.start) / a.duration);
    const e = 1 - (1 - p) * (1 - p);
    const [fx, fy] = xy(a.from);
    const [tx, ty] = xy(a.to);
    views[a.robot].x = fx + (tx - fx) * e;
    views[a.robot].y = fy + (ty - fy) * e;
    if (p >= 1) {
      anims.shift();
      if (!anims.length) updateUI();
    }
  }

  // タイマー
  if (timerEnd) {
    const left = Math.max(0, (timerEnd - now) / 1000);
    ui.timer.textContent = left.toFixed(0);
    ui.timer.classList.toggle('warn', left <= 10);
    if (left <= 0) {
      timerEnd = 0;
      ui.timer.textContent = '0';
      showToast('⏰ 時間切れ！', 2000);
    }
  }

  const celebrate = celebrateStart ? Math.max(0, 1 - (now - celebrateStart) / 900) : 0;
  renderer.draw({
    board,
    robots: views,
    selected,
    target: targets[round],
    trails: history,
    celebrate: now < celebrateStart ? 0 : celebrate,
  });
  requestAnimationFrame(frame);
}

function fitCanvas(): void {
  const wrap = canvas.parentElement!;
  const narrow = window.innerWidth <= 820;
  const maxW = wrap.clientWidth;
  const maxH = narrow ? window.innerWidth : window.innerHeight - 110;
  const size = Math.max(256, Math.floor(Math.min(maxW, maxH, 760) / SIZE) * SIZE);
  renderer.resize(size);
}

function randomSeed(): number {
  return Math.floor(Math.random() * 1_000_000);
}

function seedFromHash(): number | null {
  const n = Number(location.hash.slice(1));
  return location.hash.length > 1 && Number.isInteger(n) && n >= 0 ? n : null;
}

window.addEventListener('resize', fitCanvas);
window.addEventListener('hashchange', () => {
  const s = seedFromHash();
  if (s !== null && s !== seed) newGame(s);
});

buildRobotButtons();
fitCanvas();
newGame(seedFromHash() ?? randomSeed());
requestAnimationFrame(frame);
