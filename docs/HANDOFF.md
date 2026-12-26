# 德州撲克 (`texas-holdem`) 專案交接

## 目標與使用情境
- 撲克牌類家族第四款作品（全球最受歡迎撲克遊戲），提供 2～6 人動態座位（預設 6-Max，含 2 人單挑 Heads-Up）、單機／同機傳玩／線上 P2P 混搭、AI Lv.1–Lv.6、Mental Poker SRA 加密（Mode A 底牌 2 張＋Mode B Flop/Turn/River 逐街翻牌）與局後驗牌、「◎ 評估」（勝率／底池賠率／最佳 5 張／Outs／建議尺度）、NL/FL/PL/短牌 6+ 變體全鏈路同步、10 題經典決策題庫、`HOLDEM-RECORD v1` 匯出／貼上還原、18 語系與 `offline.html`。

## 使用者已確認的偏好、專案例外及原因
- 使用者授權全自動實作 `C:\projects\webApp\texas-holdem`，完成全部測試與 6 道品質驗收後直接執行 `git & gh` 發布至 `peterkuo/texas-holdem` 與 GitHub Pages，並同步公開清單 `webApps`。
- 專案例外：`p2p-net.js`（頻道前綴 `taione-txh-`）排除於 `offline.html`；`offline.html` 保留 R042 `moreAppsLink` 單一白名單外連；錯誤逃生使用 `location.replace(location.href)`。

## 檔案分工、資料保存、版本與快取機制
- 共用四件套：`qr.js`、`poker-cards.js`、`mental-poker.js`、`p2p-net.js`（前綴 `taione-txh-`）。
- 遊戲核心與 UI：`holdem-core.js`、`holdem-ai.js`、`app.js`、`locales.js`、`style.css`、`index.html`。
- 基礎設施：`version.js`（`v002`）、`sw.js`、`site.js`（GoatCounter `/texas-holdem/`）、`download.js`、`versions.js`、`offline.html`。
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
- **2026-12-26 七點式靜態審查 ＋ 1,000 局無頭壓測（`tools/state-test.mjs`）PASS**：
  - `node tools/state-test.mjs` → `PASS: [texas-holdem] 1000 games, 0 errors`（涵蓋 NL/PL/FL/SD、2–6 人、Ante/Tourney、10% 重複 `reqId` 冪等、10% 舊 `seq` 亂序丟棄、5% `controllerEpoch` 切換、每 5 步 JSON 往返序列化與資訊隔離、牌張／籌碼守恆與記憶體穩定）。
  - 最小局部修復 7 項問題：
    1. `holdem-core.js`：`applyAction` 補齊 `Number.isFinite(toAmt)` 防護（阻擋 `NaN`/`Infinity` 穿透範圍檢查導致籌碼變 `NaN`）。
    2. `holdem-core.js`：`state` 新增 `seq`/`controllerEpoch`/`processedReqIds`（上限 200），`applyAction` 前置冪等／舊 `seq`／舊 `epoch` 防護（重複終局 `reqId` 亦安全冪等），`cloneState`/`startHand`/`loadPuzzleState` 同步保留。
    3. `holdem-core.js` + `app.js`：新增 `settleTimeoutSeat` 並修復 P2P 斷線 90 秒逾時直接設 `ended=true` 未派彩導致底池蒸發的嚴重缺陷（含 `onHandEnded()` 與 `broadcastP2PState()`）。
    4. `p2p-net.js`：`filterSpectatorMessage` 補刪實際秘密欄位 `fullBoard`/`seed`/`processedReqIds`/`undoStack`/`redoStack`（原本誤寫為不存在的 `boardHidden`）；`ws.onopen` 與 `close()` 補齊 `this.closed` 防護、`heartbeatTimer = null` 與 `seenMsgIds.clear()`。
    5. `app.js`：`executeUndo`/`handleForward` 補遞增 `controllerEpoch` 與呼叫 `scheduleAiIfNeeded()`，防止落回 AI 回合時死鎖。
    6. `app.js`：`scheduleAiIfNeeded` 捕捉並二次核對 `controllerEpoch`/`handNumber`/`seq`，防止過期 AI 定時器誤出牌。
    7. `app.js`：補集中式 `cleanup()` + `pagehide` 監聽、P2P 客端 `pendingGuestAction` 防狂點鎖與 `reqId`/`seq` 附帶、`txh_state` 舊 `seq` 亂序丟棄、房主 `txh_undo_req` 席次驗證、`reconnectToken` 重連歸席、`voluntary`/`mp_key_handover` 同步遞增 `controllerEpoch` 與廣播，以及 `resetScoreBtn` 阻擋 P2P 客端改寫本地籌碼。
  - 重建 `offline.html` 並全數通過：`node --test tools/verify.mjs`（16/16）、`stability-lint.mjs`（0 error, 0 warn）、`test-properties.mjs`、`test-crypto-p2p.mjs`、`test-mutation.mjs`（12/12 killed）。
  - `[KNOWN_BUGS_CANDIDATE]`：金額／下注驗證若僅寫 `amt < min || amt > max` 會被 `NaN`/`Infinity` 穿透而汙染整數籌碼守恆（必加 `!Number.isFinite(amt)`）；且過濾函式欄位名須與核心真實欄位一致（如本案 `boardHidden` vs `fullBoard`），否則會靜默漏濾未來公牌。
