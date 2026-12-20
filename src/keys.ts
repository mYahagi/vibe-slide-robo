// キーボード入力の正規化
//
// 日本語入力（IME）がオンだと、数字や英字のキーを押しても e.key が
// 'Process'（変換中）や全角文字（'２'）、かな（'あ'）になり、文字では判定できない。
// そこでまず e.key を半角に直して判定し、それで分からなければ
// 物理的なキー位置（e.code）にフォールバックする。

/** 物理キー位置 → ショートカット文字 */
const CODE_KEYS: Record<string, string> = {
  Digit1: '1', Digit2: '2', Digit3: '3', Digit4: '4',
  Numpad1: '1', Numpad2: '2', Numpad3: '3', Numpad4: '4',
  KeyW: 'w', KeyA: 'a', KeyS: 's', KeyD: 'd',
  KeyZ: 'z', KeyR: 'r', KeyN: 'n', KeyT: 't',
  NumpadEnter: 'Enter',
};

/** 文字として意味を持たない e.key の値 */
const NON_CHAR_KEYS = new Set(['Process', 'Unidentified', 'Dead']);

/**
 * キーイベントを、ゲームが扱う 1 つのキー名にそろえる。
 * 英数字は半角小文字（'1', 'z' など）、それ以外は 'ArrowUp' や 'Enter' などの名前。
 * 判定できなければ null。
 */
export function normalizeKey(e: Pick<KeyboardEvent, 'key' | 'code'>): string | null {
  const { key, code } = e;
  if (key.length === 1) {
    // 全角英数字（'２', 'ｚ'）は NFKC 正規化で半角になる
    const ch = key.normalize('NFKC').toLowerCase();
    if (/^[0-9a-z]$/.test(ch)) return ch;
  } else if (!NON_CHAR_KEYS.has(key)) {
    return key;
  }
  return CODE_KEYS[code] ?? null;
}
