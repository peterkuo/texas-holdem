// Gate 5: Mental Poker (SRA 257-bit Q_p) + P2P Spectator Redaction & Handover Adversarial Test
// Verifies Mode A (2 private hole cards) + Mode B (progressive Flop 3 / Turn 1 / River 1 flips)
// for BOTH 52-card standard Hold'em and 36-card Short Deck 6+.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const MP = createRequire(import.meta.url)('../mental-poker.js');
const P2P = createRequire(import.meta.url)('../p2p-net.js');
const Core = createRequire(import.meta.url)('../holdem-core.js');

// 1. Standard 52-card 6-player Hold'em: Mode A dealHands (2 hole cards) + Mode B progressive Flop/Turn/River
{
  const seats = ['p0', 'p1', 'p2', 'p3', 'p4', 'p5'];
  const proto = MP.runFullProtocol(seats, { deckSize: 52, handSize: 2 });
  const hands = proto.dealHands();
  const seen = new Set();
  for (const pid of seats) {
    assert.equal(hands[pid].length, 2);
    for (const c of hands[pid]) { assert.ok(!seen.has(c)); seen.add(c); }
  }
  // Progressive Flop (3), Turn (1), River (1)
  const flop = [proto.flipNextPublicCard(), proto.flipNextPublicCard(), proto.flipNextPublicCard()];
  const turn = proto.flipNextPublicCard();
  const river = proto.flipNextPublicCard();
  for (const f of [...flop, turn, river]) {
    assert.ok(f && f.card >= 0 && f.card < 52);
    assert.ok(!seen.has(f.card), 'Public board card collided with private hole card');
    seen.add(f.card);
  }
  assert.equal(seen.size, 17, '6*2 holes + 5 board = 17 distinct cards');

  const proof = proto.buildProofBundle();
  const verify = MP.verifyProofBundle(proof);
  assert.equal(verify.ok, true, 'Post-round SRA proof must verify cleanly');
  assert.equal(verify.checks.deckCompleteAndUnique, true);
}

// 2. Short Deck 6+ (36 cards, 4 players): Mode A + Mode B mapped to SHORT_DECK_CARDS
{
  const seats = ['p0', 'p1', 'p2', 'p3'];
  const proto = MP.runFullProtocol(seats, { deckSize: 36, handSize: 2 });
  const hands = proto.dealHands();
  const mapCard = idx => Core.SHORT_DECK_CARDS[idx];
  const seen = new Set();
  for (const pid of seats) {
    for (const idx of hands[pid]) {
      const card = mapCard(idx);
      assert.ok(Core.rankOf(card) >= 6 || Core.rankOf(card) === 14, 'Short deck must exclude 2-5');
      assert.ok(!seen.has(card)); seen.add(card);
    }
  }
  for (let b = 0; b < 5; b++) {
    const f = proto.flipNextPublicCard();
    const card = mapCard(f.card);
    assert.ok(!seen.has(card)); seen.add(card);
  }
  assert.equal(MP.verifyProofBundle(proto.buildProofBundle()).ok, true);
}

// 3. Adversarial Tamper Detection (5 attacks must ALL be rejected!)
{
  const proto = MP.runFullProtocol(['host', 'guest'], { deckSize: 52, handSize: 2 });
  const goodProof = proto.buildProofBundle();

  // Attack 1: Tampered prime
  const badPrime = structuredClone(goodProof);
  badPrime.primeHex = '1'.repeat(64);
  assert.equal(MP.verifyProofBundle(badPrime).ok, false);

  // Attack 2: Corrupted shuffle card
  const badShuffle = structuredClone(goodProof);
  badShuffle.shuffleTranscript[1][0] = badShuffle.shuffleTranscript[1][1];
  assert.equal(MP.verifyProofBundle(badShuffle).ok, false);

  // Attack 3: Swapped relock card key
  const badKey = structuredClone(goodProof);
  badKey.participants[0].cardKeys[0].d = badKey.participants[0].cardKeys[1].d;
  assert.equal(MP.verifyProofBundle(badKey).ok, false);

  // Attack 4: Tampered relock deck entry
  const badRelock = structuredClone(goodProof);
  badRelock.relockTranscript[2][3] = badRelock.relockTranscript[2][4];
  assert.equal(MP.verifyProofBundle(badRelock).ok, false);

  // Attack 5: Invalid initial encoding
  const badInit = structuredClone(goodProof);
  badInit.initialDeck[0] = '2';
  assert.equal(MP.verifyProofBundle(badInit).ok, false);
}

// 4. Voluntary leave key handover bundle allows remaining board flips without stuck table
{
  const seats = ['p0', 'p1', 'p2'];
  const proto = MP.runFullProtocol(seats, { deckSize: 52, handSize: 2 });
  const unrevealedBoardSlots = proto.plan.publicStock.slice(0, 5);
  const bundle = MP.exportRemainingKeys(proto.participants[1], unrevealedBoardSlots);
  // Create substitute AI participant holding handed-over keys
  const aiSub = { playerId: 'ai1', deckSize: 52, cardKeys: [] };
  MP.importSeatKeys(aiSub, bundle);
  const lookup = MP.buildCardLookup(52);
  for (const slot of unrevealedBoardSlots) {
    const dList = [
      proto.participants[0].cardKeys[slot].d,
      aiSub.cardKeys[slot].d,
      proto.participants[2].cardKeys[slot].d
    ];
    const card = MP.unsealSlotCard(proto.relockedDeck, slot, dList, lookup);
    assert.ok(card >= 0 && card < 52);
  }
}

// 5. Spectator message filter strictly strips hidden hole cards & private SRA keys
{
  assert.equal(P2P.PEER_PREFIX, 'taione-txh-');
  assert.equal(P2P.MAX_SPECTATORS, 8);
  assert.equal(P2P.RECONNECT_WINDOW_MS, 90000);
  assert.equal(P2P.filterSpectatorMessage({ type: 'mp_card_key', scope: 'private', d: 'abc' }), null);
  assert.notEqual(P2P.filterSpectatorMessage({ type: 'mp_card_key', scope: 'public', d: 'abc' }), null);
  assert.equal(P2P.filterSpectatorMessage({ type: 'txh_private_hole', hole: [0, 1] }), null);
  assert.equal(P2P.filterSpectatorMessage({ type: 'mp_key_handover', keys: {} }), null);

  const filteredState = P2P.filterSpectatorMessage({
    type: 'txh_state',
    state: {
      revealedSeats: [1],
      deck: [10, 11, 12],
      players: [
        { seat: 0, hole: [0, 13], revealed: false },
        { seat: 1, hole: [2, 15], revealed: true }
      ]
    }
  });
  assert.equal(filteredState.state.deck, undefined);
  assert.deepEqual(filteredState.state.players[0].hole, []);
  assert.equal(filteredState.state.players[0].holeCount, 2);
  assert.deepEqual(filteredState.state.players[1].hole, [2, 15]);
}

console.log('PASS crypto-p2p: sra-52(6P)=OK, sra-36-shortdeck(4P)=OK, tamper-reject=5/5, handover=OK, spectator-redact=OK, prefix=taione-txh-');
