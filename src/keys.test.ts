import { describe, expect, it } from 'vitest';
import { normalizeKey } from './keys';

describe('normalizeKey', () => {
  it('英数入力ではそのままのキーを返す', () => {
    expect(normalizeKey({ key: '3', code: 'Digit3' })).toBe('3');
    expect(normalizeKey({ key: 'Z', code: 'KeyZ' })).toBe('z');
    expect(normalizeKey({ key: 'ArrowUp', code: 'ArrowUp' })).toBe('ArrowUp');
    expect(normalizeKey({ key: 'Enter', code: 'Enter' })).toBe('Enter');
  });

  it('日本語入力の変換中（Process）はキー位置で判定する', () => {
    expect(normalizeKey({ key: 'Process', code: 'Digit2' })).toBe('2');
    expect(normalizeKey({ key: 'Process', code: 'KeyZ' })).toBe('z');
    expect(normalizeKey({ key: 'Unidentified', code: 'Digit4' })).toBe('4');
  });

  it('全角数字・全角英字は半角にする', () => {
    expect(normalizeKey({ key: '２', code: 'Digit2' })).toBe('2');
    expect(normalizeKey({ key: 'ｒ', code: 'KeyR' })).toBe('r');
  });

  it('かなや記号になったキーもキー位置で判定する', () => {
    expect(normalizeKey({ key: 'あ', code: 'KeyA' })).toBe('a');
    expect(normalizeKey({ key: 'ぬ', code: 'Digit1' })).toBe('1'); // かな入力
    expect(normalizeKey({ key: '!', code: 'Digit1' })).toBe('1');
  });

  it('テンキーの数字も使える', () => {
    expect(normalizeKey({ key: '1', code: 'Numpad1' })).toBe('1');
  });

  it('関係ないキーは null', () => {
    expect(normalizeKey({ key: 'Process', code: 'KeyQ' })).toBeNull();
    expect(normalizeKey({ key: ' ', code: 'Space' })).toBeNull();
  });
});
