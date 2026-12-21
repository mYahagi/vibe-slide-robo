import './style.css';
import {
  type Board,
  type Dir,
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
import { parseHash, stageHash } from './share';
import { ROBOT_COLORS, ROBOT_NAMES, Renderer, type RobotView, drawTargetMark } from './render';
import {
  type HistoryEntry,
  type RoundResult,
  betterResult,
  clearGame,
  loadGame,
  loadLastSeed,
  saveGame,
} from './progress';
import type { Move } from './solver';
import type { SolveRequest, SolveResponse } from './solver.worker';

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
const RESULT_LABELS: Record<string, string> = {
  optimal: '最短でクリア',
  solved: 'クリア',
  skipped: 'スキップ',
  none: '未クリア',
};

// ---------- DOM ----------
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('board');
const renderer = new Renderer(canvas);
const ui = {
  round: $('round'),
  roundLabel: $('round-label'),
  resultsCard: $('results-card'),
  seedLine: $('seed-line'),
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
  restart: $<HTMLButtonElement>('restart'),
  share: $<HTMLButtonElement>('share'),
  sharedNote: $('shared-note'),
  chips: $('chips'),
  score: $('score'),
  seed: $('seed'),
  toast: $('toast'),
};

// ---------- 状態 ----------
/** 1 つの盤面のステージ数（4 色 × 4 形 + 星） */
const ROUND_COUNT = 17;
let seed = 0;
let board: Board;
let robots: number[] = [];
let roundStart: number[] = [];
let targets: Target[] = [];
let round = 0;
let results: RoundResult[] = [];
/** ステージごとの開始時のロボット位置（到達したステージだけ入っている） */
let starts: (number[] | null)[] = [];
/** ステージごとの、クリアした中で一番少ない自分の手数 */
let moveCounts: (number | null)[] = [];
/** ステージごとの最短手数（クリアしたときの値） */
let optimalCounts: (number | null)[] = [];
/** 今回クリアする前の成績と手数（クリア後に戻したとき元に戻すため） */
let beforeClear: { result: RoundResult; moves: number | null; optimal: number | null } = {
  result: null,
  moves: null,
  optimal: null,
};
let history: HistoryEntry[] = [];
let selected = 0;
let cleared = false;
let replaying = false;
let optimalRevealed = false;
/** 共有 URL から開いた 1 ステージだけのモード（成績は保存しない） */
let sharedMode = false;
/** 今開いている盤面・ステージを表す # 以降の文字列 */
let currentHash = '';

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
  const req: SolveRequest = { id, walls: board.walls, robots: roundStart.slice(), target: targets[round] };
  worker.postMessage(req);
  updateUI();
}

// ---------- ゲーム進行 ----------
/** 盤面番号の盤面を開く。保存された進捗があればそこから再開する */
function openGame(newSeed: number): void {
  const initialRobots = setupBoard(newSeed);
  sharedMode = false;
  setHash(String(seed));

  const saved = loadGame(localStorage, seed, targets.length);
  if (saved) {
    results = saved.results;
    moveCounts = saved.moves;
    optimalCounts = saved.optimal;
    starts = saved.starts;
    round = saved.round;
    roundStart = starts[round]!.slice();
    robots = saved.robots.slice();
    history = saved.history;
    cleared = saved.cleared;
    rememberBeforeClear();
    resetRoundUI();
    syncViews();
    requestSolve();
    if (cleared) showToast('このステージはクリア済みです<br><small>「次のターゲット」で続行</small>', 0);
    persist();
    return;
  }
  results = targets.map(() => null);
  moveCounts = targets.map(() => null);
  optimalCounts = targets.map(() => null);
  starts = targets.map(() => null);
  robots = initialRobots;
  round = 0;
  enterRound();
}

/** 盤面番号から盤面・ロボットの初期位置・ターゲットの順番を作る（返り値はロボットの初期位置） */
function setupBoard(newSeed: number): number[] {
  seed = newSeed;
  const rng = makeRng(seed);
  board = generateBoard(rng);
  const initialRobots = placeRobots(board, rng);
  targets = shuffle([...board.targets], rng);
  return initialRobots;
}

/** 共有 URL のステージだけを開く。1 ステージだけのモードで、成績も進み具合も保存しない */
function openSharedStage(newSeed: number, stage: number, start: number[]): void {
  setupBoard(newSeed);
  sharedMode = true;
  setHash(stageHash(seed, stage, start));
  results = targets.map(() => null);
  moveCounts = targets.map(() => null);
  optimalCounts = targets.map(() => null);
  starts = targets.map(() => null);
  starts[stage] = start.slice();
  round = stage;
  enterRound();
}

function setHash(h: string): void {
  currentHash = h;
  if (location.hash.slice(1) !== h) location.hash = h;
}

/** URL の # 以降を読んで、盤面かステージを開く。読めなければ false */
function openFromHash(): boolean {
  const state = parseHash(location.hash, ROUND_COUNT);
  if (!state) return false;
  if (location.hash.slice(1) === currentHash) return true;
  if (state.kind === 'game') openGame(state.seed);
  else openSharedStage(state.seed, state.round, state.robots);
  return true;
}

