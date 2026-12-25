// Gate 2: Property-Based Invariants, Zero-Peek Isolation, Puzzles & Record Roundtrip
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const Core = createRequire(import.meta.url)('../holdem-core.js');
const AI = createRequire(import.meta.url)('../holdem-ai.js');

const rng = Core.makeRng(998877);
const variants = ['nl', 'pl', 'fl', 'sd'];

let handsPlayed = 0;
let totalActions = 0;

for (const variant of variants) {
  for (const n of [2, 3, 4, 5, 6]) {
    const rules = Core.normalizeRules({
      variant,
      playerCount: n,
      sb: 10,
      bb: 20,
      buyInBB: 100,
      anteEnabled: variant === 'sd',
      anteAmt: variant === 'sd' ? 10 : 0,
      tourney: n === 6 && variant === 'nl',
      tourneyHandsPerLevel: 3
    });
    let seats = Core.createSessionSeats(rules);
    for (let h = 1; h <= 15; h++) {
      let st = Core.startHand({ rules, handNumber: h, dealer: (h - 1) % n, seats, rng });
      // Initial deck/hole conservation
      const seenCards = new Set();
      for (const p of st.players) {
        if (!p.folded) {
          assert.equal(p.hole.length, 2);
          for (const c of p.hole) {
            assert.ok(!seenCards.has(c), 'Duplicate hole card dealt');
            seenCards.add(c);
          }
        }
      }
      for (const c of st.fullBoard) {
        assert.ok(!seenCards.has(c), 'Board card collides with hole card');
        seenCards.add(c);
      }
      assert.equal(seenCards.size + st.deck.length, variant === 'sd' ? 36 : 52, 'Deck card conservation violated');

      const totalBuyIn = st.players.reduce((s, p) => s + p.buyIn, 0);
      const startSum = st.players.reduce((s, p) => s + p.startStack, 0);
      const undoStack = [];

      let guard = 0;
      while (!st.ended && guard++ < 200) {
        const s = st.turn;
        assert.ok(s >= 0 && s < n, 'Invalid active turn');
        // Zero-peek check: visibleState must NEVER contain opponent hole cards or deck!
        const vs = Core.visibleState(st, s);
        assert.equal(vs.deck, undefined, 'visibleState leaked deck');
        assert.equal(vs.fullBoard, undefined, 'visibleState leaked fullBoard');
        for (const vp of vs.players) {
          if (vp.seat !== s && !vp.revealed) {
            assert.equal(vp.hole.length, 0, 'visibleState leaked hidden opponent hole cards');
          }
          assert.ok(!Object.is(vp.netChips, -0), 'netChips must never be -0');
        }

        // Verify Undo snapshot symmetry on first action
        const snap = Core.cloneState(st);
        const lvl = ((s + h) % 6) + 1;
        const move = AI.chooseAction(vs, s, lvl, { seed: h * 97 + totalActions });
        const nextSt = Core.applyAction(st, s, move.action, move.amount);
        if (undoStack.length === 0) {
          // Verify snapshot was not mutated
          assert.equal(JSON.stringify(Core.visibleState(snap, s)), JSON.stringify(vs), 'applyAction mutated prior state!');
          undoStack.push(snap);
        }
        // Conservation mid-hand: stacks + totalContrib == startSum (post-end stacks alone == startSum)
        const midSum = nextSt.ended
          ? nextSt.players.reduce((acc, p) => acc + p.stack, 0)
          : nextSt.players.reduce((acc, p) => acc + p.stack + p.totalContrib, 0);
        assert.equal(midSum, startSum, `Mid-hand chip leak (${variant} ${n}P h=${h})`);
        st = nextSt;
        totalActions++;
      }

      assert.equal(st.ended, true, `Hand did not terminate (${variant} ${n}P h=${h})`);
      assert.throws(() => Core.applyAction(st, 0, 'check'), /already ended/i, 'Terminal hand must reject with ended error');

      const endSum = st.players.reduce((acc, p) => acc + p.stack, 0);
      assert.equal(endSum, startSum, `End-hand chip conservation violated (${variant} ${n}P h=${h})`);
      const netSum = st.players.reduce((acc, p) => acc + (p.stack - p.buyIn), 0);
      assert.equal(netSum, 0, `Zero-sum netChips violated (net=${netSum}, buyIn=${totalBuyIn})`);

      // Spectator visibility check post-hand: folded players never expose hole cards
      const spec = Core.visibleState(st, -1);
      for (const sp of spec.players) {
        if (!st.revealedSeats.includes(sp.seat)) {
          assert.equal(sp.hole.length, 0, 'Spectator leaked non-revealed hole cards');
        }
      }

      seats = st.players;
      handsPlayed++;
    }
  }
}

// Record serialization & paste-restore roundtrip test
{
  const rules = Core.normalizeRules({ variant: 'nl', playerCount: 4, sb: 10, bb: 20 });
  let st = Core.startHand({ rules, dealer: 1, rng: Core.makeRng(555) });
  for (let k = 0; k < 5 && !st.ended; k++) {
    const leg = Core.legalActions(st, st.turn);
    if (leg.canCheck) st = Core.applyAction(st, st.turn, 'check');
    else st = Core.applyAction(st, st.turn, 'call');
  }
  const txt = Core.serializeRecord(st, { hidePrivate: false });
  assert.match(txt, /^HOLDEM-RECORD v1/);
  const parsed = Core.parseRecord(txt);
  assert.equal(parsed.appliedActions, parsed.totalActions, 'All recorded actions must replay cleanly');
  assert.equal(parsed.state.street, st.street);
  assert.equal(Core.totalPotAmount(parsed.state.players), Core.totalPotAmount(st.players));
}

// All 10 puzzles load, respect chip conservation, and respond cleanly to evaluation
assert.equal(Core.PUZZLES.length, 10);
for (const pz of Core.PUZZLES) {
  const loaded = Core.loadPuzzleState(pz.id);
  assert.ok(loaded && loaded.state, `Puzzle ${pz.id} failed to load`);
  const vs = Core.visibleState(loaded.state, 0);
  const ev = AI.evaluateVisible(vs, 0, 6, { seed: 12345 });
  assert.ok(ev && Number.isFinite(ev.equity) && ev.equity >= 0 && ev.equity <= 1, `Puzzle ${pz.id} eval failed`);
  assert.ok(loaded.state.players[0].hole.length === 2);
}

console.log(`PASS properties: hands=${handsPlayed}, actions=${totalActions}, zero-peek=OK, chip-zero-sum=OK, deck-conserve=OK, record-roundtrip=OK, puzzles=10/10`);
