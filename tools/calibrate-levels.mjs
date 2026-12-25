// Gate 3: Duplicate Seat-Rotation AI Calibration (Lv.1–Lv.6)
// Eliminates card luck noise by duplicating identical shuffled decks across swapped seats.
import { createRequire } from 'node:module';

const Core = createRequire(import.meta.url)('../holdem-core.js');
const AI = createRequire(import.meta.url)('../holdem-ai.js');

const dealsArgIdx = process.argv.indexOf('--deals');
const DEALS = dealsArgIdx !== -1 ? Math.max(20, Number(process.argv[dealsArgIdx + 1]) || 80) : 100;

function p95(arr) {
  if (!arr.length) return 0;
  const s = arr.slice().sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(s.length * 0.95))];
}

const rules = Core.normalizeRules({ variant: 'nl', playerCount: 2, sb: 10, bb: 20, buyInBB: 100 });
const baseDeck = Core.deckForRules(rules);

let illegalCount = 0;
const thinkTimes = { 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] };

function playDuplicateMatch(levelHi, levelLo, numDeals) {
  let hiNet = 0;
  let hiWins = 0;
  for (let d = 0; d < numDeals; d++) {
    const deck = Core.shuffleDeck(baseDeck, Core.makeRng(10000 + levelHi * 500 + levelLo * 97 + d));
    // Play twice with same deck, swapping seats (eliminates card & position luck!)
    for (let swap = 0; swap < 2; swap++) {
      const hiSeat = swap;
      const seats = [
        { seat: 0, name: 'S0', isAI: true, aiLevel: swap === 0 ? levelHi : levelLo, stack: 2000, buyIn: 2000 },
        { seat: 1, name: 'S1', isAI: true, aiLevel: swap === 0 ? levelLo : levelHi, stack: 2000, buyIn: 2000 }
      ];
      let st = Core.startHand({ rules, dealer: 0, seats, deck });
      let guard = 0;
      while (!st.ended && guard++ < 80) {
        const s = st.turn;
        const lvl = st.players[s].aiLevel;
        const vs = Core.visibleState(st, s);
        const t0 = performance.now();
        const move = AI.chooseAction(vs, s, lvl, { seed: d * 131 + swap * 17 + guard });
        const dt = performance.now() - t0;
        thinkTimes[lvl].push(dt);
        try {
          st = Core.applyAction(st, s, move.action, move.amount);
        } catch {
          illegalCount++;
          const leg = Core.legalActions(st, s);
          st = Core.applyAction(st, s, leg.canCheck ? 'check' : 'fold');
        }
      }
      const delta = st.players[hiSeat].stack - st.players[hiSeat].startStack;
      hiNet += delta;
      if (delta > 0) hiWins++;
    }
  }
  const hands = numDeals * 2;
  const bbPer100 = (hiNet / rules.bb) / hands * 100;
  return { bbPer100, winRate: (hiWins / hands) * 100, hands };
}

console.log(`Calibrating Texas Hold'em AI Lv.1–Lv.6 (${DEALS} duplicate pairs = ${DEALS * 2} hands/pair)...`);
const results = [];
let monotonicFails = 0;
for (let lo = 1; lo <= 5; lo++) {
  const hi = lo + 1;
  const res = playDuplicateMatch(hi, lo, DEALS);
  results.push({ pair: `L${hi} vs L${lo}`, bbPer100: res.bbPer100, winRate: res.winRate });
  console.log(`  L${hi} vs L${lo}: ${res.bbPer100 >= 0 ? '+' : ''}${res.bbPer100.toFixed(1)} BB/100 (win=${res.winRate.toFixed(1)}%)`);
  if (res.bbPer100 < 0) monotonicFails++;
}

// Sanity anchor: L6 vs L1 crushing check
const anchor = playDuplicateMatch(6, 1, Math.min(60, DEALS));
console.log(`  L6 vs L1 anchor: ${anchor.bbPer100 >= 0 ? '+' : ''}${anchor.bbPer100.toFixed(1)} BB/100`);

const p95Summary = [1, 2, 3, 4, 5, 6].map(l => `L${l}=${p95(thinkTimes[l]).toFixed(1)}ms`).join(', ');
const timingFail = [1, 2, 3, 4, 5].some(l => p95(thinkTimes[l]) > 400) || p95(thinkTimes[6]) > 1000;

if (illegalCount > 0 || anchor.bbPer100 <= 30 || monotonicFails > 0 || timingFail) {
  console.error(`FAIL calibrate-levels: illegal=${illegalCount}, monotonicFails=${monotonicFails}, anchor=${anchor.bbPer100.toFixed(1)}, p95=[${p95Summary}]`);
  process.exit(1);
}
console.log(`PASS calibrate-levels: illegal=0, monotonic=OK(5/5), L6vL1=+${anchor.bbPer100.toFixed(1)}BB/100, p95=[${p95Summary}]`);
