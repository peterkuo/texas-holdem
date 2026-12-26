# 產品評審團審查意見：`texas-holdem`

> 修繕進度：已於 v002 完成 Top 3 與關鍵 Bug 修繕
> 審閱日期：2026-12-26｜審閱模式：多觀點產品評審團（唯讀審閱，未修改任何程式碼）
> 綜合評分：**81 / 100**（🟡 75-89 堪用待打磨）｜美學 83 · 介面合理性 72 · 極簡 76 · 傳播 82 · 護城河 91
> 一句總評：核心引擎與加密對戰強到像職業選手，但手機版把模式與悔棋鍵藏到分頁後、按鈕偏小，操作手感拖累了神級內核。

---

## 1. 一句總評與五維短評

> **一句總評**：核心引擎與加密對戰強到像職業選手，但手機版把模式與悔棋鍵藏到分頁後、按鈕偏小，操作手感拖累了神級內核。

| 審查維度 | 分數 | 一句短評 |
| --- | :---: | --- |
| 🎨 美學與視覺氣質 | **83** | 無印暖紙配幾何 SVG 牌面與四色牌桌質感優秀，但綠底配墨綠主按鈕（`#raiseBetBtn`）對比偏弱，手機 6 人桌兩側易貼邊擠壓。 |
| 🖐️ 互動與介面合理性 | **72** | 手機牌桌頁把 `Mode/Eval/Undo/New` 全藏進隱藏的 `.pane-side`，加上 `28px` 快注鍵與「復盤後無下一手鍵」斷鏈，扣分最重。 |
| ✂️ 80/20 極簡與 KISS | **76** | 開局 1 秒直玩免登入，但 59 顆按鈕與 9 個選單顯露重度設定，外觀與難度雙處重複，且座位行動字樣殘留英文工程詞。 |
| 🚀 病毒傳播與分享 | **82** | 題庫、規則參數與房號皆支援深連結＋自製 SVG QR，但開 P2P 房後對話框內缺少直出分享按鈕，多繞一圈才拉得到人。 |
| 🛡️ 差異化護城河 | **91** | 零上傳純客戶端做到 WSOP `raiseId`、多層邊池、L1–L6 單調校準 AI、`◎ Eval` 與 257-bit SRA 逐街翻牌，同類極罕見。 |

---

## 2. 七問直擊

### 賣點是什麼？（誰在什麼情境下最受益？）
- **核心定位**：給「不想被課金手遊／博弈平台抽水與洗牌質疑」的德撲愛好者、牌友聚會與學習者使用的**零依賴純 SVG 德州撲克**。
- **最受益情境**：
  1. **進階練習與教學複盤**：開著 `◎ Eval` 打 L1–L6 校準 AI（含短牌 6+ 與固定／限池制），直接對照真勝率、對標勝率、Pot Odds、Outs 與 Call EV。
  2. **朋友無信任門檻開局**：同桌 `Pass & Play` 防窺幕，或線上透過 4 碼房號＋QR 建立 **Mental Poker SRA** 加密牌局（支援觀戰遮罩與離線 AI 接管）。
- **定位提醒**：技術規格已達精品級，但目前預設頁面把「Solo 娛樂」與「重度模式／Crypto／題庫」平鋪，初次來訪的休閒玩家未必第一眼感知到 `◎ Eval` 與「零作弊 SRA 加密」這兩大殺手鐧。