/** 今のステージの開始位置を URL にしてコピーする */
async function shareStage(): Promise<void> {
  const url = `${location.origin}${location.pathname}#${stageHash(seed, round, roundStart)}`;
  try {
    await navigator.clipboard.writeText(url);
    showToast(`このステージの URL をコピーしました<br><small>開いた人は、この問題だけを同じ配置から遊べます</small>`, 2500);
  } catch {
    prompt('この URL を共有してください', url);
  }
}

/** round 番目のステージを始める。一度来たステージなら、そのときの開始位置に戻す */
function enterRound(): void {
  const start = starts[round];
  if (start) robots = start.slice();
  else starts[round] = robots.slice();
  roundStart = robots.slice();
  history = [];
  cleared = false;
  rememberBeforeClear();
  resetRoundUI();
  syncViews();
  requestSolve();
  persist();
}

function resetRoundUI(): void {
  optimalRevealed = false;
  timerEnd = 0;
  ui.timer.textContent = '--';
  ui.timer.classList.remove('warn');
  hideToast();
}

/** 成績の丸から、一度到達したステージへ移動する */
function jumpToRound(i: number): void {
  if (busy() || i === round || !starts[i]) return;
  round = i;
  enterRound();
}

/** 成績をクリアして、この盤面を最初からやり直す */
function restartGame(): void {
  if (busy()) return;
  if (!confirm('この盤面の成績と進み具合を消して、最初のステージからやり直しますか？')) return;
  clearGame(localStorage, seed);
  openGame(seed);
}

function rememberBeforeClear(): void {
  beforeClear = { result: results[round], moves: moveCounts[round], optimal: optimalCounts[round] };
}

/** 今回のクリアで更新した成績と手数を取り消す */
function revertClear(): void {
  results[round] = beforeClear.result;
  moveCounts[round] = beforeClear.moves;
  optimalCounts[round] = beforeClear.optimal;
}

function persist(): void {
  if (sharedMode) return;
  saveGame(localStorage, {
    seed,
    round,
    results,
    moves: moveCounts,
    optimal: optimalCounts,
    starts,
    robots,
    history,
    cleared,
  });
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
  persist();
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
  rememberBeforeClear();
  if (!replaying) {
    // 以前の挑戦より良いときだけ成績と手数を更新する
    const result: RoundResult = best !== undefined && n <= best ? 'optimal' : 'solved';
    results[round] = betterResult(results[round], result);
    const prev = moveCounts[round];
    if (prev === null || n < prev) moveCounts[round] = n;
    if (best !== undefined) optimalCounts[round] = best;
  }
  celebrateStart = performance.now() + (anims.length ? 300 : 0);
  timerEnd = 0;
  const msg = replaying
    ? `解答: ${n} 手`
    : best !== undefined && n <= best
      ? `🎉 クリア！ ${n} 手（最短）`
      : `クリア！ ${n} 手${best !== undefined ? `<br><small>最短は ${best} 手</small>` : ''}`;
  showToast(sharedMode ? msg : `${msg}<br><small>「次のターゲット」で続行</small>`, 0);
}

function undo(): void {
  if (busy() || !history.length) return;
  if (cleared) {
    revertClear(); // 今回のクリアで付いた成績を取り消す
    cleared = false;
    hideToast();
  }
  const h = history.pop()!;
  robots[h.robot] = h.from;
  queueAnim(h.robot, h.to, h.from);
  persist();
  updateUI();
}

function resetPositions(): void {
  if (busy()) return;
  if (cleared) revertClear();
  robots = roundStart.slice();
  history = [];
  cleared = false;
  hideToast();
  syncViews();
  persist();
  updateUI();
}

