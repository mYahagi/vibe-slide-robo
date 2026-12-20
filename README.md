# スライドロボ

「ロボットは壁か他のロボットにぶつかるまで止まらない」ルールで、指定のロボットをターゲットへ最短手数で運ぶパズルゲームです。ブラウザで動きます。

![プレイの様子](docs/demo.gif)

## 起動

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # dist/ に静的ファイルを出力
npm test         # ロジックとソルバーのテスト
npm run record:demo  # docs/demo.gif を撮り直す（システムの Chrome を使用）
```

## 技術構成

- TypeScript + Vite（フレームワークなし、Canvas 描画）
- 最短手数ソルバー: IDA* + 置換表。下界は「ロボットを無視し直線上どこでも止まれる」と緩和した BFS 距離。Web Worker で実行し UI を止めない
- 盤面はシード付き乱数で生成。URL の `#数字` が盤面番号で、同じ番号なら同じ盤面

## ファイル

| ファイル | 内容 |
| --- | --- |
| `src/board.ts` | 盤面データ・盤面生成・移動ルール |
| `src/solver.ts` | 最短手数ソルバー |
| `src/solver.worker.ts` | ソルバー用 Web Worker |
| `src/render.ts` | Canvas 描画 |
| `src/main.ts` | ゲーム進行・入力・UI |
| `scripts/record-demo.ts` | プレイ動画 GIF の撮影スクリプト |

## 操作

- ロボットをドラッグ／スワイプ、またはロボットを選んで行きたい方向のマスをクリック
- `1`〜`4` ロボット選択、矢印キー / WASD 移動、`Z` 戻す、`R` リセット、`N` 次へ、`T` 60秒タイマー
