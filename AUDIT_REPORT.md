# Texas Hold'em (`texas-holdem`) v001 — Quality Audit Report

Date: 2026-12-25
Version: `v001`
Repository: `peterkuo/texas-holdem`
Live URL: `https://peterkuo.github.io/texas-holdem/`

## 10-Item Poker Constitution Checklist
1. **Dynamic 2–6 player seats (1–6 Humans + AI Lv.1–6 backfill)**: PASS (6-Max default, Heads-Up 2P–6P; `solo`, `local`, `p2p` mix-and-match).
2. **Pure casual virtual chips boundary**: PASS (100% virtual chips, free one-click Rebuy when busted, zero real money/deposits/gambling).
3. **Complete Texas Hold'em rules core**: PASS (O(1) bitmask 7-card evaluator Royal Flush → High Card, exact kickers & Split Pots with clockwise odd-chip, Heads-Up BTN=SB acts first preflop / BB first postflop, multi-layer Main + Side Pots, explicit uncalled-bet refunds, WSOP Incomplete Raise `raiseId`, All-in runout, Muck/Showdown order).
4. **Undo / Forward iron law**: PASS (AI always grants freely back to prior human turn; human-to-human uses Request → Accept/Decline; UI strictly uses `↶ 悔棋 │ ↷ 前進`, zero occurrences of `重做`).
5. **Zero-trust Online P2P (Mental Poker SRA)**: PASS (257-bit safe-prime $Q_p$, Mode A 2 private hole cards + Mode B progressive Flop 3 / Turn 1 / River 1 public flips for both 52-card and 36-card Short Deck, post-hand proof verification, 4-char room code + SVG QR, up to 8 read-only spectators with `filterSpectatorMessage` redaction, 90s reconnect window, key handover to AI on voluntary leave, transparent host-delegated AI badge, prefix `taione-txh-`).
6. **Human-ceiling AI + zero peeking + L1–L6 calibration**: PASS (strict `visibleState` isolation, position-aware Chen/Short-Deck ranges, CRN Monte Carlo equity + exact heads-up river enumeration, Bayesian range weighting, draw outs, pot odds/SPR, C-Bet, balanced bluffing, duplicate-seat calibration monotonic 5/5).
7. **Real-time Evaluation (`◎ Eval`)**: PASS (Equity %, `opponentLevel`-calibrated win rate, Pot Odds %, best 5-card hand, draw outs, call EV, recommended action & sizing; multiplayer consent policy with zero `讓子`).
8. **Rule variants synced end-to-end**: PASS (NL / FL / PL / Short Deck 6+ with Flush > Full House & Trips > Straight toggles, 50BB/100BB/200BB, Ante, tournament escalating blinds, auto-muck; synced across URL `#r=...`, records `RULES:`, puzzles, P2P, and AI).
9. **Action records, showdown review & 10 classic puzzles**: PASS (`HOLDEM-RECORD v1` export/download + manual paste restore, post-round showdown overlay, 10 classic decision/endgame puzzles with shareable links & QR).
10. **Dual-pane desktop + 3-tab mobile + Pass & Play anti-peek curtain**: PASS (`1280×800` single-page dual-pane; `390×844` full-viewport table + 3 bottom tabs preserving draft bet, 0px overflow; fullscreen anti-peek curtain; 18 languages, `offline.html`, `v001 by TaiOne`, independent share dialog + QR `<svg>`, cumulative scoreboard).

## 6 Mandatory Quality Gates Summary

| Gate | Command | Result |
| --- | --- | --- |
| 1. Differential vs Reference C(7,5) | `node tools/test-differential.mjs` | **PASS** — `nl_pairs=3000, sd_pairs=1200, sidepots=OK, oddchip=OK, headsup=OK, incomplete_raise=OK, pot_limit=OK, fixed_limit=OK` |
| 2. Property-Based & Zero-Peek | `node tools/test-properties.mjs` | **PASS** — `hands=300, actions=3646, zero-peek=OK, chip-zero-sum=OK, deck-conserve=OK, record-roundtrip=OK, puzzles=10/10` |
| 3. Duplicate AI Calibration (L1–L6) | `node tools/calibrate-levels.mjs --deals 150` | **PASS** — 300 hands/pair: L2vL1 `+44.6`, L3vL2 `+35.7`, L4vL3 `+4.2`, L5vL4 `+75.0`, L6vL5 `+41.1`, L6vL1 `+174.3` BB/100; P95: L1–L5 `≤0.2ms`, L6 `0.4ms`; `illegal=0, monotonic=OK(5/5)` |
| 4. Targeted Mutation Testing | `node tools/test-mutation.mjs` | **PASS** — `12/12 killed (100%)` |
| 5. Crypto & P2P Adversarial | `node tools/test-crypto-p2p.mjs` | **PASS** — `sra-52(6P)=OK, sra-36-shortdeck(4P)=OK, tamper-reject=5/5, handover=OK, spectator-redact=OK, prefix=taione-txh-` |
| 6a. Static & Kit Verification | `node --test tools/verify.mjs` | **PASS** — `16/16` (18 languages, 0 duplicate IDs, terminology guards, R042 whitelist, `offline.html`, `sw.js`, `preview.mjs`, `QrEncode`, GoatCounter, JS syntax) |
| 6b. Real Headless Edge CDP E2E | `node tools/test-e2e-edge.mjs` | **PASS** — `desktop(1280x800)=0px, mobile(390x844)=0px, 3-tabs-keep-bet=OK, curtain=OK, qr-svg=184x184, undo/fwd/io=OK, p2p-dual-tab=OK, offline-file=OK, errors=0` |

## Known Limitations / Manual Physical-Device Follow-ups
- Physical iPhone Safari / Android Chrome Home Screen installation, Dynamic Island/notch clarity, and cross-NAT public WebRTC connectivity remain to be verified manually on real devices.
- Online P2P requires the connected web version (`p2p-net.js` intentionally excluded from `offline.html`).
