/*
 * Texas Hold'em Core Engine — pure deterministic JS, zero external dependencies.
 * Card IDs strictly match poker-cards.js: suit = (id / 13) | 0 (0=C,1=D,2=H,3=S), face = id % 13 (0=A..12=K).
 * Supports: No-Limit, Pot-Limit, Fixed-Limit, Short Deck 6+ (36 cards), 2–6 dynamic seats,
 * Heads-Up SB/BTN rules, Ante, Tournament blind escalation, exact multi-layer Side Pots,
 * Uncalled Bet refunds, Odd-Chip clockwise award, WSOP Incomplete Raise (raiseId),
 * All-in Runout, Muck/Showdown order, strict visibleState isolation, Undo/Forward,
 * HOLDEM-RECORD v1 export/paste-import, and 10 classic Hold'em puzzles.
 * MIT License (c) 2026 TaiOne.
 */
(function (root) {
  'use strict';

  const SHORT_DECK_CARDS = [];
  for (let s = 0; s < 4; s++) {
    SHORT_DECK_CARDS.push(s * 13 + 0); // A
    for (let f = 5; f <= 12; f++) SHORT_DECK_CARDS.push(s * 13 + f); // 6..K
  }

  const SUIT_CODES = ['C', 'D', 'H', 'S'];
  const SUIT_SYMS = ['♣', '♦', '♥', '♠'];
  const FACE_LABELS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
  const STREETS = ['preflop', 'flop', 'turn', 'river', 'showdown'];

  const BLIND_SCHEDULE = [
    [10, 20], [15, 30], [25, 50], [50, 100], [75, 150],
    [100, 200], [150, 300], [200, 400], [300, 600], [500, 1000]
  ];

  const HAND_CAT_KEYS = [
    'handHighCard', 'handPair', 'handTwoPair', 'handTrips', 'handStraight',
    'handFlush', 'handFullHouse', 'handQuads', 'handStraightFlush', 'handRoyalFlush'
  ];

  const cleanZero = n => (n === 0 ? 0 : n);
  const suitOf = id => (id / 13) | 0;
  const faceOf = id => id % 13;
  const rankOfFace = f => (f === 0 ? 14 : f + 1); // A=14, 2=2, ..., K=13
  const rankOf = id => {
    const f = id % 13;
    return f === 0 ? 14 : f + 1;
  };
  const rankLabel = r => (r === 14 ? 'A' : r === 13 ? 'K' : r === 12 ? 'Q' : r === 11 ? 'J' : String(r));
  const cardCode = id => (id >= 0 && id < 52 ? SUIT_CODES[(id / 13) | 0] + FACE_LABELS[id % 13] : '??');
  const cardLabel = id => (id >= 0 && id < 52 ? SUIT_SYMS[(id / 13) | 0] + FACE_LABELS[id % 13] : '??');

  function parseCard(str) {
    if (typeof str !== 'string') return -1;
    const s = str.trim().toUpperCase().replace('♣', 'C').replace('♦', 'D').replace('♥', 'H').replace('♠', 'S');
    if (s.length < 2) return -1;
    let sc = SUIT_CODES.indexOf(s[0]);
    if (sc !== -1) {
      const f = FACE_LABELS.indexOf(s.slice(1));
      if (f !== -1) return sc * 13 + f;
    }
    sc = SUIT_CODES.indexOf(s[s.length - 1]);
    if (sc !== -1) {
      const f = FACE_LABELS.indexOf(s.slice(0, -1));
      if (f !== -1) return sc * 13 + f;
    }
    return -1;
  }

  function deckForRules(rules) {
    if (rules && rules.variant === 'sd') return SHORT_DECK_CARDS.slice();
    const d = new Array(52);
    for (let i = 0; i < 52; i++) d[i] = i;
    return d;
  }

  const RULE_PRESETS = {
    nl_standard: {
      preset: 'nl_standard',
      variant: 'nl', // nl | fl | pl | sd
      playerCount: 6,
      sb: 10,
      bb: 20,
      buyInBB: 100,
      anteEnabled: false,
      anteAmt: 0,
      tourney: false,
      tourneyHandsPerLevel: 6,
      shortDeckFlushBeatsFull: true,
      shortDeckTripsBeatsStraight: false,
      limitCap: 4,
      muckLosing: true
    },
    limit_classic: {
      preset: 'limit_classic',
      variant: 'fl',
      playerCount: 6,
      sb: 10,
      bb: 20,
      buyInBB: 100,
      anteEnabled: false,
      anteAmt: 0,
      tourney: false,
      tourneyHandsPerLevel: 6,
      shortDeckFlushBeatsFull: true,
      shortDeckTripsBeatsStraight: false,
      limitCap: 4,
      muckLosing: true
    },
    pot_limit: {
      preset: 'pot_limit',
      variant: 'pl',
      playerCount: 6,
      sb: 10,
      bb: 20,
      buyInBB: 100,
      anteEnabled: false,
      anteAmt: 0,
      tourney: false,
      tourneyHandsPerLevel: 6,
      shortDeckFlushBeatsFull: true,
      shortDeckTripsBeatsStraight: false,
      limitCap: 4,
      muckLosing: true
    },
    short_deck: {
      preset: 'short_deck',
      variant: 'sd',
      playerCount: 6,
      sb: 10,
      bb: 20,
      buyInBB: 100,
      anteEnabled: true,
      anteAmt: 10,
      tourney: false,
      tourneyHandsPerLevel: 6,
      shortDeckFlushBeatsFull: true,
      shortDeckTripsBeatsStraight: false,
      limitCap: 4,
      muckLosing: true
    }
  };

  function normalizeRules(input) {
    const r = Object.assign({}, RULE_PRESETS.nl_standard, input || {});
    if (!['nl', 'fl', 'pl', 'sd'].includes(r.variant)) r.variant = 'nl';
    r.playerCount = Math.max(2, Math.min(6, Math.round(Number(r.playerCount) || 6)));
    r.sb = Math.max(1, Math.round(Number(r.sb) || 10));
    r.bb = Math.max(r.sb * 2, Math.round(Number(r.bb) || 20));
    r.buyInBB = [50, 100, 200].includes(Number(r.buyInBB)) ? Number(r.buyInBB) : 100;
    r.anteEnabled = Boolean(r.anteEnabled);
    r.anteAmt = r.anteEnabled ? Math.max(1, Math.round(Number(r.anteAmt) || Math.max(1, Math.floor(r.bb / 2)))) : 0;
    r.tourney = Boolean(r.tourney);
    r.tourneyHandsPerLevel = Math.max(2, Math.min(20, Math.round(Number(r.tourneyHandsPerLevel) || 6)));
    r.shortDeckFlushBeatsFull = r.shortDeckFlushBeatsFull !== false;
    r.shortDeckTripsBeatsStraight = Boolean(r.shortDeckTripsBeatsStraight);
    r.limitCap = Math.max(2, Math.min(6, Math.round(Number(r.limitCap) || 4)));
    r.muckLosing = r.muckLosing !== false;
    return r;
  }

  function encodeRulesParam(rules) {
    const r = normalizeRules(rules);
    return [
      r.variant, r.playerCount, r.sb, r.bb, r.buyInBB,
      r.anteEnabled ? r.anteAmt : 0,
      r.tourney ? r.tourneyHandsPerLevel : 0,
      r.shortDeckFlushBeatsFull ? 1 : 0,
      r.shortDeckTripsBeatsStraight ? 1 : 0
    ].join('.');
  }

  function decodeRulesParam(str) {
    if (!str || typeof str !== 'string') return normalizeRules();
    const parts = str.split('.');
    if (parts.length < 5) return normalizeRules();
    const variant = ['nl', 'fl', 'pl', 'sd'].includes(parts[0]) ? parts[0] : 'nl';
    const anteVal = Number(parts[5]) || 0;
    const tourneyVal = Number(parts[6]) || 0;
    return normalizeRules({
      preset: variant === 'fl' ? 'limit_classic' : variant === 'pl' ? 'pot_limit' : variant === 'sd' ? 'short_deck' : 'nl_standard',
      variant,
      playerCount: Number(parts[1]) || 6,
      sb: Number(parts[2]) || 10,
      bb: Number(parts[3]) || 20,
      buyInBB: Number(parts[4]) || 100,
      anteEnabled: anteVal > 0,
      anteAmt: anteVal,
      tourney: tourneyVal > 0,
      tourneyHandsPerLevel: tourneyVal > 0 ? tourneyVal : 6,
      shortDeckFlushBeatsFull: parts[7] !== '0',
      shortDeckTripsBeatsStraight: parts[8] === '1'
    });
  }

  // ---- Deterministic PRNG (Mulberry32) ----
  function makeRng(seed) {
    let a = (seed >>> 0) || 1;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shuffleDeck(deck, rngFn) {
    const out = deck.slice();
    const r = rngFn || (() => {
      if (typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.getRandomValues) {
        const b = new Uint32Array(1);
        globalThis.crypto.getRandomValues(b);
        return b[0] / 4294967296;
      }
      return Math.random();
    });
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      const tmp = out[i]; out[i] = out[j]; out[j] = tmp;
    }
    return out;
  }

  // ---- Fast & Exact 5..7 Card Evaluator (O(1) bitmask) ----
  function findStraightHigh(mask, isShortDeck) {
    for (let h = 14; h >= (isShortDeck ? 10 : 6); h--) {
      const need = 0x1f << (h - 4);
      if ((mask & need) === need) return h;
    }
    if (isShortDeck) {
      // A-6-7-8-9 wheel in Short Deck (bit 14 | 9 | 8 | 7 | 6 = 0x43c0)
      if ((mask & 0x43c0) === 0x43c0) return 9;
    } else {
      // A-2-3-4-5 wheel (bit 14 | 5 | 4 | 3 | 2 = 0x403c)
      if ((mask & 0x403c) === 0x403c) return 5;
    }
    return 0;
  }

  function categoryRankForRules(baseCat, isShortDeck, rules) {
    // baseCat: 0=High, 1=Pair, 2=2P, 3=Trips, 4=Straight, 5=Flush, 6=FullHouse, 7=Quads, 8=SF/RF
    if (!isShortDeck || !rules) return baseCat;
    const flushBeatsFull = rules.shortDeckFlushBeatsFull !== false;
    const tripsBeatsStraight = Boolean(rules.shortDeckTripsBeatsStraight);
    let c = baseCat;
    if (flushBeatsFull) {
      if (c === 5) c = 6;
      else if (c === 6) c = 5;
    }
    if (tripsBeatsStraight) {
      if (c === 3) c = 4;
      else if (c === 4) c = 3;
    }
    return c;
  }

  // Fast score-only evaluation for Monte Carlo (zero array allocations except fixed local TypedArrays or scalars)
  const _counts = new Int32Array(15);
  const _suitCounts = new Int32Array(4);
  const _suitMasks = new Int32Array(4);

  function evalScore(cards, len, isShortDeck, rules) {
    const n = len == null ? cards.length : len;
    _counts.fill(0);
    _suitCounts[0] = 0; _suitCounts[1] = 0; _suitCounts[2] = 0; _suitCounts[3] = 0;
    _suitMasks[0] = 0; _suitMasks[1] = 0; _suitMasks[2] = 0; _suitMasks[3] = 0;
    let rankMask = 0;
    for (let i = 0; i < n; i++) {
      const c = cards[i];
      const s = (c / 13) | 0;
      const f = c % 13;
      const r = f === 0 ? 14 : f + 1;
      _counts[r]++;
      _suitCounts[s]++;
      const bit = 1 << r;
      rankMask |= bit;
      _suitMasks[s] |= bit;
    }

    let flushSuit = -1;
    for (let s = 0; s < 4; s++) {
      if (_suitCounts[s] >= 5) { flushSuit = s; break; }
    }

    // 1. Straight Flush / Royal Flush
    if (flushSuit !== -1) {
      const sfHigh = findStraightHigh(_suitMasks[flushSuit], isShortDeck);
      if (sfHigh) {
        const cmpCat = 8;
        return (cmpCat << 20) | (sfHigh << 16);
      }
    }

    // Scan rank frequencies from Ace (14) down to 2
    let quad = 0;
    let trip1 = 0, trip2 = 0;
    let pair1 = 0, pair2 = 0;
    for (let r = 14; r >= 2; r--) {
      const cnt = _counts[r];
      if (cnt === 4) { quad = r; }
      else if (cnt === 3) {
        if (!trip1) trip1 = r;
        else if (!trip2) trip2 = r;
      } else if (cnt === 2) {
        if (!pair1) pair1 = r;
        else if (!pair2) pair2 = r;
      }
    }

    // 2. Four of a Kind
    if (quad) {
      let kicker = 0;
      for (let r = 14; r >= 2; r--) { if (r !== quad && _counts[r] > 0) { kicker = r; break; } }
      return (7 << 20) | (quad << 16) | (kicker << 12);
    }

    // 3. Full House (baseCat 6) vs Flush (baseCat 5) — compare by rule ordering!
    const hasFull = Boolean(trip1 && (trip2 || pair1));
    const fullScore = hasFull ? (categoryRankForRules(6, isShortDeck, rules) << 20) | (trip1 << 16) | ((trip2 || pair1) << 12) : -1;

    let flushScore = -1;
    if (flushSuit !== -1) {
      const fm = _suitMasks[flushSuit];
      let packed = 0, picked = 0;
      for (let r = 14; r >= 2 && picked < 5; r--) {
        if (fm & (1 << r)) {
          packed = (packed << 4) | r;
          picked++;
        }
      }
      flushScore = (categoryRankForRules(5, isShortDeck, rules) << 20) | packed;
    }

    if (hasFull || flushSuit !== -1) {
      return flushScore > fullScore ? flushScore : fullScore;
    }

    // 4. Straight (baseCat 4) vs Trips (baseCat 3)
    const strHigh = findStraightHigh(rankMask, isShortDeck);
    const strScore = strHigh ? (categoryRankForRules(4, isShortDeck, rules) << 20) | (strHigh << 16) : -1;
    const tripScore = trip1 ? (() => {
      let k1 = 0, k2 = 0;
      for (let r = 14; r >= 2; r--) {
        if (r === trip1 || _counts[r] === 0) continue;
        if (!k1) k1 = r;
        else { k2 = r; break; }
      }
      return (categoryRankForRules(3, isShortDeck, rules) << 20) | (trip1 << 16) | (k1 << 12) | (k2 << 8);
    })() : -1;
    if (strHigh || trip1) {
      return tripScore > strScore ? tripScore : strScore;
    }

    // 5. Two Pair
    if (pair1 && pair2) {
      let k = 0;
      for (let r = 14; r >= 2; r--) {
        if (r !== pair1 && r !== pair2 && _counts[r] > 0) { k = r; break; }
      }
      return (2 << 20) | (pair1 << 16) | (pair2 << 12) | (k << 8);
    }

    // 6. One Pair
    if (pair1) {
      let packed = pair1;
      let picked = 0;
      for (let r = 14; r >= 2 && picked < 3; r--) {
        if (r !== pair1 && _counts[r] > 0) {
          packed = (packed << 4) | r;
          picked++;
        }
      }
      return (1 << 20) | (packed << 4);
    }

    // 7. High Card
    let packed = 0, picked = 0;
    for (let r = 14; r >= 2 && picked < 5; r--) {
      if (_counts[r] > 0) {
        packed = (packed << 4) | r;
        picked++;
      }
    }
    return packed;
  }

  function evaluateHand(cards, rules) {
    const isShortDeck = Boolean(rules && rules.variant === 'sd');
    const score = evalScore(cards, cards.length, isShortDeck, rules);
    const cmpCat = score >>> 20;
    let baseCat = cmpCat;
    if (isShortDeck) {
      const fbf = !rules || rules.shortDeckFlushBeatsFull !== false;
      const tbs = Boolean(rules && rules.shortDeckTripsBeatsStraight);
      if (fbf) {
        if (baseCat === 5) baseCat = 6;
        else if (baseCat === 6) baseCat = 5;
      }
      if (tbs) {
        if (baseCat === 3) baseCat = 4;
        else if (baseCat === 4) baseCat = 3;
      }
    }
    const r0 = (score >>> 16) & 0xf;
    const r1 = (score >>> 12) & 0xf;
    const r2 = (score >>> 8) & 0xf;
    const r3 = (score >>> 4) & 0xf;
    const r4 = score & 0xf;
    const isRoyal = baseCat === 8 && r0 === 14;
    const cat = isRoyal ? 9 : baseCat;

    // Pick exact 5 cards forming this best hand
    const byRankDesc = cards.slice().sort((a, b) => rankOf(b) - rankOf(a) || b - a);
    let bestCards = [];
    const takeRank = (r, cnt, exclude) => {
      const res = [];
      for (const c of byRankDesc) {
        if (res.length >= cnt) break;
        if (rankOf(c) === r && !exclude.has(c)) {
          res.push(c);
          exclude.add(c);
        }
      }
      return res;
    };
    const used = new Set();

    if (baseCat === 8 || baseCat === 5) {
      const suitCounts = [0, 0, 0, 0];
      for (const c of cards) suitCounts[suitOf(c)]++;
      const fs = suitCounts.findIndex(x => x >= 5);
      const suited = byRankDesc.filter(c => suitOf(c) === fs);
      if (baseCat === 8) {
        const ranksNeed = (r0 === 5 && !isShortDeck) ? [5, 4, 3, 2, 14]
          : (r0 === 9 && isShortDeck) ? [9, 8, 7, 6, 14]
          : [r0, r0 - 1, r0 - 2, r0 - 3, r0 - 4];
        for (const rn of ranksNeed) {
          const found = suited.find(c => rankOf(c) === rn && !used.has(c));
          if (found !== undefined) { bestCards.push(found); used.add(found); }
        }
      } else {
        bestCards = suited.slice(0, 5);
      }
    } else if (baseCat === 7) {
      bestCards = takeRank(r0, 4, used).concat(takeRank(r1, 1, used));
    } else if (baseCat === 6) {
      bestCards = takeRank(r0, 3, used).concat(takeRank(r1, 2, used));
    } else if (baseCat === 4) {
      const ranksNeed = (r0 === 5 && !isShortDeck) ? [5, 4, 3, 2, 14]
        : (r0 === 9 && isShortDeck) ? [9, 8, 7, 6, 14]
        : [r0, r0 - 1, r0 - 2, r0 - 3, r0 - 4];
      for (const rn of ranksNeed) bestCards.push(...takeRank(rn, 1, used));
    } else if (baseCat === 3) {
      bestCards = takeRank(r0, 3, used).concat(takeRank(r1, 1, used), takeRank(r2, 1, used));
    } else if (baseCat === 2) {
      bestCards = takeRank(r0, 2, used).concat(takeRank(r1, 2, used), takeRank(r2, 1, used));
    } else if (baseCat === 1) {
      bestCards = takeRank(r0, 2, used).concat(takeRank(r1, 1, used), takeRank(r2, 1, used), takeRank(r3, 1, used));
    } else {
      bestCards = byRankDesc.slice(0, 5);
    }

    return {
      score,
      cat,
      baseCat,
      catKey: HAND_CAT_KEYS[cat],
      isRoyal,
      ranks: [r0, r1, r2, r3, r4],
      bestCards
    };
  }

  function seatPositions(playerCount, dealer) {
    const labels = new Array(playerCount).fill('');
    if (playerCount === 2) {
      labels[dealer] = 'BTN/SB';
      labels[(dealer + 1) % 2] = 'BB';
    } else if (playerCount === 3) {
      labels[dealer] = 'BTN';
      labels[(dealer + 1) % 3] = 'SB';
      labels[(dealer + 2) % 3] = 'BB';
    } else if (playerCount === 4) {
      labels[dealer] = 'BTN';
      labels[(dealer + 1) % 4] = 'SB';
      labels[(dealer + 2) % 4] = 'BB';
      labels[(dealer + 3) % 4] = 'UTG';
    } else if (playerCount === 5) {
      labels[dealer] = 'BTN';
      labels[(dealer + 1) % 5] = 'SB';
      labels[(dealer + 2) % 5] = 'BB';
      labels[(dealer + 3) % 5] = 'UTG';
      labels[(dealer + 4) % 5] = 'CO';
    } else {
      labels[dealer] = 'BTN';
      labels[(dealer + 1) % 6] = 'SB';
      labels[(dealer + 2) % 6] = 'BB';
      labels[(dealer + 3) % 6] = 'UTG';
      labels[(dealer + 4) % 6] = 'HJ';
      labels[(dealer + 5) % 6] = 'CO';
    }
    return labels;
  }

  function currentBlinds(rules, handNumber) {
    if (!rules.tourney) return { sb: rules.sb, bb: rules.bb, levelIdx: 0 };
    const idx = Math.min(BLIND_SCHEDULE.length - 1, Math.floor((Math.max(1, handNumber) - 1) / rules.tourneyHandsPerLevel));
    const scale = rules.bb / 20;
    return {
      sb: Math.max(1, Math.round(BLIND_SCHEDULE[idx][0] * scale)),
      bb: Math.max(2, Math.round(BLIND_SCHEDULE[idx][1] * scale)),
      levelIdx: idx
    };
  }

  function buildPots(players) {
    const levels = [...new Set(players.filter(p => p.totalContrib > 0).map(p => p.totalContrib))].sort((a, b) => a - b);
    const rawPots = [];
    let prev = 0;
    for (const lvl of levels) {
      const delta = lvl - prev;
      let contributors = 0;
      const eligible = [];
      for (let i = 0; i < players.length; i++) {
        if (players[i].totalContrib >= lvl) {
          contributors++;
          if (!players[i].folded) eligible.push(i);
        }
      }
      const amount = delta * contributors;
      if (amount > 0) rawPots.push({ amount, eligible, cap: lvl });
      prev = lvl;
    }
    // Merge adjacent layers with identical eligible sets
    const pots = [];
    for (const rp of rawPots) {
      const key = rp.eligible.join(',');
      const last = pots[pots.length - 1];
      if (last && last.eligibleKey === key) {
        last.amount += rp.amount;
        last.cap = rp.cap;
      } else {
        pots.push({ amount: rp.amount, eligible: rp.eligible.slice(), eligibleKey: key, cap: rp.cap });
      }
    }
    return pots.map((p, i) => ({
      name: i === 0 ? 'main' : 'side' + i,
      amount: p.amount,
      eligible: p.eligible
    }));
  }

  function refundUncalledBet(players) {
    const alive = players.map((p, i) => ({ i, p })).filter(x => !x.p.folded && x.p.totalContrib > 0);
    if (!alive.length) return null;
    alive.sort((a, b) => b.p.totalContrib - a.p.totalContrib);
    const top = alive[0];
    let secondContrib = 0;
    for (let i = 0; i < players.length; i++) {
      if (i === top.i) continue;
      if (players[i].totalContrib > secondContrib) secondContrib = players[i].totalContrib;
    }
    if (top.p.totalContrib > secondContrib) {
      const refund = top.p.totalContrib - secondContrib;
      top.p.stack += refund;
      top.p.totalContrib -= refund;
      top.p.streetBet = Math.max(0, top.p.streetBet - refund);
      return { seat: top.i, amount: refund };
    }
    return null;
  }

  function totalPotAmount(players) {
    let sum = 0;
    for (let i = 0; i < players.length; i++) sum += players[i].totalContrib;
    return sum;
  }

  function cloneState(s) {
    return {
      rules: Object.assign({}, s.rules),
      handNumber: s.handNumber,
      dealer: s.dealer,
      sbSeat: s.sbSeat,
      bbSeat: s.bbSeat,
      sbAmt: s.sbAmt,
      bbAmt: s.bbAmt,
      anteAmt: s.anteAmt,
      blindLevelIdx: s.blindLevelIdx,
      street: s.street,
      turn: s.turn,
      currentBet: s.currentBet,
      lastFullRaiseSize: s.lastFullRaiseSize,
      raiseId: s.raiseId,
      raisesThisStreet: s.raisesThisStreet,
      lastAggressor: s.lastAggressor,
      board: s.board.slice(),
      fullBoard: s.fullBoard.slice(),
      deck: s.deck.slice(),
      players: s.players.map(p => ({
        seat: p.seat,
        name: p.name,
        isAI: p.isAI,
        aiLevel: p.aiLevel,
        stack: p.stack,
        buyIn: p.buyIn,
        startStack: p.startStack,
        hole: p.hole.slice(),
        folded: p.folded,
        allIn: p.allIn,
        streetBet: p.streetBet,
        totalContrib: p.totalContrib,
        actedRaiseId: p.actedRaiseId,
        actedAtBet: p.actedAtBet,
        lastAction: p.lastAction,
        lastActionAmt: p.lastActionAmt,
        revealed: p.revealed,
        mucked: p.mucked,
        handsWon: p.handsWon,
        handsPlayed: p.handsPlayed,
        vpipCount: p.vpipCount,
        pfrCount: p.pfrCount,
        vpipThisHand: p.vpipThisHand,
        pfrThisHand: p.pfrThisHand,
        rebuys: p.rebuys
      })),
      history: s.history.map(h => Object.assign({}, h)),
      pots: s.pots.map(p => ({ name: p.name, amount: p.amount, eligible: p.eligible.slice() })),
      winners: s.winners ? s.winners.map(w => Object.assign({}, w, { pots: w.pots ? w.pots.slice() : [], bestCards: w.bestCards ? w.bestCards.slice() : [] })) : null,
      revealedSeats: s.revealedSeats.slice(),
      ended: s.ended,
      uncalledRefund: s.uncalledRefund ? Object.assign({}, s.uncalledRefund) : null,
      puzzleId: s.puzzleId || null,
      cryptoProofOk: s.cryptoProofOk,
      seq: s.seq || 0,
      controllerEpoch: s.controllerEpoch || 0,
      processedReqIds: Array.isArray(s.processedReqIds) ? s.processedReqIds.slice() : []
    };
  }

  function nextActiveSeat(players, fromSeat) {
    const n = players.length;
    for (let step = 1; step <= n; step++) {
      const idx = (fromSeat + step) % n;
      if (!players[idx].folded && !players[idx].allIn && players[idx].stack > 0) return idx;
    }
    return -1;
  }

  function createSessionSeats(rules, prevPlayers) {
    const r = normalizeRules(rules);
    const startChips = r.buyInBB * r.bb;
    const seats = [];
    for (let i = 0; i < r.playerCount; i++) {
      const prev = prevPlayers && prevPlayers[i];
      seats.push({
        seat: i,
        name: prev ? prev.name : (i === 0 ? 'You' : 'AI ' + i),
        isAI: prev ? Boolean(prev.isAI) : i !== 0,
        aiLevel: prev ? (prev.aiLevel || 4) : [4, 2, 3, 4, 5, 6][i] || 4,
        stack: prev ? prev.stack : startChips,
        buyIn: prev ? prev.buyIn : startChips,
        handsWon: prev ? (prev.handsWon || 0) : 0,
        handsPlayed: prev ? (prev.handsPlayed || 0) : 0,
        vpipCount: prev ? (prev.vpipCount || 0) : 0,
        pfrCount: prev ? (prev.pfrCount || 0) : 0,
        rebuys: prev ? (prev.rebuys || 0) : 0
      });
    }
    return seats;
  }

  function startHand(opts) {
    const o = opts || {};
    const rules = normalizeRules(o.rules);
    const handNumber = Math.max(1, Number(o.handNumber) || 1);
    const n = rules.playerCount;
    const dealer = ((o.dealer == null ? 0 : o.dealer) % n + n) % n;
    const blinds = currentBlinds(rules, handNumber);
    const startChips = rules.buyInBB * rules.bb;

    const baseSeats = createSessionSeats(rules, o.seats);
    // Auto-rebuy busted players (or respect explicit skipAutoRebuyForHuman)
    const players = baseSeats.map((bs, i) => {
      let stack = bs.stack;
      let buyIn = bs.buyIn;
      let rebuys = bs.rebuys;
      const autoRebuy = stack <= 0 && (!o.skipAutoRebuySeat0 || i !== 0 || bs.isAI);
      if (autoRebuy) {
        stack = startChips;
        buyIn += startChips;
        rebuys += 1;
      }
      return {
        seat: i,
        name: bs.name,
        isAI: bs.isAI,
        aiLevel: bs.aiLevel,
        stack,
        buyIn,
        startStack: stack,
        hole: [],
        folded: stack <= 0,
        allIn: false,
        streetBet: 0,
        totalContrib: 0,
        actedRaiseId: -1,
        actedAtBet: -1,
        lastAction: stack <= 0 ? 'out' : '',
        lastActionAmt: 0,
        revealed: false,
        mucked: false,
        handsWon: bs.handsWon,
        handsPlayed: bs.handsPlayed + (stack > 0 ? 1 : 0),
        vpipCount: bs.vpipCount,
        pfrCount: bs.pfrCount,
        vpipThisHand: false,
        pfrThisHand: false,
        rebuys
      };
    });

    // Deck handling (supports explicit deck, explicit hands/board for crypto/puzzles, or CSPRNG shuffle)
    let deck = o.deck ? o.deck.slice() : shuffleDeck(deckForRules(rules), o.rng);
    let fullBoard = [];
    const used = new Set();

    if (o.presetHands && Array.isArray(o.presetHands)) {
      for (let i = 0; i < n; i++) {
        if (Array.isArray(o.presetHands[i]) && o.presetHands[i].length === 2) {
          players[i].hole = o.presetHands[i].slice();
          used.add(players[i].hole[0]);
          used.add(players[i].hole[1]);
        }
      }
      if (Array.isArray(o.presetBoard)) {
        fullBoard = o.presetBoard.slice();
        for (const c of fullBoard) used.add(c);
      }
      deck = deck.filter(c => !used.has(c));
      while (fullBoard.length < 5 && deck.length > 0) fullBoard.push(deck.shift());
      for (let i = 0; i < n; i++) {
        if (players[i].hole.length < 2 && !players[i].folded) {
          players[i].hole = [deck.shift(), deck.shift()];
        }
      }
    } else {
      // Standard casino dealing: 2 cards per active seat, then 5 community cards in order
      let cursor = 0;
      for (let round = 0; round < 2; round++) {
        for (let step = 1; step <= n; step++) {
          const seat = (dealer + step) % n;
          if (!players[seat].folded) players[seat].hole.push(deck[cursor++]);
        }
      }
      fullBoard = deck.slice(cursor, cursor + 5);
      deck = deck.slice(cursor + 5);
    }

    const activeIdx = players.filter(p => !p.folded).map(p => p.seat);
    const sbSeat = n === 2 ? dealer : (dealer + 1) % n;
    const bbSeat = n === 2 ? (dealer + 1) % 2 : (dealer + 2) % n;

    const history = [];
    // Post Antes
    const anteAmt = rules.anteEnabled ? rules.anteAmt : 0;
    if (anteAmt > 0) {
      for (const s of activeIdx) {
        const p = players[s];
        const pay = Math.min(p.stack, anteAmt);
        p.stack -= pay;
        p.totalContrib += pay;
        if (p.stack === 0) p.allIn = true;
        history.push({ street: 'preflop', seat: s, action: 'ante', amount: pay });
      }
    }

    // Post SB & BB
    const postBlind = (seat, amt, label) => {
      const p = players[seat];
      if (!p || p.folded) return;
      const pay = Math.min(p.stack, amt);
      p.stack -= pay;
      p.streetBet += pay;
      p.totalContrib += pay;
      p.lastAction = label;
      p.lastActionAmt = pay;
      if (p.stack === 0) p.allIn = true;
      history.push({ street: 'preflop', seat, action: label, amount: pay });
    };
    postBlind(sbSeat, blinds.sb, 'sb');
    postBlind(bbSeat, blinds.bb, 'bb');

    const currentBet = Math.max(...players.map(p => p.streetBet), 0);
    const firstTurn = (() => {
      // nextActiveSeat advances +1 from start, so start at BB for 2P to act on SB/BTN first!
      const start = n === 2 ? (dealer + 1) % 2 : (dealer + 2) % n;
      return nextActiveSeat(players, start);
    })();

    const state = {
      rules,
      handNumber,
      dealer,
      sbSeat,
      bbSeat,
      sbAmt: blinds.sb,
      bbAmt: blinds.bb,
      anteAmt,
      blindLevelIdx: blinds.levelIdx,
      street: 'preflop',
      turn: firstTurn,
      currentBet,
      lastFullRaiseSize: blinds.bb,
      raiseId: 0,
      raisesThisStreet: 0,
      lastAggressor: -1,
      board: [],
      fullBoard,
      deck,
      players,
      history,
      pots: buildPots(players),
      winners: null,
      revealedSeats: [],
      ended: false,
      uncalledRefund: null,
      puzzleId: o.puzzleId || null,
      cryptoProofOk: null,
      seq: 0,
      controllerEpoch: 0,
      processedReqIds: []
    };

    // Edge case: everyone posted all-in on blinds/antes
    if (shouldAutoRunout(state)) {
      finishStreetOrRunout(state);
    }
    return state;
  }

  function legalActions(state, seat) {
    if (!state || state.ended) return { canFold: false, canCheck: false, canCall: false, callAmt: 0, canBet: false, canRaise: false, minTo: 0, maxTo: 0, canAllIn: false, allInTo: 0, potAfterCall: 0 };
    const idx = seat == null ? state.turn : seat;
    if (idx !== state.turn || idx < 0 || idx >= state.players.length) {
      return { canFold: false, canCheck: false, canCall: false, callAmt: 0, canBet: false, canRaise: false, minTo: 0, maxTo: 0, canAllIn: false, allInTo: 0, potAfterCall: 0 };
    }
    const p = state.players[idx];
    if (p.folded || p.allIn || p.stack <= 0) {
      return { canFold: false, canCheck: false, canCall: false, callAmt: 0, canBet: false, canRaise: false, minTo: 0, maxTo: 0, canAllIn: false, allInTo: 0, potAfterCall: 0 };
    }
    const toCall = Math.max(0, state.currentBet - p.streetBet);
    const callAmt = Math.min(toCall, p.stack);
    const canCheck = toCall === 0;
    const canCall = toCall > 0;
    const canFold = toCall > 0; // disallow silly fold-when-check-is-free? Actually in Hold'em allow call/check; disallow folding free card by default
    const allInTo = p.streetBet + p.stack;
    const pot = totalPotAmount(state.players);
    const potAfterCall = pot + callAmt;

    // WSOP incomplete-raise reopening guard:
    // A player who ALREADY acted during the current raiseId cannot re-raise an incomplete all-in raise.
    const raiseReopened = p.actedRaiseId !== state.raiseId;
    const hasChipsBeyondCall = allInTo > state.currentBet;
    let canBetOrRaise = hasChipsBeyondCall && raiseReopened;
    const isLimit = state.rules.variant === 'fl';
    if (isLimit && state.raisesThisStreet >= state.rules.limitCap) canBetOrRaise = false;

    const unit = isLimit
      ? ((state.street === 'preflop' || state.street === 'flop') ? state.bbAmt : state.bbAmt * 2)
      : state.lastFullRaiseSize;

    const isBet = state.currentBet === 0;
    let minTo = isBet ? Math.min(allInTo, isLimit ? unit : state.bbAmt) : (state.currentBet + unit);
    if (minTo > allInTo) minTo = allInTo;

    let maxTo = allInTo;
    if (state.rules.variant === 'pl') {
      maxTo = Math.min(allInTo, state.currentBet + potAfterCall);
    } else if (isLimit) {
      maxTo = Math.min(allInTo, state.currentBet + unit);
      minTo = maxTo;
    }

    if (maxTo <= state.currentBet) canBetOrRaise = false;

    return {
      canFold,
      canCheck,
      canCall,
      callAmt,
      canBet: canBetOrRaise && isBet,
      canRaise: canBetOrRaise && !isBet,
      minTo: canBetOrRaise ? minTo : 0,
      maxTo: canBetOrRaise ? maxTo : 0,
      canAllIn: !isLimit && hasChipsBeyondCall && canBetOrRaise && allInTo <= maxTo,
      allInTo,
      isLimit,
      raiseUnit: unit,
      pot,
      potAfterCall
    };
  }

  function shouldAutoRunout(state) {
    const alive = state.players.filter(p => !p.folded);
    if (alive.length <= 1) return true;
    const withChips = alive.filter(p => !p.allIn && p.stack > 0);
    if (withChips.length === 0) return true;
    if (withChips.length === 1) {
      const only = withChips[0];
      // Done only if the lone player with chips has already matched currentBet and acted on it (or won't face a call)
      if (only.streetBet === state.currentBet && only.actedAtBet === state.currentBet && only.actedRaiseId >= 0) return true;
      if (only.streetBet >= state.currentBet && state.turn === -1) return true;
    }
    return false;
  }

  function isStreetComplete(state) {
    const alive = state.players.filter(p => !p.folded);
    if (alive.length <= 1) return true;
    const canAct = alive.filter(p => !p.allIn && p.stack > 0);
    if (canAct.length === 0) return true;
    for (const p of canAct) {
      if (p.actedRaiseId < 0) return false;
      if (p.streetBet !== state.currentBet) return false;
    }
    return true;
  }

  function awardPotWinners(state) {
    const refund = refundUncalledBet(state.players);
    if (refund) {
      state.uncalledRefund = refund;
      state.history.push({ street: state.street, seat: refund.seat, action: 'uncalled', amount: refund.amount });
    }
    const pots = buildPots(state.players);
    state.pots = pots;
    const alive = state.players.filter(p => !p.folded);
    const n = state.players.length;

    const winnerMap = new Map();
    const addWin = (seat, amt, potName, evalObj) => {
      if (amt <= 0) return;
      const cur = winnerMap.get(seat) || {
        seat,
        won: 0,
        pots: [],
        catKey: evalObj ? evalObj.catKey : null,
        cat: evalObj ? evalObj.cat : -1,
        bestCards: evalObj ? evalObj.bestCards.slice() : []
      };
      cur.won += amt;
      if (!cur.pots.includes(potName)) cur.pots.push(potName);
      winnerMap.set(seat, cur);
    };

    if (alive.length === 1) {
      const only = alive[0];
      let totalWon = 0;
      for (const pot of pots) totalWon += pot.amount;
      only.stack += totalWon;
      only.handsWon += 1;
      addWin(only.seat, totalWon, 'main', null);
      state.winners = [...winnerMap.values()];
      state.ended = true;
      state.turn = -1;
      state.revealedSeats = [];
      state.street = 'showdown';
      return;
    }

    // Showdown: reveal board up to 5 cards
    while (state.board.length < 5 && state.fullBoard.length > state.board.length) {
      state.board.push(state.fullBoard[state.board.length]);
    }
    state.street = 'showdown';

    // Evaluate all alive hands
    const evals = new Map();
    for (const p of alive) {
      evals.set(p.seat, evaluateHand(p.hole.concat(state.board), state.rules));
    }

    // WSOP Showdown order: start from lastAggressor (if still alive), else clockwise from dealer+1
    const showOrder = [];
    const startIdx = (state.lastAggressor >= 0 && !state.players[state.lastAggressor].folded)
      ? state.lastAggressor
      : (state.dealer + 1) % n;
    for (let k = 0; k < n; k++) {
      const s = (startIdx + k) % n;
      if (!state.players[s].folded) showOrder.push(s);
    }

    // Determine who must show vs who may muck
    let bestSeenScore = -1;
    const revealedSeats = [];
    const anyAllIn = alive.some(p => p.allIn);
    for (const s of showOrder) {
      const p = state.players[s];
      const ev = evals.get(s);
      const mustShow = anyAllIn || !state.rules.muckLosing || s === showOrder[0] || ev.score >= bestSeenScore;
      if (mustShow) {
        p.revealed = true;
        p.mucked = false;
        revealedSeats.push(s);
        if (ev.score > bestSeenScore) bestSeenScore = ev.score;
      } else {
        p.revealed = false;
        p.mucked = true;
      }
    }
    state.revealedSeats = revealedSeats;

    // Distribute every pot layer independently (with odd chip clockwise from dealer+1)
    for (const pot of pots) {
      if (!pot.eligible.length) continue;
      let maxScore = -1;
      for (const s of pot.eligible) {
        const sc = evals.get(s).score;
        if (sc > maxScore) maxScore = sc;
      }
      const winSeats = pot.eligible.filter(s => evals.get(s).score === maxScore);
      // Order winSeats clockwise starting from dealer + 1 for odd-chip assignment
      winSeats.sort((a, b) => ((a - state.dealer - 1 + n) % n) - ((b - state.dealer - 1 + n) % n));
      const baseShare = Math.floor(pot.amount / winSeats.length);
      let rem = pot.amount - baseShare * winSeats.length;
      for (const s of winSeats) {
        const extra = rem > 0 ? 1 : 0;
        if (rem > 0) rem--;
        const take = baseShare + extra;
        state.players[s].stack += take;
        state.players[s].revealed = true;
        state.players[s].mucked = false;
        if (!revealedSeats.includes(s)) revealedSeats.push(s);
        addWin(s, take, pot.name, evals.get(s));
      }
    }

    for (const w of winnerMap.values()) {
      state.players[w.seat].handsWon += 1;
    }
    state.winners = [...winnerMap.values()].sort((a, b) => b.won - a.won);
    state.ended = true;
    state.turn = -1;
  }

  function advanceStreet(state) {
    // Refund any uncalled excess before moving on when someone is all-in
    const alive = state.players.filter(p => !p.folded);
    if (alive.length <= 1) {
      awardPotWinners(state);
      return;
    }
    for (const p of state.players) {
      p.streetBet = 0;
      if (!p.folded && !p.allIn) {
        p.actedRaiseId = -1;
        p.actedAtBet = -1;
        p.lastAction = '';
        p.lastActionAmt = 0;
      }
    }
    state.currentBet = 0;
    state.raiseId = 0;
    state.raisesThisStreet = 0;
    state.lastFullRaiseSize = state.rules.variant === 'fl'
      ? ((state.street === 'preflop') ? state.bbAmt : state.bbAmt * 2)
      : state.bbAmt;

    if (state.street === 'preflop') {
      state.street = 'flop';
      state.board = state.fullBoard.slice(0, 3);
    } else if (state.street === 'flop') {
      state.street = 'turn';
      state.board = state.fullBoard.slice(0, 4);
    } else if (state.street === 'turn') {
      state.street = 'river';
      state.board = state.fullBoard.slice(0, 5);
    } else {
      awardPotWinners(state);
      return;
    }

    state.lastFullRaiseSize = state.rules.variant === 'fl'
      ? ((state.street === 'flop') ? state.bbAmt : state.bbAmt * 2)
      : state.bbAmt;
    state.pots = buildPots(state.players);
    state.turn = nextActiveSeat(state.players, state.dealer);
  }

  function finishStreetOrRunout(state) {
    while (!state.ended && isStreetComplete(state)) {
      const alive = state.players.filter(p => !p.folded);
      if (alive.length <= 1 || state.street === 'river') {
        awardPotWinners(state);
        return;
      }
      advanceStreet(state);
      // If <=1 player can still act, auto-deal remaining streets straight to showdown
      const canAct = state.players.filter(p => !p.folded && !p.allIn && p.stack > 0);
      if (canAct.length <= 1) {
        const refund = refundUncalledBet(state.players);
        if (refund) {
          state.uncalledRefund = refund;
          state.history.push({ street: state.street, seat: refund.seat, action: 'uncalled', amount: refund.amount });
        }
        state.pots = buildPots(state.players);
        while (!state.ended && state.street !== 'river') {
          advanceStreet(state);
        }
        if (!state.ended) awardPotWinners(state);
        return;
      }
    }
  }

  function bumpControllerEpoch(state) {
    const next = cloneState(state);
    next.controllerEpoch = (state.controllerEpoch || 0) + 1;
    next.seq = (state.seq || 0) + 1;
    return next;
  }

  function settleTimeoutSeat(state, seat) {
    if (!state || state.ended) return state;
    const next = cloneState(state);
    if (seat >= 0 && seat < next.players.length && !next.players[seat].folded) {
      next.players[seat].folded = true;
      next.players[seat].lastAction = 'fold';
      next.players[seat].lastActionAmt = 0;
      next.history.push({ street: next.street, seat, action: 'timeout_fold', amount: 0 });
    }
    next.seq = (state.seq || 0) + 1;
    next.controllerEpoch = (state.controllerEpoch || 0) + 1;
    awardPotWinners(next);
    return next;
  }

  function applyAction(state, seat, action, targetAmount, meta) {
    if (meta && meta.reqId != null && Array.isArray(state.processedReqIds) && state.processedReqIds.includes(meta.reqId)) {
      return state;
    }
    if (meta && typeof meta.seq === 'number' && typeof state.seq === 'number' && meta.seq < state.seq) {
      return state;
    }
    if (meta && typeof meta.controllerEpoch === 'number' && typeof state.controllerEpoch === 'number' && meta.controllerEpoch < state.controllerEpoch) {
      return state;
    }
    if (state.ended) throw new Error('Hand already ended');
    if (seat !== state.turn) throw new Error('Not seat ' + seat + ' turn (expected ' + state.turn + ')');
    const legal = legalActions(state, seat);
    const next = cloneState(state);
    const p = next.players[seat];
    const act = String(action || '').toLowerCase();

    if (act === 'fold') {
      if (!legal.canFold) throw new Error('Cannot fold when checking is free');
      p.folded = true;
      p.lastAction = 'fold';
      p.lastActionAmt = 0;
      p.actedRaiseId = next.raiseId;
      p.actedAtBet = next.currentBet;
      next.history.push({ street: next.street, seat, action: 'fold', amount: 0 });
    } else if (act === 'check') {
      if (!legal.canCheck) throw new Error('Cannot check facing a bet');
      p.lastAction = 'check';
      p.lastActionAmt = 0;
      p.actedRaiseId = next.raiseId;
      p.actedAtBet = next.currentBet;
      next.history.push({ street: next.street, seat, action: 'check', amount: 0 });
    } else if (act === 'call') {
      if (!legal.canCall) throw new Error('Nothing to call');
      const pay = legal.callAmt;
      p.stack -= pay;
      p.streetBet += pay;
      p.totalContrib += pay;
      if (p.stack === 0) p.allIn = true;
      p.lastAction = p.allIn ? 'allin' : 'call';
      p.lastActionAmt = pay;
      p.actedRaiseId = next.raiseId;
      p.actedAtBet = next.currentBet;
      if (next.street === 'preflop' && !p.vpipThisHand) { p.vpipThisHand = true; p.vpipCount += 1; }
      next.history.push({ street: next.street, seat, action: p.allIn ? 'allin' : 'call', amount: pay });
    } else if (act === 'bet' || act === 'raise' || act === 'allin') {
      let toAmt = targetAmount == null ? legal.minTo : Math.round(Number(targetAmount));
      if (act === 'allin') toAmt = legal.allInTo;
      if (!legal.canBet && !legal.canRaise) throw new Error('Bet/Raise not allowed');
      if (act === 'allin' && legal.isLimit) throw new Error('Use bet/raise in Limit Holdem');
      if (!Number.isFinite(toAmt) || toAmt < legal.minTo || toAmt > legal.maxTo) {
        if (act === 'allin' && Number.isFinite(toAmt) && toAmt > legal.maxTo && next.rules.variant === 'pl') {
          toAmt = legal.maxTo;
        } else {
          throw new Error('Invalid raise size ' + toAmt + ' (allowed ' + legal.minTo + '..' + legal.maxTo + ')');
        }
      }
      const pay = toAmt - p.streetBet;
      if (pay <= 0 || pay > p.stack) throw new Error('Invalid chip payment');
      const prevBet = next.currentBet;
      const raiseDelta = toAmt - prevBet;
      const isFullRaise = prevBet === 0
        ? (toAmt >= (legal.isLimit ? legal.raiseUnit : next.bbAmt))
        : (raiseDelta >= next.lastFullRaiseSize);

      p.stack -= pay;
      p.streetBet = toAmt;
      p.totalContrib += pay;
      if (p.stack === 0) p.allIn = true;
      const isBetNow = prevBet === 0;
      p.lastAction = p.allIn ? 'allin' : (isBetNow ? 'bet' : 'raise');
      p.lastActionAmt = toAmt;

      if (toAmt > next.currentBet) {
        next.currentBet = toAmt;
        next.lastAggressor = seat;
        next.raisesThisStreet += 1;
        if (isFullRaise) {
          next.lastFullRaiseSize = prevBet === 0 ? toAmt : raiseDelta;
          next.raiseId += 1;
        }
      }
      p.actedRaiseId = next.raiseId;
      p.actedAtBet = next.currentBet;
      if (next.street === 'preflop') {
        if (!p.vpipThisHand) { p.vpipThisHand = true; p.vpipCount += 1; }
        if (!p.pfrThisHand) { p.pfrThisHand = true; p.pfrCount += 1; }
      }
      next.history.push({
        street: next.street,
        seat,
        action: p.allIn ? 'allin' : (isBetNow ? 'bet' : 'raise'),
        amount: toAmt,
        paid: pay,
        fullRaise: isFullRaise
      });
    } else {
      throw new Error('Unknown action: ' + action);
    }

    next.seq = (state.seq || 0) + 1;
    if (meta && meta.reqId != null) {
      if (!Array.isArray(next.processedReqIds)) next.processedReqIds = [];
      next.processedReqIds.push(meta.reqId);
      if (next.processedReqIds.length > 200) next.processedReqIds.shift();
    }

    next.pots = buildPots(next.players);

    const alive = next.players.filter(pl => !pl.folded);
    if (alive.length <= 1) {
      awardPotWinners(next);
      return next;
    }

    // Advance turn clockwise to next player who can act
    const nxt = nextActiveSeat(next.players, seat);
    if (nxt === -1 || isStreetComplete(next)) {
      finishStreetOrRunout(next);
    } else {
      next.turn = nxt;
    }
    return next;
  }

  // Strict visibleState projection — ZERO hidden hole cards, ZERO future board/deck!
  function visibleState(state, viewerSeat) {
    const isSpectator = viewerSeat == null || viewerSeat < 0 || viewerSeat >= state.players.length;
    const revealedSet = new Set(state.revealedSeats || []);
    return {
      rules: Object.assign({}, state.rules),
      handNumber: state.handNumber,
      dealer: state.dealer,
      sbSeat: state.sbSeat,
      bbSeat: state.bbSeat,
      sbAmt: state.sbAmt,
      bbAmt: state.bbAmt,
      anteAmt: state.anteAmt,
      blindLevelIdx: state.blindLevelIdx,
      street: state.street,
      turn: state.turn,
      currentBet: state.currentBet,
      lastFullRaiseSize: state.lastFullRaiseSize,
      raiseId: state.raiseId,
      raisesThisStreet: state.raisesThisStreet,
      lastAggressor: state.lastAggressor,
      board: state.board.slice(),
      pot: totalPotAmount(state.players),
      pots: state.pots.map(p => ({ name: p.name, amount: p.amount, eligible: p.eligible.slice() })),
      ended: state.ended,
      winners: state.winners ? state.winners.map(w => Object.assign({}, w)) : null,
      revealedSeats: state.revealedSeats.slice(),
      uncalledRefund: state.uncalledRefund ? Object.assign({}, state.uncalledRefund) : null,
      seq: state.seq || 0,
      controllerEpoch: state.controllerEpoch || 0,
      viewerSeat: isSpectator ? -1 : viewerSeat,
      players: state.players.map((p, idx) => {
        const canSee = (!isSpectator && idx === viewerSeat) || revealedSet.has(idx) || p.revealed;
        return {
          seat: p.seat,
          name: p.name,
          isAI: p.isAI,
          aiLevel: p.aiLevel,
          stack: p.stack,
          buyIn: p.buyIn,
          netChips: cleanZero(p.stack - p.buyIn),
          hole: canSee ? p.hole.slice() : [],
          holeCount: p.hole.length,
          folded: p.folded,
          allIn: p.allIn,
          streetBet: p.streetBet,
          totalContrib: p.totalContrib,
          actedRaiseId: p.actedRaiseId,
          actedAtBet: p.actedAtBet,
          lastAction: p.lastAction,
          lastActionAmt: p.lastActionAmt,
          revealed: p.revealed,
          mucked: p.mucked,
          handsWon: p.handsWon,
          handsPlayed: p.handsPlayed,
          vpipCount: p.vpipCount,
          pfrCount: p.pfrCount,
          rebuys: p.rebuys
        };
      }),
      history: state.history.map(h => Object.assign({}, h)),
      legal: isSpectator ? null : legalActions(state, viewerSeat)
    };
  }

  // ---- HOLDEM-RECORD v1 Serialization & Paste-Restore ----
  function serializeRecord(state, opts) {
    const o = opts || {};
    const viewerSeat = o.viewerSeat == null ? 0 : o.viewerSeat;
    const hidePrivate = Boolean(o.hidePrivate);
    const lines = [
      'HOLDEM-RECORD v1',
      'RULES:' + encodeRulesParam(state.rules),
      'HAND:' + state.handNumber,
      'DEALER:' + state.dealer,
      'STACKS:' + state.players.map(p => p.startStack).join(','),
      'NAMES:' + state.players.map(p => p.name.replace(/[|,]/g, ' ')).join('|'),
      'BOARD:' + state.board.map(cardCode).join(' ')
    ];
    const holeTokens = state.players.map((p, idx) => {
      const show = !hidePrivate || idx === viewerSeat || p.revealed;
      return show && p.hole.length === 2 ? p.hole.map(cardCode).join('') : '????';
    });
    lines.push('HOLES:' + holeTokens.join(' '));
    lines.push('ACTIONS:');
    for (const h of state.history) {
      if (['ante', 'sb', 'bb', 'uncalled'].includes(h.action)) continue;
      lines.push(h.street + ' ' + h.seat + ' ' + h.action + ' ' + (h.amount || 0));
    }
    return lines.join('\n');
  }

  function parseRecord(text) {
    if (typeof text !== 'string') throw new Error('Invalid record text');
    const lines = text.replace(/\r/g, '').split('\n').map(l => l.trim()).filter(Boolean);
    if (!lines.length || !lines[0].startsWith('HOLDEM-RECORD v1')) {
      throw new Error('Header must start with HOLDEM-RECORD v1');
    }
    let rules = normalizeRules();
    let handNumber = 1;
    let dealer = 0;
    let stacks = [];
    let names = [];
    let board = [];
    let holes = [];
    const actions = [];
    let inActions = false;

    for (let i = 1; i < lines.length; i++) {
      const line = lines[i];
      if (line === 'ACTIONS:') { inActions = true; continue; }
      if (inActions) {
        const parts = line.split(/\s+/);
        if (parts.length >= 3) {
          actions.push({ street: parts[0], seat: Number(parts[1]), action: parts[2], amount: Number(parts[3]) || 0 });
        }
        continue;
      }
      if (line.startsWith('RULES:')) rules = decodeRulesParam(line.slice(6));
      else if (line.startsWith('HAND:')) handNumber = Math.max(1, Number(line.slice(5)) || 1);
      else if (line.startsWith('DEALER:')) dealer = Number(line.slice(7)) || 0;
      else if (line.startsWith('STACKS:')) stacks = line.slice(7).split(',').map(Number);
      else if (line.startsWith('NAMES:')) names = line.slice(6).split('|');
      else if (line.startsWith('BOARD:')) board = line.slice(6).trim() ? line.slice(6).trim().split(/\s+/).map(parseCard).filter(c => c >= 0) : [];
      else if (line.startsWith('HOLES:')) {
        const toks = line.slice(6).trim().split(/\s+/);
        holes = toks.map(tok => {
          if (!tok || tok === '????' || tok === '??') return null;
          // Parse two concatenated card codes like "SASD" or "C10H10"
          const m = tok.match(/^([CDHS](?:10|[A2-9JQK]))([CDHS](?:10|[A2-9JQK]))$/i);
          if (!m) return null;
          const c1 = parseCard(m[1]), c2 = parseCard(m[2]);
          return (c1 >= 0 && c2 >= 0 && c1 !== c2) ? [c1, c2] : null;
        });
      }
    }

    const seats = createSessionSeats(rules).map((s, i) => ({
      seat: i,
      name: names[i] || s.name,
      isAI: i !== 0,
      aiLevel: 4,
      stack: stacks[i] > 0 ? stacks[i] : s.stack,
      buyIn: stacks[i] > 0 ? stacks[i] : s.buyIn,
      handsWon: 0,
      handsPlayed: 0,
      vpipCount: 0,
      pfrCount: 0,
      rebuys: 0
    }));
    const validHoles = holes.some(h => Array.isArray(h)) ? holes : null;
    let st = startHand({ rules, handNumber, dealer, seats, presetHands: validHoles, presetBoard: board });
    let applied = 0;
    for (const a of actions) {
      if (st.ended || st.turn !== a.seat) break;
      try {
        st = applyAction(st, a.seat, a.action, a.amount);
        applied++;
      } catch {
        break;
      }
    }
    return { state: st, rules, appliedActions: applied, totalActions: actions.length };
  }

  // ---- 10 Classic Texas Hold'em Decision / Endgame Puzzles ----
  const PUZZLES = [
    {
      id: 'p1-pot-odds-flush',
      difficulty: 1,
      titleKey: 'pz1Title',
      descKey: 'pz1Desc',
      tipKey: 'pz1Tip',
      rules: Object.assign({}, RULE_PRESETS.nl_standard, { playerCount: 2 }),
      heroHole: ['HA', 'H9'],
      villainHoles: [['SK', 'CK']],
      board: ['H2', 'H7', 'KC'],
      pot: 200,
      villainBet: 100,
      street: 'flop',
      heroStack: 1800,
      villainStack: 1700,
      expectedActions: ['call']
    },
    {
      id: 'p2-fold-overpriced-gutshot',
      difficulty: 2,
      titleKey: 'pz2Title',
      descKey: 'pz2Desc',
      tipKey: 'pz2Tip',
      rules: Object.assign({}, RULE_PRESETS.nl_standard, { playerCount: 2 }),
      heroHole: ['CJ', 'D9'],
      villainHoles: [['SA', 'DA']],
      board: ['HQ', 'C8', 'S2', 'D3'],
      pot: 300,
      villainBet: 300,
      street: 'turn',
      heroStack: 1600,
      villainStack: 1300,
      expectedActions: ['fold']
    },
    {
      id: 'p3-value-bet-river',
      difficulty: 2,
      titleKey: 'pz3Title',
      descKey: 'pz3Desc',
      tipKey: 'pz3Tip',
      rules: Object.assign({}, RULE_PRESETS.nl_standard, { playerCount: 2 }),
      heroHole: ['SA', 'HK'],
      villainHoles: [['DK', 'C10']],
      board: ['CK', 'D7', 'S4', 'H2', 'C9'],
      pot: 240,
      villainBet: 0,
      street: 'river',
      heroStack: 1600,
      villainStack: 1600,
      expectedActions: ['bet', 'raise', 'allin']
    },
    {
      id: 'p4-bluff-catch-missed',
      difficulty: 3,
      titleKey: 'pz4Title',
      descKey: 'pz4Desc',
      tipKey: 'pz4Tip',
      rules: Object.assign({}, RULE_PRESETS.nl_standard, { playerCount: 2 }),
      heroHole: ['DQ', 'HQ'],
      villainHoles: [['H6', 'H5']],
      board: ['C10', 'S8', 'D2', 'H9', 'C3'],
      pot: 400,
      villainBet: 200,
      street: 'river',
      heroStack: 1400,
      villainStack: 1200,
      expectedActions: ['call']
    },
    {
      id: 'p5-side-pot-allin',
      difficulty: 4,
      titleKey: 'pz5Title',
      descKey: 'pz5Desc',
      tipKey: 'pz5Tip',
      rules: Object.assign({}, RULE_PRESETS.nl_standard, { playerCount: 3 }),
      heroHole: ['SA', 'DA'],
      villainHoles: [['HK', 'SK'], ['CQ', 'DQ']],
      board: ['S9', 'D6', 'C2'],
      pot: 1200,
      villainBet: 400,
      street: 'flop',
      heroStack: 2200,
      villainStack: 1400,
      thirdAllIn: 400,
      expectedActions: ['raise', 'allin', 'call']
    },
    {
      id: 'p6-headsup-button',
      difficulty: 2,
      titleKey: 'pz6Title',
      descKey: 'pz6Desc',
      tipKey: 'pz6Tip',
      rules: Object.assign({}, RULE_PRESETS.nl_standard, { playerCount: 2 }),
      heroHole: ['SA', 'SQ'],
      villainHoles: [['C9', 'D8']],
      board: [],
      pot: 30,
      villainBet: 60,
      street: 'preflop',
      heroStack: 1990,
      villainStack: 1940,
      expectedActions: ['raise', 'call']
    },
    {
      id: 'p7-set-mining-implied',
      difficulty: 3,
      titleKey: 'pz7Title',
      descKey: 'pz7Desc',
      tipKey: 'pz7Tip',
      rules: Object.assign({}, RULE_PRESETS.nl_standard, { playerCount: 2, buyInBB: 200 }),
      heroHole: ['C6', 'D6'],
      villainHoles: [['SA', 'HA']],
      board: [],
      pot: 30,
      villainBet: 60,
      street: 'preflop',
      heroStack: 3980,
      villainStack: 3940,
      expectedActions: ['call']
    },
    {
      id: 'p8-straight-board-check',
      difficulty: 4,
      titleKey: 'pz8Title',
      descKey: 'pz8Desc',
      tipKey: 'pz8Tip',
      rules: Object.assign({}, RULE_PRESETS.nl_standard, { playerCount: 2 }),
      heroHole: ['SK', 'CK'],
      villainHoles: [['H9', 'H8']],
      board: ['HJ', 'H10', 'H7', 'D2', 'S3'],
      pot: 360,
      villainBet: 0,
      street: 'river',
      heroStack: 1500,
      villainStack: 1500,
      expectedActions: ['check']
    },
    {
      id: 'p9-short-deck-flush',
      difficulty: 5,
      titleKey: 'pz9Title',
      descKey: 'pz9Desc',
      tipKey: 'pz9Tip',
      rules: Object.assign({}, RULE_PRESETS.short_deck, { playerCount: 2 }),
      heroHole: ['HA', 'H10'],
      villainHoles: [['CK', 'DK']],
      board: ['HK', 'H8', 'C8', 'S8', 'H6'],
      pot: 500,
      villainBet: 300,
      street: 'river',
      heroStack: 1500,
      villainStack: 1200,
      expectedActions: ['raise', 'allin', 'call']
    },
    {
      id: 'p10-royal-slowplay',
      difficulty: 3,
      titleKey: 'pz10Title',
      descKey: 'pz10Desc',
      tipKey: 'pz10Tip',
      rules: Object.assign({}, RULE_PRESETS.nl_standard, { playerCount: 2 }),
      heroHole: ['SA', 'SK'],
      villainHoles: [['HQ', 'CQ']],
      board: ['SQ', 'SJ', 'S10', 'D4'],
      pot: 260,
      villainBet: 0,
      street: 'turn',
      heroStack: 1600,
      villainStack: 1600,
      expectedActions: ['check', 'bet']
    }
  ];

  function loadPuzzleState(puzzleId) {
    const pz = PUZZLES.find(p => p.id === puzzleId);
    if (!pz) return null;
    const rules = normalizeRules(pz.rules);
    const n = rules.playerCount;
    const heroHole = pz.heroHole.map(parseCard);
    const board = pz.board.map(parseCard);
    const vHoles = pz.villainHoles.map(vh => vh.map(parseCard));
    const used = new Set([...heroHole, ...board]);
    for (const vh of vHoles) for (const c of vh) used.add(c);
    const rest = deckForRules(rules).filter(c => !used.has(c));
    const fullBoard = board.slice();
    while (fullBoard.length < 5 && rest.length) fullBoard.push(rest.shift());

    const halfPot = Math.floor(pz.pot / n);
    const players = [];
    for (let i = 0; i < n; i++) {
      const isHero = i === 0;
      const hole = isHero ? heroHole : vHoles[i - 1];
      const baseContrib = halfPot;
      const streetBet = isHero
        ? (pz.street === 'preflop' ? rules.bb : 0)
        : (i === 1 ? pz.villainBet : (pz.thirdAllIn || 0));
      const stack = isHero ? pz.heroStack : (i === 1 ? pz.villainStack : 0);
      players.push({
        seat: i,
        name: isHero ? 'You' : ('AI ' + i),
        isAI: !isHero,
        aiLevel: 5,
        stack,
        buyIn: stack + baseContrib + streetBet,
        startStack: stack + baseContrib + streetBet,
        hole,
        folded: false,
        allIn: stack === 0,
        streetBet,
        totalContrib: baseContrib + streetBet,
        actedRaiseId: isHero ? -1 : 0,
        actedAtBet: isHero ? -1 : pz.villainBet,
        lastAction: isHero ? '' : (i === 1 && pz.villainBet > 0 ? 'bet' : (stack === 0 ? 'allin' : 'check')),
        lastActionAmt: isHero ? 0 : (i === 1 ? pz.villainBet : (pz.thirdAllIn || 0)),
        revealed: false,
        mucked: false,
        handsWon: 0,
        handsPlayed: 1,
        vpipCount: 0,
        pfrCount: 0,
        vpipThisHand: false,
        pfrThisHand: false,
        rebuys: 0
      });
    }

    const st = {
      rules,
      handNumber: 1,
      dealer: 0,
      sbSeat: n === 2 ? 0 : 1,
      bbSeat: n === 2 ? 1 : 2,
      sbAmt: rules.sb,
      bbAmt: rules.bb,
      anteAmt: rules.anteAmt,
      blindLevelIdx: 0,
      street: pz.street,
      turn: 0,
      currentBet: Math.max(...players.map(p => p.streetBet), 0),
      lastFullRaiseSize: Math.max(rules.bb, pz.villainBet),
      raiseId: pz.villainBet > 0 ? 1 : 0,
      raisesThisStreet: pz.villainBet > 0 ? 1 : 0,
      lastAggressor: pz.villainBet > 0 ? 1 : -1,
      board,
      fullBoard,
      deck: rest,
      players,
      history: pz.villainBet > 0 ? [{ street: pz.street, seat: 1, action: 'bet', amount: pz.villainBet }] : [],
      pots: buildPots(players),
      winners: null,
      revealedSeats: [],
      ended: false,
      uncalledRefund: null,
      puzzleId: pz.id,
      cryptoProofOk: null,
      seq: 0,
      controllerEpoch: 0,
      processedReqIds: []
    };
    return { state: st, puzzle: pz };
  }

  const api = {
    SHORT_DECK_CARDS,
    STREETS,
    BLIND_SCHEDULE,
    HAND_CAT_KEYS,
    RULE_PRESETS,
    PUZZLES,
    cleanZero,
    suitOf,
    faceOf,
    rankOfFace,
    rankOf,
    rankLabel,
    cardCode,
    cardLabel,
    parseCard,
    deckForRules,
    normalizeRules,
    encodeRulesParam,
    decodeRulesParam,
    makeRng,
    shuffleDeck,
    findStraightHigh,
    categoryRankForRules,
    evalScore,
    evaluateHand,
    seatPositions,
    currentBlinds,
    buildPots,
    refundUncalledBet,
    totalPotAmount,
    cloneState,
    createSessionSeats,
    startHand,
    legalActions,
    bumpControllerEpoch,
    settleTimeoutSeat,
    applyAction,
    visibleState,
    serializeRecord,
    parseRecord,
    loadPuzzleState
  };

  root.HoldemCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