### 操作方式與介面配置合理、最佳化了嗎？
- **資訊動線 1→2→3**：桌面版（`1280×800`）採左桌右欄單頁架構，`Oval 牌桌 → 中心底池／公牌 → 底部手牌＋加注區` 動線流暢，數字全面啟用 `tabular-nums` 不抖動，可免費檢查（Check）時也會鎖住 `#foldBtn` 防手滑棄牌。
- **四大硬傷（具體位置與扣分原因）**：
  1. **手機版牌桌頁找不到工具列（最致命）**：`style.css` 在 `@media (max-width: 959px)` 設定 `.workspace[data-tab="table"] .pane-side { display: none; }`，而 `.side-toolbar`（`#undoBtn`、`#redoBtn`、`#evalToggleBtn`、`#newHandBtn`、`#modeBtn`）全放在 `.pane-side` 裡。代表手機使用者一進牌桌頁，**完全沒有切換 2–6 人桌／P2P／短牌的 `☰ Mode`、沒有 `↶ Undo`、沒有 `◎ Eval`、也沒有 `↺ New`**，必須先切去 `Record` 或 `Eval` 分頁才找得到工具列！
  2. **未落實 44×44px 拇指熱區**：`style.css` `:root` 寫了 `--tap-min: 44px` 卻從未使用。手機版 `.q-btn`（`#betThirdBtn`、`#betHalfBtn`、`#betPotBtn`、`#betAllInBtn`）只有 `height: 28px`，`#foldBtn / #callCheckBtn / #raiseBetBtn` 為 `min-height: 40px`，`.tab-btn` 為 `40px`，頂部 `#shareBtn / #help` 為 `34px`，`.mini-btn` 只有 `28px`。在快節奏加注區，`28px` 的 `All-In` 緊貼滑桿極易誤觸。
  3. **「復盤（Review）」後的死胡同**：牌局結束彈出 `#handResult` 遮罩後，點擊 `#resultReplayBtn`（Review）會隱藏遮罩讓人看桌面各家攤牌，但 `.self-zone` 的三個行動鍵仍是 `disabled`，**沒有任何「下一手」按鈕出現**；桌面版得去右側點字義像開新局的 `↺ New`（`#newHandBtn`），手機版甚至必須切分頁才能開始下一手。
  4. **危險鍵無防呆 ＋ 桌面鍵盤流空白**：右側計分板 `#resetScoreBtn`（Reset）點下去瞬間清零全部籌碼與累積戰績、毫無二次確認；`app.js` 全域 `keydown` 僅綁定 `?`，沒有德撲玩家習慣的 `F`（Fold）、`C`（Check/Call）、`R/B`（Bet/Raise）、`1–4`（快速尺度）、`Space`（下一手）快捷鍵。
- **手機 6 人桌排版壓力**：`getOpponentCoords(6)` 把兩側對手放在 `x: 12%` 與 `88%`、`y: 60%`，在 `390×844` 上 `.seat-node` 寬 `68–96px`、中央 `.center-hub` 寬達 `84%`（5 張公牌寬度就超過 `220px`），兩側座位容易與最左／最右公牌或桌框視覺摩擦。

### KISS 了嗎？最簡了嗎？
- **首屏 80/20 檢視**：免登入牆、免教學遮罩，開頁 1 秒就能直接打第 1 手，這點很讚。但整體累積達 **59 顆按鈕、11 個 input、9 個 select**，控制項過度外露：
  - **設定重複與權責衝突**：外觀（`felt`、`fourColor`）同時出現在 `#modeDialog` 與 `#helpDialog`；頂部 `.topbar` 放了 `#levelSelect`，但 `#modeDialog` 內的 `#seatConfigBox` 又允許個別座位設成不同 AI 等級—而且只要改一次 `#levelSelect`，`app.js` 就會把全桌所有 AI 等級強制覆寫，也不會在 `Pass & Play`／純人局隱藏 `#levelSelect`。
  - **工程師腔未洗淨**：
    - `#p2pLobbyBox` 直接攤出 `Mental Poker (SRA): encrypted hole-card dealing + progressive Flop/Turn/River public flips` 與 `Transport: WebRTC (PeerJS Cloud) / Same-Browser Tabs`（開發測試用傳輸層）。
    - **18 語系破功細節**：`app.js` 渲染座位狀態（`.seat-act`）與紀錄區（`#actionLog`）時，直接把引擎內部字元 `p.lastAction` / `h.action`（`fold`、`check`、`call`、`raise`、`allin`、`postSB`、`postBB`、`uncalled`）印在畫面上，完全沒有透過 `t()` 翻譯！
  - **建議收進「？」的低頻項**：外觀配色（僅留 `#helpDialog`）、`Same-Browser Tabs` 測試傳輸選項（或折疊進進階參數）、`HOLDEM-RECORD v1` 純文字說明。

