// README 用のプレイ動画 GIF を撮影する: npm run record:demo
// - Vite の開発サーバーを起動し、システムの Chrome（Playwright）でゲームを開く
// - 時計を固定して 1 コマずつ進めながらスクリーンショットを撮るので、毎回同じ映像になる
// - ソルバーで最短手順を求め、ロボット選択はボタンのクリック、移動は矢印キーで実演する
import { writeFileSync, mkdirSync } from 'node:fs';
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import { PNG } from 'pngjs';
import gifenc from 'gifenc';

const { GIFEncoder, quantize, applyPalette } = gifenc;
const OUT = 'docs/demo.gif';
const PORT = 5199;
const FRAME_MS = 50; // 1 コマ = 50ms（20fps）
const VIEWPORT = { width: 880, height: 640 };

type Dir = 0 | 1 | 2 | 3;
const ARROW = ['ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft'] as const;

const server = await createServer({ logLevel: 'error', server: { port: PORT, strictPort: true } });
await server.listen();

try {
  // ---- 実演に向く盤面を探す（最短 5〜7 手で、2 台以上のロボットを使うもの） ----
  const B = await server.ssrLoadModule('/src/board.ts');
  const S = await server.ssrLoadModule('/src/solver.ts');
  let seed = 0;
  let moves: { robot: number; dir: Dir }[] = [];
  for (let s = 1; s < 5000; s++) {
    // main.ts の newGame と同じ手順で盤面を再現する
    const rng = B.makeRng(s);
    const board = B.generateBoard(rng);
    const robots = B.placeRobots(board, rng);
    const targets = B.shuffle([...board.targets], rng);
    if (targets[0].color === -1) continue;
    const res = S.solve(board.walls, robots, targets[0], { maxDepth: 7 });
    const m = res.moves as typeof moves | null;
    if (!m || m.length < 5) continue;
    if (new Set(m.map((x) => x.robot)).size < 2) continue;
    seed = s;
    moves = m;
    break;
  }
  if (!seed) throw new Error('適した盤面が見つかりませんでした');
  console.log(`seed=${seed} moves=${moves.length}`);

  // ---- ブラウザで撮影 ----
  const browser = await chromium.launch({ channel: 'chrome' });
  const page = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: 1 });
  await page.clock.install();
  await page.goto(`http://localhost:${PORT}/#${seed}`);
  // ソルバー（Web Worker）の計算完了を待つ
  for (let i = 0; i < 100; i++) {
    await page.clock.runFor(100);
    if ((await page.textContent('#optimal')) !== '…') break;
  }

  const frames: { png: Buffer; delay: number }[] = [];
  const capture = async (ms: number) => {
    for (let t = 0; t < ms; t += FRAME_MS) {
      await page.clock.runFor(FRAME_MS);
      frames.push({ png: await page.screenshot(), delay: FRAME_MS });
    }
  };
  const press = async (key: string) => page.keyboard.press(key);
  // 偽の時計の下では Playwright の click が待ち続けるので、要素の click() を直接呼ぶ
  const click = async (selector: string) => page.$eval(selector, (el) => (el as HTMLElement).click());
  const pickRobot = (r: number) => click(`#robot-buttons button:nth-child(${r + 1})`);

  await capture(800);
  // 遠回りを 1 手やって「元に戻す」
  const first = moves[0];
  const wrong = ([0, 1, 2, 3] as Dir[]).find((d) => d !== first.dir && (d + 2) % 4 !== first.dir) ?? 0;
  await pickRobot(first.robot);
  await capture(300);
  await press(ARROW[wrong]);
  await capture(900);
  await click('#undo');
  await capture(900);

  // 最短手順を実演
  let current = first.robot;
  for (const m of moves) {
    if (m.robot !== current) {
      current = m.robot;
      await pickRobot(m.robot);
      await capture(350);
    }
    await press(ARROW[m.dir]);
    await capture(800);
  }
  await capture(2500); // クリア表示
  await browser.close();

  // ---- GIF にエンコード ----
  const images = frames.map((f) => PNG.sync.read(f.png));
  // デバッグ用: DEMO_DUMP=<フォルダ> を付けると 10 コマごとに PNG を書き出す
  const dump = process.env.DEMO_DUMP;
  if (dump) {
    mkdirSync(dump, { recursive: true });
    frames.forEach((f, i) => {
      if (i % 10 === 0 || i === frames.length - 1) writeFileSync(`${dump}/frame-${String(i).padStart(3, '0')}.png`, f.png);
    });
  }
  // 全コマ共通のパレット（先頭・中間・最後のコマから作る）でちらつきを防ぐ。
  // 最後の 1 色ぶんは「前のコマと同じ」を表す透明色として空けておく
  const samples = [0, Math.floor(images.length / 2), images.length - 1].map((i) => images[i].data);
  const palette = quantize(new Uint8Array(Buffer.concat(samples)), 255);
  const TRANSPARENT = palette.length;
  palette.push([0, 0, 0]);
  const { width, height } = images[0];

  const gif = GIFEncoder();
  let shown: Uint8Array | null = null; // 現在表示されている絵（パレット番号）
  let pending: { index: Uint8Array; delay: number; first: boolean } | null = null;
  const flush = () => {
    if (!pending) return;
    gif.writeFrame(pending.index, width, height, {
      palette: pending.first ? palette : undefined,
      first: pending.first,
      delay: pending.delay,
      transparent: !pending.first,
      transparentIndex: TRANSPARENT,
      dispose: 1, // 前のコマを残したまま上に重ねる
    });
  };
  let count = 0;
  for (let i = 0; i < images.length; i++) {
    const index = applyPalette(new Uint8Array(images[i].data), palette);
    if (!shown) {
      shown = index;
      pending = { index, delay: FRAME_MS, first: true };
      continue;
    }
    // 前のコマから変わった画素だけを残し、残りは透明にする
    const diff = new Uint8Array(index.length).fill(TRANSPARENT);
    let changed = false;
    for (let k = 0; k < index.length; k++) {
      if (index[k] !== shown[k]) {
        diff[k] = index[k];
        shown[k] = index[k];
        changed = true;
      }
    }
    if (!changed) {
      pending!.delay += FRAME_MS; // 変化がなければ前のコマを長く表示
      continue;
    }
    flush();
    count++;
    pending = { index: diff, delay: FRAME_MS, first: false };
  }
  flush();
  count++;
  gif.finish();
  mkdirSync('docs', { recursive: true });
  writeFileSync(OUT, gif.bytes());
  console.log(`${OUT}: ${count} frames, ${(gif.bytes().length / 1024).toFixed(0)} KB`);
} finally {
  await server.close();
}