- **2026-12-26 依 `docs/REVIEW.md` 完成 `v002` Top 3 與關鍵體驗修繕**：
  1. **手機牌桌控制權與 44px 熱區（R100）**：於手機牌桌頁新增 `.mobile-quick-bar`（`☰ Mode`、`↶ Undo`、`◎ Eval`、`↺ New`），將 `.m-tool-btn`、`.q-btn`、`.act-btn`、`.tab-btn`、`.icon-btn`、`.ctrl-select`、`.mini-btn` 全面拉至 `>= 44px`；微調 6 人桌兩側座位座標（`x:11%/89%, y:69%`）避開中央公牌帶；補齊復盤模式 `#reviewActionRow`（`下一手`／`看結算`／破產時`免費補碼`）消滅復盤死胡同。
  2. **在地化、主焦點跳色與 80/20 減法**：新增 `formatActionLabel()` 與 18 語系 `act_*` 鍵值，消除座位與紀錄區英文原始行動字串（`postSB`/`postBB`/`uncalled`/`allin` 等）；深色牌桌內主按鈕 `.table-felt .act-btn.primary` 改採高對比暖琥珀金底深字；移除 `#modeDialog` 重複的 Appearance 區塊（統一於 `?`）、將測試用傳輸層收進 `<details>` 進階設定、於 `#p2pLeaveRow` 新增 `[邀請 / QR]` 直達分享鍵，並於純真人 Pass & Play 自動隱藏 `#levelSelect`。
  3. **經典題庫閉環、桌面快捷鍵與重置防呆（R099）**：`#puzzleBanner` 新增持續顯示之作答解說 `#puzzleFeedback` 與 `[重試]`／`[下一題]` 按鈕；補齊桌面熱鍵（`F`/`C`/`R`/`B`/`1-4`/`Z`/`Space`/`?`）並寫入 `?` 說明；`#resetScoreBtn` 改為 4 秒兩段式確認防誤觸。
  4. **重建 `offline.html` 並全數驗收通過**：`verify.mjs`（16/16）、`stability-lint.mjs`（0 error, 0 warn）、`stability-smoke.mjs`（5/5）、`test-e2e-edge.mjs`（含 44px 熱區與中文行動字串迴歸斷言，桌機／手機皆 0px 溢出、0 error）、`test-properties.mjs`（300 局 PASS）。
- **2026-12-27 依 `POKER-GAME-SPEC.md` 最新版面與互動規範對齊**：
  1. **桌機 `>= 960px` 左側 100% 全滿屏大牌桌**：以 CSS Grid ＋ `.workspace { display: contents }` 將 `.topbar` 收進右側欄（`308px–344px`）最上方，左側牌桌從頂到底滿屏（`1280×800` 下 `tableH=782px`），依可用寬高自適應放大牌面（`board=79px`、`hero=87px`、`seat` 牌面同步放大），零重複 DOM ID、手機 `390×844` 維持精簡頂列＋滿版牌桌＋底部 3 分頁。
  2. **多人桌座位方位與玩家標示一致化**：新增 `formatPlayerBaseName()` / `formatSeatDisplay()` 與 18 語系 `seatYou` / `seatPosYou`（並補齊 `EXTRA_LOCALES` 的 `you`、`seatLabel`、`evalOff`、`evalOn`、`evalLocked`），於牌桌座位／Hero 區、計分板、行動紀錄、結算明細與回合提示列一致標示位置與 `（你）`（例：`BTN（你）`、`座位 1（你）`、`SB · AI 1`），並修正多人／P2P 視角下座位名稱硬寫「你」的問題。
  3. **消滅偽按鈕與結算彈窗 `×` 關閉鍵**：將 `#evalStatusTag` 由 `<span>` 改為真正可點擊切換的 `<button type="button">`（支援鎖定停用態與手機 44px 熱區）；於 `#handResult .result-card` 新增低調 `#resultCloseBtn` (`×`) 關閉鍵（支援 RTL 鏡像與 `Escape` 關閉），點選後進入 `#reviewActionRow` 檢視殘局。
  4. **Pointer-Events 隔離與驗證**：補齊 `.seat-node`、`.board-slot`、`.pcard-svg` 的 `pointer-events: none` 隔離；更新並修復 `tools/test-e2e-edge.mjs`（補 `catch` 防止 `finally` 內 `process.exit` 吞錯），同步斷言桌機頂對齊、響應式放大牌面、座位方位標示、`#evalStatusTag` 可點切換、`#resultCloseBtn` Hit-Test 與關閉、`de`/`ar` RTL 0px 溢出。
  5. **重建 `offline.html` 並全數驗收通過**：`verify.mjs`（16/16）、`stability-lint.mjs`（0 error, 0 warn）、`test-e2e-edge.mjs`（`desktop 1280×800 / mobile 390×844 / de / ar-rtl` 全 0px 溢出、0 console error、`p2p-dual-tab=OK`、`offline-file=OK`）。
- 待實機人工驗證：iPhone Safari / Android Chrome 主畫面安裝與安全區清晰度、跨 NAT 公網 WebRTC 連線。
