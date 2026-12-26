/**
 * 1,000-game headless state-machine & invariant stress test for texas-holdem.
 * Uses shared-invariants.mjs (Invariants + runStressTest).
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { Invariants, runStressTest } from '../../webapp-kit/tools/shared-invariants.mjs';

const require = createRequire(import.meta.url);
const Core = require('../holdem-core.js');
const AI = require('../holdem-ai.js');
const P2P = require('../p2p-net.js');

const VARIANTS = ['nl', 'pl', 'fl', 'sd'];
const ALLOWED_STREETS = new Set(Core.STREETS);
const SECRET_KEYS = ['holeCards', 'hand', 'seed', 'deck', 'wall', 'stock', 'uraInd', 'rinshan', 'swapSelected', 'processedReqIds'];

// Extra targeted assertions for bugs caught during 7-point audit:
// 1) NaN / Infinity raise rejected without corrupting stacks
// 2) settleTimeoutSeat preserves exact chip conservation & produces terminal winners
// 3) filterSpectatorMessage strips fullBoard, deck, seed, processedReqIds, and hidden holes
// 4) Duplicate reqId on final winning action is idempotent (no throw)
{
  const rules = Core.normalizeRules({ variant: 'nl', playerCount: 3, sb: 10, bb: 20 });
  const st = Core.startHand({ rules, dealer: 0, rng: Core.makeRng(777) });
  const startSum = st.players.reduce((s, p) => s + p.startStack, 0);
  const turn = st.turn;
  assert.throws(() => Core.applyAction(st, turn, 'raise', NaN), /Invalid raise size/);
  assert.throws(() => Core.applyAction(st, turn, 'raise', Infinity), /Invalid raise size/);
  assert.equal(st.players.reduce((s, p) => s + p.stack + p.totalContrib, 0), startSum);

  // Timeout settlement chip conservation
  const settled = Core.settleTimeoutSeat(st, turn);
  assert.equal(settled.ended, true);
  assert.equal(settled.turn, -1);
  assert.ok(Array.isArray(settled.winners) && settled.winners.length >= 1);
  assert.equal(settled.players.reduce((s, p) => s + p.stack, 0), startSum);

  // Spectator filter strips side channels including fullBoard & processedReqIds
  const rawWithSecrets = Object.assign({}, st, { seed: 12345, processedReqIds: ['r1'], undoStack: [{}], redoStack: [{}] });
  const filtered = P2P.filterSpectatorMessage({ type: 'txh_state', state: rawWithSecrets });
  assert.equal(filtered.state.deck, undefined, 'filterSpectatorMessage leaked deck');
  assert.equal(filtered.state.fullBoard, undefined, 'filterSpectatorMessage leaked fullBoard');
  assert.equal(filtered.state.seed, undefined, 'filterSpectatorMessage leaked seed');
  assert.equal(filtered.state.processedReqIds, undefined, 'filterSpectatorMessage leaked processedReqIds');
  assert.equal(filtered.state.undoStack, undefined, 'filterSpectatorMessage leaked undoStack');
  assert.equal(filtered.state.redoStack, undefined, 'filterSpectatorMessage leaked redoStack');
  for (const p of filtered.state.players) {
    assert.deepEqual(p.hole, [], 'filterSpectatorMessage leaked unrevealed hole card');
  }

  // Final-action reqId idempotency (heads-up fold ends hand immediately)
  const hu = Core.startHand({
    rules: Core.normalizeRules({ variant: 'nl', playerCount: 2, sb: 10, bb: 20 }),
    dealer: 0,
    rng: Core.makeRng(888)
  });
  const end1 = Core.applyAction(hu, hu.turn, 'fold', 0, { reqId: 'final_fold' });
  assert.equal(end1.ended, true);
  const end2 = Core.applyAction(end1, hu.turn, 'fold', 0, { reqId: 'final_fold' });
  assert.equal(JSON.stringify(end2), JSON.stringify(end1), 'Duplicate final reqId must be idempotent');
}

const adapter = {
  createGame(seed) {
    const variant = VARIANTS[seed % VARIANTS.length];
    const playerCount = 2 + (Math.floor(seed / 4) % 5); // 2..6
    const anteEnabled = (seed % 3 === 0) || variant === 'sd';
    const tourney = seed % 5 === 0;
    const buyInBB = [50, 100, 200][seed % 3];
    const rules = Core.normalizeRules({
      variant,
      playerCount,
      sb: 10,
      bb: 20,
      buyInBB,
      anteEnabled,
      anteAmt: anteEnabled ? 5 : 0,
      tourney,
      tourneyHandsPerLevel: 4,
      shortDeckFlushBeatsFull: (seed % 2) === 0,
      shortDeckTripsBeatsStraight: (Math.floor(seed / 2) % 2) === 0
    });
    const seats = Core.createSessionSeats(rules).map((s, idx) => {
      // Inject occasional short-stack all-in scenarios for multi-layer side pots & incomplete raises
      const shortStack = (seed % 7 === 0 && idx === 1) ? 45 : (seed % 11 === 0 && idx === 2 ? 120 : s.stack);
      return Object.assign({}, s, { stack: shortStack, buyIn: shortStack });
    });
    return Core.startHand({
      rules,
      handNumber: 1 + (seed % 15),
      dealer: seed % playerCount,
      seats,
      rng: Core.makeRng(seed)
    });
  },

  isGameOver(state) {
    return Boolean(state.ended);
  },

  getCurrentActor(state) {
    return state.turn;
  },

  getTotalResources(state) {
    if (state.ended) {
      return state.players.reduce((sum, p) => sum + p.stack, 0);
    }
    return state.players.reduce((sum, p) => sum + p.stack + p.totalContrib, 0);
  },

  generateRandomAction(state, actorId, seed) {
    const leg = Core.legalActions(state, actorId);
    const r = Math.abs(seed) % 100;
    // Mix AI decisions (30%) and aggressive edge-case fuzzing (70%)
    if (r < 30) {
      const vs = Core.visibleState(state, actorId);
      const lvl = (r % 4) + 1;
      const move = AI.chooseAction(vs, actorId, lvl, { seed });
      return { seat: actorId, action: move.action, amount: move.amount };
    }
    const choices = [];
    if (leg.canFold) choices.push('fold');
    if (leg.canCheck) choices.push('check');
    if (leg.canCall) choices.push('call');
    if (leg.canBet) choices.push('bet');
    if (leg.canRaise) choices.push('raise');
    if (leg.canAllIn) choices.push('allin');
    const picked = choices[r % choices.length];
    if (picked === 'bet' || picked === 'raise') {
      const span = Math.max(0, leg.maxTo - leg.minTo);
      const amt = r % 3 === 0 ? leg.minTo : (r % 3 === 1 ? leg.maxTo : leg.minTo + (Math.abs(seed * 31) % (span + 1)));
      return { seat: actorId, action: picked, amount: amt };
    }
    if (picked === 'allin') {
      return { seat: actorId, action: 'allin', amount: leg.allInTo };
    }
    return { seat: actorId, action: picked, amount: picked === 'call' ? leg.callAmt : 0 };
  },

  applyAction(state, action) {
    const meta = {};
    if (action.reqId !== undefined) meta.reqId = action.reqId;
    if (typeof action.seq === 'number') meta.seq = action.seq;
    if (typeof action.controllerEpoch === 'number') meta.controllerEpoch = action.controllerEpoch;
    return Core.applyAction(state, action.seat, action.action, action.amount, meta);
  },

  simulateReconnectTakeover(state, actorId) {
    const next = Core.bumpControllerEpoch(state);
    // Toggle seat AI flag to simulate AI takeover / human reclaim
    if (actorId >= 0 && actorId < next.players.length) {
      next.players[actorId].isAI = !next.players[actorId].isAI;
    }
    assert.ok(next.controllerEpoch > (state.controllerEpoch || 0), 'controllerEpoch must advance on takeover');
    // Stale action from prior epoch must be ignored cleanly
    const staleAttempt = Core.applyAction(next, actorId, 'fold', 0, {
      controllerEpoch: Math.max(0, next.controllerEpoch - 1)
    });
    assert.equal(staleAttempt, next, 'Stale controllerEpoch action must be dropped');
    return next;
  },

  serialize(state) {
    return JSON.stringify(state);
  },

  deserialize(raw) {
    return JSON.parse(raw);
  },

  sanitizeStateForPlayer(state, playerId) {
    const vs = Core.visibleState(state, playerId);
    // Explicit checks for Hold'em secret fields & unrevealed hole cards (including mucked/folded at showdown)
    assert.equal(vs.fullBoard, undefined, 'visibleState leaked fullBoard');
    assert.equal(vs.deck, undefined, 'visibleState leaked deck');
    assert.equal(vs.processedReqIds, undefined, 'visibleState leaked processedReqIds');
    const revealedSet = new Set(state.revealedSeats || []);
    for (const p of vs.players) {
      if (p.seat !== playerId && !p.revealed && !revealedSet.has(p.seat)) {
        assert.deepEqual(p.hole, [], `visibleState leaked unrevealed hole for seat ${p.seat} to viewer ${playerId}`);
      }
      if (!state.ended && p.seat !== playerId) {
        assert.deepEqual(p.hole, [], `visibleState leaked active opponent hole for seat ${p.seat} to viewer ${playerId}`);
      }
    }
    const specMsg = P2P.filterSpectatorMessage({ type: 'txh_state', state });
    assert.equal(specMsg.state.fullBoard, undefined, 'filterSpectatorMessage leaked fullBoard');
    assert.equal(specMsg.state.deck, undefined, 'filterSpectatorMessage leaked deck');
    assert.equal(specMsg.state.processedReqIds, undefined, 'filterSpectatorMessage leaked processedReqIds');
    for (const p of specMsg.state.players) {
      if (!p.revealed && !revealedSet.has(p.seat)) {
        assert.deepEqual(p.hole, [], 'filterSpectatorMessage leaked hidden opponent hole');
      }
    }
    return vs;
  },

  deriveUIState(state, actorId) {
    return Core.visibleState(state, actorId);
  },

  checkCustomInvariants(state) {
    assert.ok(ALLOWED_STREETS.has(state.street), `Invalid street: ${state.street}`);
    assert.equal(Number.isInteger(state.seq), true, 'seq must be integer');

    // Card uniqueness & conservation (52 standard / 36 Short Deck)
    const expectedDeckSize = state.rules.variant === 'sd' ? 36 : 52;
    const seen = new Set();
    for (const p of state.players) {
      assert.equal(Number.isInteger(p.stack) && p.stack >= 0, true, `Invalid stack on seat ${p.seat}: ${p.stack}`);
      assert.equal(Number.isInteger(p.totalContrib) && p.totalContrib >= 0, true, `Invalid totalContrib on seat ${p.seat}`);
      assert.equal(Object.is(p.stack, -0), false, 'stack must not be -0');
      for (const c of p.hole) {
        assert.ok(!seen.has(c), `Duplicate hole card ${c}`);
        seen.add(c);
      }
    }
    for (const c of state.fullBoard) {
      assert.ok(!seen.has(c), `Duplicate/colliding fullBoard card ${c}`);
      seen.add(c);
    }
    for (const c of state.deck) {
      assert.ok(!seen.has(c), `Duplicate/colliding deck card ${c}`);
      seen.add(c);
    }
    assert.equal(seen.size, expectedDeckSize, `Card conservation failed: ${seen.size} !== ${expectedDeckSize}`);

    // Pot sum matches player totalContrib
    const potSum = state.pots.reduce((s, pot) => s + pot.amount, 0);
    const contribSum = state.players.reduce((s, p) => s + p.totalContrib, 0);
    assert.equal(potSum, contribSum, `Pot mismatch: pots=${potSum} vs contrib=${contribSum}`);

    if (state.ended) {
      assert.equal(state.turn, -1, 'Ended hand must have turn=-1');
      assert.ok(Array.isArray(state.winners) && state.winners.length >= 1, 'Ended hand must have winners');
      assert.throws(() => Core.applyAction(state, 0, 'check'), /already ended/i, 'Terminal lock violated');
    } else {
      assert.ok(state.turn >= 0 && state.turn < state.players.length, `Invalid active turn ${state.turn}`);
      assert.equal(state.players[state.turn].folded, false, 'Turn landed on folded player');
      assert.equal(state.players[state.turn].allIn, false, 'Turn landed on all-in player');
    }
  },

  cleanup() {
    if (typeof globalThis.gc === 'function') globalThis.gc();
  }
};

runStressTest(adapter, {
  games: 1000,
  maxActionsPerGame: 200,
  baseSeed: 42,
  allowNegativeChips: false,
  maxHeapGrowthMB: 50,
  secretKeys: SECRET_KEYS,
  label: 'texas-holdem'
});
