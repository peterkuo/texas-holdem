# `texas-holdem` 專案規範與例外

- 本專案為撲克牌類家族第四款作品「德州撲克」，嚴格遵守：
  1. `C:\projects\AGENTS.md`
  2. `C:\projects\webApp\webapp-kit\AGENTS.md`
  3. `C:\projects\webApp\webapp-kit\docs\POKER-GAME-SPEC.md`
  4. `C:\projects\webApp\webapp-kit\docs\KNOWLEDGE-POKER.md`
- **專案例外與技術邊界**：
  - `p2p-net.js`（頻道前綴 `taione-txh-`）排除於 `offline.html`，離線單檔僅提供單機／同機傳玩／題庫／牌譜／AI。
  - `offline.html` 保留 R042 `moreAppsLink` 單一白名單外連（僅點擊開啟，不預載）。
  - 錯誤逃生按鈕一律使用 `location.replace(location.href)`，禁止 `location.reload`。
  - 全介面純虛擬籌碼計分，歸零一鍵免費補充，禁止任何真錢、儲值或賭博導流。
- **開發與驗收指令**：
```powershell
node tools/prepare-preview.mjs
node tools/offline.mjs
node --test tools/verify.mjs
node tools/test-differential.mjs
node tools/test-properties.mjs
node tools/test-crypto-p2p.mjs
node tools/test-mutation.mjs
node tools/calibrate-levels.mjs --deals 150
node tools/test-e2e-edge.mjs
```