function nextTarget(): void {
  if (busy()) return;
  if (sharedMode) return; // 共有ステージは 1 ステージだけ
  if (!cleared) {
    // 未クリアでスキップ: 位置はラウンド開始時に戻す
    if (results[round] === null) results[round] = 'skipped';
    robots = roundStart.slice();
    syncViews();
  }
  if (round + 1 >= targets.length) {
    const opt = results.filter((r) => r === 'optimal').length;
    const ok = results.filter((r) => r === 'solved').length;
    showToast(`全ターゲット終了！<br>最短 ${opt} / クリア ${ok} / ${targets.length}<br><small>成績の丸から好きなステージに戻れます</small>`, 0);
    cleared = true;
    persist();
    updateUI();
    return;
  }
  round++;
  enterRound();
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
    showToast('ヒントは開始位置から表示します。<br><small>「位置リセット」してから押してください</small>', 2200);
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
  ui.round.textContent = sharedMode ? '' : `${round + 1} / ${targets.length}`;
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
  // 共有ステージは 1 ステージだけなので、ほかのステージや盤面につながるものは出さない
  ui.next.hidden = sharedMode;
  ui.resultsCard.hidden = sharedMode;
  ui.seedLine.hidden = sharedMode;
  ui.sharedNote.hidden = !sharedMode;
  ui.roundLabel.textContent = sharedMode ? '共有ステージ' : 'ラウンド';

  [...ui.robotButtons.children].forEach((b) =>
    b.classList.toggle('selected', Number((b as HTMLElement).dataset.robot) === selected),
  );

  ui.chips.innerHTML = '';
  targets.forEach((tg, i) => {
    // 一度到達したステージはボタンにして、クリックで戻れるようにする
    const reached = starts[i] !== null;
    const cell = document.createElement('div');
    cell.className = 'chip-cell';
    const chip = document.createElement(reached ? 'button' : 'div');
    chip.className = `chip ${results[i] ?? ''} ${i === round ? 'current' : ''} ${reached ? '' : 'locked'}`;
    chip.textContent = SHAPE_NAMES[tg.shape];
    chip.style.color = results[i] ? '' : tg.color === -1 ? '#fff' : ROBOT_COLORS[tg.color];
    const mine = moveCounts[i];
    const best = optimalCounts[i];
    const status = RESULT_LABELS[results[i] ?? 'none'];
    const detail = mine !== null ? `・自分 ${mine} 手${best !== null ? ` / 最短 ${best} 手` : ''}` : '';
    chip.title = `${i + 1}. ${targetLabel(tg)}（${status}${detail}）${reached && i !== round ? '\nクリックでこのステージへ' : ''}`;
    if (reached) chip.addEventListener('click', () => jumpToRound(i));
    // 丸の下に自分の手数（クリアしたステージだけ）
    const count = document.createElement('span');
    count.className = `chip-moves ${results[i] === 'optimal' ? 'optimal' : ''}`;
    count.textContent = mine !== null ? `${mine}手` : '';
    cell.append(chip, count);
    ui.chips.appendChild(cell);
  });
  const opt = results.filter((r) => r === 'optimal').length;
  ui.score.textContent = `（最短 ${opt} / ${targets.length}）`;
  ui.seed.textContent = String(seed);
}

/**
 * ロボット選択ボタンの並び（左から赤・青・黄・緑）。1〜4 キーもこの順。
 * 中のロボット番号（赤 0・緑 1・青 2・黄 3）は盤面の作り方や保存データ・共有 URL に使っているので変えない
 */
const ROBOT_BUTTON_ORDER = [0, 2, 3, 1];

function buildRobotButtons(): void {
  ROBOT_BUTTON_ORDER.forEach((r, pos) => {
    const b = document.createElement('button');
    b.dataset.robot = String(r);
    b.textContent = ROBOT_NAMES[r];
    b.title = `${ROBOT_NAMES[r]}ロボット（${pos + 1} キーでも選べます）`;
    b.style.background = ROBOT_COLORS[r];
    b.style.borderColor = ROBOT_COLORS[r];
    b.style.color = r === 3 ? '#1d1c22' : '#fff';
    b.addEventListener('click', () => selectRobot(r));
    ui.robotButtons.appendChild(b);
  });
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

// キーボードは矢印キーでの移動と Z キーでの「元に戻す」だけ（他の操作はクリックで行う）
const KEY_DIRS: Record<string, Dir> = { ArrowUp: 0, ArrowRight: 1, ArrowDown: 2, ArrowLeft: 3 };

/** Z キーか。大文字・全角でも、日本語入力の変換中（key が 'Process'）でもキー位置で判定する */
function isUndoKey(e: KeyboardEvent): boolean {
  if (e.key === 'Process') return e.code === 'KeyZ';
  return e.key.normalize('NFKC').toLowerCase() === 'z';
}

/** 1〜4 キーなら、ボタンの並び（赤・青・黄・緑）でその位置のロボット番号。全角や日本語入力の変換中でもキー位置で判定する */
function robotKey(e: KeyboardEvent): number | null {
  const m = e.key === 'Process' ? /^(?:Digit|Numpad)([1-4])$/.exec(e.code) : /^([1-4])$/.exec(e.key.normalize('NFKC'));
  return m ? ROBOT_BUTTON_ORDER[Number(m[1]) - 1] : null;
}

window.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const d = KEY_DIRS[e.key];
  if (d !== undefined) {
    e.preventDefault();
    if (!busy()) tryMove(selected, d);
  } else if (isUndoKey(e)) {
    undo();
  } else {
    const r = robotKey(e);
    if (r !== null) selectRobot(r);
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
ui.restart.addEventListener('click', restartGame);
ui.share.addEventListener('click', () => void shareStage());
ui.newGame.addEventListener('click', () => {
  if (busy()) return;
  openGame(randomSeed());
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


window.addEventListener('resize', fitCanvas);
window.addEventListener('hashchange', () => void openFromHash());

buildRobotButtons();
fitCanvas();
if (!openFromHash()) openGame(loadLastSeed(localStorage) ?? randomSeed());
requestAnimationFrame(frame);
