import { describe, expect, it } from 'vitest';
import { parseHash, stageHash } from './share';

describe('共有 URL', () => {
  it('ステージの URL を書いて読み戻せる', () => {
    const h = stageHash(338839, 3, [0, 26, 255, 100]);
    expect(h).toBe('338839-4-001aff64');
    expect(parseHash(`#${h}`, 17)).toEqual({ kind: 'stage', seed: 338839, round: 3, robots: [0, 26, 255, 100] });
  });

  it('盤面番号だけの URL も読める', () => {
    expect(parseHash('#12345', 17)).toEqual({ kind: 'game', seed: 12345 });
    expect(parseHash('0', 17)).toEqual({ kind: 'game', seed: 0 });
  });

  it('おかしな URL は受け付けない', () => {
    expect(parseHash('', 17)).toBeNull();
    expect(parseHash('#abc', 17)).toBeNull();
    expect(parseHash('#1-0-00010203', 17)).toBeNull(); // ステージ 0
    expect(parseHash('#1-18-00010203', 17)).toBeNull(); // ステージ数を超える
    expect(parseHash('#1-1-000102', 17)).toBeNull(); // ロボットが足りない
    expect(parseHash('#1-1-00000102', 17)).toBeNull(); // 重なっている
    expect(parseHash('#1-1-77000102', 17)).toBeNull(); // 中央のブロック (7,7)
  });
});