### 有達到預期的目標嗎？（對照 README / HANDOFF）
- **內核與對戰 100% 達標甚至超標**：差分測試（NL/SD/Side Pots/Odd Chip/Heads-Up/Incomplete Raise `raiseId`）、Zero-Peek、12/12 變異測試、L1–L6 單調對戰校準、SRA 52/36 張加解密與觀戰遮罩全數實作到位且可驗證。
- **體驗落差在「最後一哩」**：
  - README 宣稱的「手機全視窗 3 分頁流暢打牌」因 `.side-toolbar` 遺留在 `.pane-side` 而打折扣。
  - 「10 題經典決策題庫」可載入與分享深連結，但作答後僅跳 2 秒 Toast（`pzCorrect` / `pzTryAgain`）就強迫照正常牌局繼續打下去，沒有解說收尾，也缺少「重試本題」與「下一題」的閉環。

### 有更好的做法嗎？
1. **手機頂列／行動區權責重劃**：把 `☰ Mode` 與 `↶ Undo` 放進手機永遠看得到的頂列或牌桌上方精簡條，把 `◎ Eval` 切入牌桌左下／頂角切換膠囊，讓 `Table` 分頁真正能獨立完成所有高頻操作。
2. **情境式主行動列**：牌局結束且使用者關閉遮罩進入復盤（`state.ended && !uiState.showResult`）時，把原本灰掉的 `Fold / Check / Bet` 整排切換成 `[下一手]`＋`[看結算]`（破產時＋`[免費補碼]`），消滅死胡同。
3. **牌桌主 CTA 跳色**：在深綠／深藍／深灰牌桌上，`.act-btn.primary`（`#raiseBetBtn`）改採溫暖高對比色（如 `--gold` 琥珀金底黑字或純白高反差邊框），維持「全牌桌僅 1 顆主視覺焦點」，不再綠配綠。

---

## 3. 六大評審犀利點評

- **🎨 美學與視覺總監**：無印暖紙外殼與自製幾何 SVG 牌面很有日用品秩序感，但深松綠牌桌內的 `#raiseBetBtn` 硬套同一支墨綠色 `--accent` 變成綠配綠失去主焦點，且手機 6 人桌兩側座位（`12%`/`88%`）緊貼中央 5 張公牌，建議改用琥珀金做牌桌內唯一強調色並微調橢圓縱深。
- **🖐️ 互動與介面合理性審查員**：把 `.side-toolbar` 鎖在手機隱藏的 `.pane-side` 裡，等於讓手機玩家在牌桌上找不到 `Mode`、`Undo` 和 `◎ Eval`，再加上 `.q-btn` 只有 `28px`、點 `Review` 復盤後居然沒有 `Next Hand` 鍵，這三個手感斷點不修太浪費好引擎。
- **✂️ 80/20 減法極簡師**：59 顆按鈕裡藏了不少冗餘—`#modeDialog` 與 `#helpDialog` 重複放了桌布與四色牌開關，`#p2pLobbyBox` 把給開發測試用的 `Same-Browser Tabs` 與 `SRA` 密碼學名詞直接攤在玩家眼前，頂部 `#levelSelect` 還會偷偷蓋掉自訂座位等級。
- **🚀 病毒傳播與分享顧問**：規則與題庫都做了短網址參數＋自製 SVG QR 很加分，但點 `Create Room` 開完 P2P 房後，`#p2pRoomInfo` 竟只顯示一串純文字房號而沒有現場的「邀請／QR」按鈕，逼使用者關掉彈窗再去右上角找 `#shareBtn`，平白折損開房拉人率。
- **😈 魔鬼代言人**：號稱支援 18 國語言，結果切到非英語語系時，每個對手座位上依然頂著大寫的 `FOLD`、`CALL 20`、`ALLIN`，紀錄區也吐出 `postSB`、`uncalled` 這類原始字串，一秒露出工程師原型破綻。
- **🎯 領域／目標族群專家**：`raiseId` 不足額加注保護、Heads-Up BTN=SB 先攻、`◎ Eval` 針對對手 AI 等級校準勝率與 Call EV，全都是真正懂德州撲克的硬核亮點；但 10 題經典題庫答完只閃 2 秒 Toast 就繼續打完剩餘幾條街，沒給正解脈絡與「下一題」按鈕，訓練爽感只做了一半。

