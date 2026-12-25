# 德州撲克 (`texas-holdem`) 專案交接

## 目標與使用情境
- 撲克牌類家族第四款作品（全球最受歡迎撲克遊戲），提供 2～6 人動態座位（預設 6-Max，含 2 人單挑 Heads-Up）、單機／同機傳玩／線上 P2P 混搭、AI Lv.1–Lv.6、Mental Poker SRA 加密（Mode A 底牌 2 張＋Mode B Flop/Turn/River 逐街翻牌）與局後驗牌、「◎ 評估」（勝率／底池賠率／最佳 5 張／Outs／建議尺度）、NL/FL/PL/短牌 6+ 變體全鏈路同步、10 題經典決策題庫、`HOLDEM-RECORD v1` 匯出／貼上還原、18 語系與 `offline.html`。

## 使用者已確認的偏好、專案例外及原因
- 使用者授權全自動實作 `C:\projects\webApp\texas-holdem`，完成全部測試與 6 道品質驗收後直接執行 `git & gh` 發布至 `peterkuo/texas-holdem` 與 GitHub Pages，並同步公開清單 `webApps`。
- 專案例外：`p2p-net.js`（頻道前綴 `taione-txh-`）排除於 `offline.html`；`offline.html` 保留 R042 `moreAppsLink` 單一白名單外連；錯誤逃生使用 `location.replace(location.href)`。

## 檔案分工、資料保存、版本與快取機制
- 共用四件套：`qr.js`、`poker-cards.js`、`mental-poker.js`、`p2p-net.js`（前綴 `taione-txh-`）。
- 遊戲核心與 UI：`holdem-core.js`、`holdem-ai.js`、`app.js`、`locales.js`、`style.css`、`index.html`。
- 基礎設施：`version.js`（`v001`）、`sw.js`、`site.js`（GoatCounter `/texas-holdem/`）、`download.js`、`versions.js`、`offline.html`。
- 資料保存：`localStorage` key `texas-holdem:state:v1`（`schemaVersion: 1`，`try/catch` 包裝，單／多人戰績分離）。

## 單檔離線版產生與驗收、授權和素材來源
- `node tools/offline.mjs` 產生 `offline.html`，內含 MIT License 全文、18 語系與純 SVG 牌面，零外部資源。
- 全部素材（SVG 牌面、PNG 圖示 `tools/gen-icons.mjs`、QR、加密、AI）均為自製零依賴程式碼，MIT License（Copyright © 2026 TaiOne）。

## 本機預覽、測試、建置及發布指令
```powershell
node tools/prepare-preview.mjs
node tools/preview.mjs
node --test tools/verify.mjs
node tools/test-differential.mjs
node tools/test-properties.mjs
node tools/test-crypto-p2p.mjs
node tools/test-mutation.mjs
node tools/calibrate-levels.mjs --deals 150
node tools/test-e2e-edge.mjs
```

## GitHub 儲存庫、分支、Pages 來源、正式網址
- 儲存庫：`peterkuo/texas-holdem`（公開，分支 `main`，Pages 來源 `main` / `/`）
- 正式網址：`https://peterkuo.github.io/texas-holdem/`

## 已測項目與結果、實機待測項目
- 全部 6 道品質驗收 PASS（詳見 `AUDIT_REPORT.md`）。
- 待實機人工驗證：iPhone Safari / Android Chrome 主畫面安裝與安全區清晰度、跨 NAT 公網 WebRTC 連線。
