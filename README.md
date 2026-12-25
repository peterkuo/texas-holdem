# Texas Hold'em

Live site: https://peterkuo.github.io/texas-holdem/

Public Web App Directory: https://peterkuo.github.io/webApps/

A free, zero-dependency, pure-SVG **Texas Hold'em** web app (2–6 players) designed for casual entertainment using **100% virtual chips only** (free one-click rebuy when busted; no real money, deposits, or gambling).

## Features
- **Dynamic 2–6 player tables** (6-Max default, Heads-Up 2P supported with correct BTN/SB rules).
- **Rule variants synced end-to-end**: No-Limit (`NL`), Fixed-Limit (`FL`), Pot-Limit (`PL`), and Short Deck 6+ (`36 cards`, Flush > Full House / Trips > Straight toggles), stack depths (`50BB / 100BB / 200BB`), optional Ante, tournament escalating blinds, and auto-muck.
- **Exact poker core**: O(1) bitmask 7-card evaluator (verified against brute-force C(7,5)), multi-layer main & side pots, uncalled-bet refunds, clockwise odd-chip splits, and WSOP incomplete-raise (`raiseId`) reopening guards.
- **Human-ceiling AI (Lv.1–Lv.6)**: Strictly zero-peek (`visibleState` only), position-aware Chen/Short-Deck preflop ranges, CRN Monte Carlo equity + exact heads-up river enumeration, Bayesian range weighting, draw outs, pot odds / SPR, C-Bet, balanced bluffing, and duplicate-seat calibration (`tools/calibrate-levels.mjs`).
- **Real-time Evaluation (`◎ Eval`)**: Live equity %, `opponentLevel`-calibrated win rate, pot odds %, best 5-card hand, draw outs, call EV, and recommended action sizing.
- **Zero-trust Online P2P (Mental Poker SRA)**: Native WebRTC (PeerJS Cloud signaling, zero CDN JS) with 4-character room codes, QR `<svg>`, up to 8 read-only spectators (strictly redacted hole cards), 257-bit safe-prime $Q_p$ SRA dealing (Mode A hole cards + Mode B progressive Flop/Turn/River flips), post-hand proof verification, 90s reconnect window, key handover to AI on voluntary leave, and transparent host-delegated AI badge.
- **Records & Classic Puzzles**: `HOLDEM-RECORD v1` export/download and manual paste-to-restore (`#ioDialog`), plus **10 classic decision & endgame puzzles** shareable via link & QR.
- **Undo / Forward**: Instant unconditional undo vs AI; request → accept/decline between human players.
- **Responsive UI**: Single-page dual-pane desktop layout (`1280×800`) and full-viewport mobile table (`390×844`) with 3 bottom tabs (`Table / Record / Eval`) preserving bet slider state, fullscreen Pass & Play anti-peek curtain, 4 eye-care felt themes, and 4-color suit toggle.
- **18 languages & offline HTML**: Works fully offline after first visit or via the self-contained downloadable `offline.html` (`Ctrl+S` / `⌘S`; online P2P excluded from the offline file).

## Add to Home Screen
- **iPhone / iPad (Safari)**: Tap Share → Add to Home Screen → Add.
- **Android (Chrome)**: Open the `⋮` menu → Install or Add to Home screen.

## Privacy & Analytics
Online page views on the official GitHub Pages origin are counted once per visible visit via GoatCounter with fixed path `/texas-holdem/` (no URL query params, room codes, cards, or inputs sent; disabled on `localhost`, `file://`, and `offline.html`). All gameplay stats and preferences stay strictly in local browser storage.

## Development & Verification
```sh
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

## License
I write under the pen name TaiOne, which sounds like Taiwan. Copyright © 2026 TaiOne. Released under the [MIT License](./LICENSE).