**⚔️ 評審團觀點衝突處**：
- **✂️ 極簡師 vs 🎯 領域專家**：極簡師想把 `Same-Browser Tabs`、重複的外觀區與過多的變體控制往後收；領域專家堅持 NL/FL/PL/短牌 6+ 與 `◎ Eval` 是核心護城河絕不能砍，共識是「保留專業功能，但移除重複項、隱藏測試用傳輸選項，並把外觀統一收進 `？`」。
- **🎨 美學總監 vs 🖐️ 互動審查員**：美學總監想縮減手機座位寬度避免 6-Max 擠到公牌；互動審查員堅持不可再壓縮任何觸控區，必須把 `.q-btn`、`.act-btn` 與頂部按鈕全面拉回 `≥ 44px`，雙方折衷解法是釋放 `.table-meta-bar` 垂直高度給 `.oval-arena`、微調兩側座位 `y` 座標避開公牌水平帶。

---

## 4. 🏆 Top 3 最該改的高槓桿升級建議

1. **救回手機端牌桌控制權＋補齊復盤「下一手」與 44px 拇指熱區**（投入小 × 爽度極高）
   - **位置**：`index.html`（`.topbar` / `.self-zone` / `.side-toolbar`）、`style.css`（`@media (max-width: 959px)`）、`app.js`（`renderBetControls`）
   - **做法**：在手機端保留 `☰ Mode`、`↶ Undo`、`◎ Eval` 可於牌桌主畫面一鍵點擊（可置於精簡頂列或 `.self-head` 旁，移除多餘重複徽章騰出空間）；將 `.q-btn`、`.act-btn`、`.tab-btn`、`.icon-btn` 全面拉回 `min-height: 44px`；當 `state.ended && !uiState.showResult`（使用者剛點完 `#resultReplayBtn` 復盤）時，於 `.primary-action-row` 直接呈現高對比 `[下一手]`（與破產時的 `[免費補碼]`）按鈕。
2. **中文化／在地化全部行動字串 ＋ 消滅綠配綠主按鈕 ＋ 刪除重複設定**（投入極小 × 體感大升級）
   - **位置**：`app.js`（第 777 行 `.seat-act` 與第 1066 行 `renderActionLog`）、`style.css`（`.table-felt .act-btn.primary`）、`index.html`（`#modeDialog`）
   - **做法**：將 `fold / check / call / bet / raise / allin / postSB / postBB / uncalled` 全部走 `t(...)` 在地化；牌桌內的 `#raiseBetBtn.act-btn.primary` 改用高對比 `--gold` 琥珀金底深字（對齊「全牌桌單一視覺焦點」）；移除 `#modeDialog` 內與 `#helpDialog` 重複的「Appearance」區塊，並於開房後的 `#p2pRoomInfo` 旁直接加一顆 `[邀請 / QR]` 按鈕呼叫 `#shareDialog`。
