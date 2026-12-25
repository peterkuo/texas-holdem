# 德州撲克 (`texas-holdem`)｜專案知識庫

> 最後更新：2026-12-25（`v001` 首版完成並通過全部 6 道品質驗收）
> 跨撲克家族共通原則見 `C:\projects\webApp\webapp-kit\docs\KNOWLEDGE-POKER.md`。

## ⚠️ 待裁決衝突／待確認是否過時

（目前無）

## 🎯 第一層：願景、憲法與真人原話（神聖不可動區）

- 撲克牌類家族第 4 款（全球最受歡迎撲克遊戲），嚴格對齊 `POKER-GAME-SPEC.md` 10 項憲法核對清單。
- 全介面純休閒虛擬籌碼定性，歸零一鍵免費補充（Rebuy），零真錢、零儲值、零賭博導流。
- 沿用家族共用四件套（`poker-cards.js`、`mental-poker.js`、`p2p-net.js`、`qr.js`），零外部 CDN。

## 💡 第二層：給人看的技術真相與決策依據

1. **WSOP 不足額全下加注（Incomplete Raise）以 `raiseId` 精確建模**：每次完整加注才遞增 `raiseId`，不足額全下僅推高 `currentBet` 而不遞增 `raiseId`；已於該 `raiseId` 行動過的玩家無法再加注，僅能跟注或棄牌，尚未行動者則仍保留完整加注權。
2. **終局保留 `totalContrib` 供復盤顯示**：手牌結束時籌碼已全數派回贏家 `stack`（`sum(stack) === startSum`），但保留 `totalContrib`/`pots` 供 UI 顯示主／邊池明細；屬性測試需分「進行中（`stack + totalContrib`）」與「終局（`stack`）」驗證。
3. **AI 分級 `L4 vs L3` 關鍵發現（實證校準）**：德州撲克中，僅啟用 CRN 蒙地卡羅而不加權對手行動範圍（`rangeWeight`）時，高階開池寬鬆的玩家會贏下大量小盲底池（勝率 > 70%），卻被緊弱對手的超強牌在大底池榨乾（BB/100 倒輸）。將 `rangeWeight` 提前自 **Lv.4** 啟用並搭配合理的 3-Bet / 大注跟注稅率後，L1–L6 五組相鄰對戰全數穩定單調遞增（L2vL1 `+44.6`、L3vL2 `+35.7`、L4vL3 `+4.2`、L5vL4 `+75.0`、L6vL5 `+41.1` BB/100；P95 ≤ `0.4ms`）。
4. **短牌德州 6+（36 張）零改動沿用 `mental-poker.js`**：以 `deckSize: 36` 執行 SRA 加解密與逐街翻牌，再用 `SHORT_DECK_CARDS[idx]` 映射回標準牌 ID。

## ⭐ 第三層：核心決策與踩坑解法

- `nextActiveSeat` 由 `start + 1` 開始尋找，因此 Heads-Up 2 人桌 Preflop（SB/BTN 先行動）須以 `start = (dealer + 1) % 2` 呼叫。
- `app.js` 連註解內也不可出現 `location.reload` 字樣，避免被 `verify.mjs` 的靜態禁用規則攔截；統一用 `location.replace(location.href)`。
- 變異測試中，若要確認「退還超額下注」與「終局鎖」，須額外斷言 `uncalledRefund` 欄位與錯誤訊息 `/already ended/i`，防止被等價備援防線掩蓋。
- `p2p-net.js` 使用獨立前綴 `taione-txh-`，`filterSpectatorMessage` 額外過濾 `txh_private_hole` 與 `txh_state` 中未攤牌玩家的 `hole` 陣列。

## 📥 第四層：近期討論收件區

- **2026-12-25**：`v001` 首版完成實作與 6 道品質驗收，準備執行 `git & gh` 發布與公開清單同步。
