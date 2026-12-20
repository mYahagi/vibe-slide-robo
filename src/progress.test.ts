import { describe, expect, it } from 'vitest';
import {
  type KeyValueStorage,
  MAX_SAVED_GAMES,
  type SavedGame,
  betterResult,
  clearGame,
  loadGame,
  loadLastSeed,
  saveGame,
} from './progress';

function memoryStorage(): KeyValueStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
}

const ROUNDS = 17;
function game(seed: number, over: Partial<SavedGame> = {}): SavedGame {
  const starts: (number[] | null)[] = Array(ROUNDS).fill(null);
  starts[0] = [1, 2, 3, 4];
  starts[1] = [5, 6, 7, 8];
  return {
    seed,
    round: 1,
    results: ['optimal', ...Array(ROUNDS - 1).fill(null)],
    moves: [5, ...Array(ROUNDS - 1).fill(null)],
    optimal: [5, ...Array(ROUNDS - 1).fill(null)],
    starts,
    robots: [5, 6, 7, 9],
    history: [{ robot: 3, from: 8, to: 9 }],
    cleared: false,
    ...over,
  };
}

describe('betterResult', () => {
  it('良いほうの成績を残す', () => {
    expect(betterResult(null, 'solved')).toBe('solved');
    expect(betterResult('optimal', 'solved')).toBe('optimal');
    expect(betterResult('skipped', 'optimal')).toBe('optimal');
    expect(betterResult('solved', 'skipped')).toBe('solved');
  });
});

describe('saveGame / loadGame', () => {
  it('保存した進捗をそのまま読み戻せる', () => {
    const st = memoryStorage();
    saveGame(st, game(42));
    expect(loadGame(st, 42, ROUNDS)).toEqual(game(42));
    expect(loadLastSeed(st)).toBe(42);
  });

  it('手数の記録がない古い形式のデータも読める', () => {
    const st = memoryStorage();
    const { moves: _m, optimal: _o, ...old } = game(7);
    st.setItem('slide-robo:v1:game:7', JSON.stringify(old));
    const g = loadGame(st, 7, ROUNDS);
    expect(g?.round).toBe(1);
    expect(g?.moves).toEqual(Array(ROUNDS).fill(null));
    expect(g?.optimal).toEqual(Array(ROUNDS).fill(null));
  });

  it('clearGame でその盤面の進捗だけ消える', () => {
    const st = memoryStorage();
    saveGame(st, game(1));
    saveGame(st, game(2));
    clearGame(st, 2);
    expect(loadGame(st, 2, ROUNDS)).toBeNull();
    expect(loadGame(st, 1, ROUNDS)).not.toBeNull();
    expect(loadLastSeed(st)).toBe(1);
  });

  it('別の盤面番号の進捗は返さない', () => {
    const st = memoryStorage();
    saveGame(st, game(42));
    expect(loadGame(st, 43, ROUNDS)).toBeNull();
  });

  it('壊れたデータや盤面と合わないデータは無視する', () => {
    const st = memoryStorage();
    st.setItem('slide-robo:v1:game:1', '{not json');
    expect(loadGame(st, 1, ROUNDS)).toBeNull();
    saveGame(st, game(2, { round: 5 })); // 未到達のステージにいる
    expect(loadGame(st, 2, ROUNDS)).toBeNull();
    saveGame(st, game(3, { robots: [1, 2, 3] }));
    expect(loadGame(st, 3, ROUNDS)).toBeNull();
    saveGame(st, game(4));
    expect(loadGame(st, 4, ROUNDS - 1)).toBeNull(); // ステージ数が違う
    saveGame(st, game(5, { moves: [0, ...Array(ROUNDS - 1).fill(null)] })); // 0 手はありえない
    expect(loadGame(st, 5, ROUNDS)).toBeNull();
  });

  it('最後に遊んだ盤面番号を覚え、古い盤面は上限を超えたら消す', () => {
    const st = memoryStorage();
    for (let s = 0; s < MAX_SAVED_GAMES + 5; s++) saveGame(st, game(s));
    saveGame(st, game(3)); // 古い盤面をもう一度遊ぶと最新扱いになる
    expect(loadLastSeed(st)).toBe(3);
    expect(loadGame(st, 3, ROUNDS)).not.toBeNull();
    expect(loadGame(st, 0, ROUNDS)).toBeNull();
    const games = [...st.data.keys()].filter((k) => k.includes(':game:'));
    expect(games).toHaveLength(MAX_SAVED_GAMES);
  });

  it('保存先が使えなくても例外を出さない', () => {
    const broken: KeyValueStorage = {
      getItem: () => { throw new Error('denied'); },
      setItem: () => { throw new Error('denied'); },
      removeItem: () => {},
    };
    expect(() => saveGame(broken, game(1))).not.toThrow();
    expect(loadGame(broken, 1, ROUNDS)).toBeNull();
    expect(loadLastSeed(broken)).toBeNull();
  });
});