3. **打通「經典題庫」學習閉環 ＋ 補上桌面鍵盤快捷鍵與 Reset 防呆**（投入中低 × 留存率顯著提升）
   - **位置**：`index.html`（`#puzzleBanner`、`#resetScoreBtn`）、`app.js`（`performAction`、`keydown`、`resetScoreBtn.onclick`）
   - **做法**：在 `#puzzleBanner` 加上 `[重試]` 與 `[下一題]` 按鈕，作答後不再只閃 2 秒 Toast，而是給出明確對錯提示與解法重點；補上桌面版熱鍵（`F` 棄牌、`C` 過／跟、`R` 加注、`1–4` 尺度、`Space` 下一手、`Z` 悔棋）並寫進 `？`；`#resetScoreBtn` 改為兩段式確認（「再點一次確認重置」）防手滑清空戰績。

---

## 5. 💎 最值得保留、千萬別改壞的原亮點

- **純零依賴硬核撲克引擎（`holdem-core.js`）**：O(1) 位元遮罩 7 張比牌、WSOP 不足額全下 `raiseId`、多層 Main/Side Pots、順時針 Odd Chip、Heads-Up BTN/SB 先攻與 NL/FL/PL/短牌 6+ 全鏈路同步，已通過差分、性質與 12/12 變異測試，**引擎邏輯千萬別亂動**。
- **Zero-Peek L1–L6 校準 AI 與實時 `◎ Eval`（`holdem-ai.js`）**：嚴格吃 `visibleState`、CRN 蒙地卡羅＋精確河牌枚舉＋貝葉斯範圍加權，且針對目前選擇的對手等級計算 `calibratedWinRate`、Pot Odds、Outs 與 Call EV，這是本案最具專業護城河的靈魂功能。
- **無信任門檻 P2P 加密與純 SVG 卡片（`mental-poker.js` + `poker-cards.js`）**：257-bit SRA 底牌加密＋逐街翻牌＋局後驗證＋觀戰者私牌嚴格遮罩（`filterSpectatorMessage`）＋離線 AI 接管，搭配自製幾何 SVG 國王／皇后／騎士牌面與 `offline.html` 單檔版。

---

## 6. 📋 給開發窗口的討論起手式（精準改版指令）

> 本次審查確認 `texas-holdem` 核心規則、AI 校準與 SRA 加密內核已達精品水準（護城河 91 分），主要扣分集中在手機端操控斷鏈與介面去蕪存菁。請先與我對齊以下改版順序後再動手實作：
> 1. **手機與復盤動線修補**：將 `☰ Mode`、`↶ Undo`、`◎ Eval` 從僅在桌面／分頁顯示的 `.pane-side` 釋放回手機牌桌主視圖可直接觸達的位置；將 `.q-btn`、`.act-btn`、`.tab-btn`、`.icon-btn` 落實 `--tap-min: 44px`；並於點擊 `#resultReplayBtn` 復盤關閉 `#handResult` 後，在 `.primary-action-row` 顯示「下一手」按鈕避免死胡同。
> 2. **視覺對比與在地化修正**：深色牌桌內的主行動鍵 `#raiseBetBtn.act-btn.primary` 改採高對比暖金焦點色避免綠配綠；將 `.seat-act` 與 `#actionLog` 內的 `fold/call/raise/allin/postSB/postBB/uncalled` 全數接入 `t()` 18 語系翻譯。
> 3. **80/20 減法與防呆／題庫閉環**：移除 `#modeDialog` 內與 `#helpDialog` 重複的 Appearance 區塊、將測試用 `Same-Browser Tabs` 收納或降權；在 `#p2pRoomInfo` 內直接提供「分享房號／QR」按鈕；`#resetScoreBtn` 加上兩步防誤觸確認；`#puzzleBanner` 補齊「重試／下一題」與解法提示，並為桌面端加上 `F/C/R/1-4/Space/Z` 快捷鍵。
> 請先評估上述第 1～3 點的版面配置方案與手機 6 人桌兩側座位座標微調（避開 5 張公牌邊緣），確認後再執行鎖定與實作，並重跑 6 道驗收測試。
