/*
 * Texas Hold'em Human-Ceiling AI & Real-Time Evaluation Engine ("◎ Eval").
 * STRICT ZERO-PEEK: accepts ONLY visibleState (never full deck or hidden opponent holes).
 * Techniques: Position-aware preflop ranges, Short Deck 6+ hand scaling,
 * CRN (Common Random Numbers) Monte Carlo Equity + exact heads-up River enumeration,
 * Bayesian opponent range weighting, Outs counting, Pot Odds / Implied Odds / SPR / MDF,
 * C-Bet heuristics, polarized value & balanced bluffing, L1-L6 calibrated strength ladder.
 * MIT License (c) 2026 TaiOne.
 */
(function (root) {
  'use strict';

  const Core = root.HoldemCore || (typeof require === 'function' ? require('./holdem-core.js') : null);

  function hashSeed(vs, seat) {
    let h = 2166136261 >>> 0;
    const str = vs.handNumber + ':' + vs.street + ':' + seat + ':' + vs.currentBet + ':' + vs.board.join(',') + ':' + (vs.players[seat]?.hole || []).join(',') + ':' + vs.history.length;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h || 1;
  }

  // Chen Formula adapted to 0..100 normalized preflop strength (supports Short Deck 6+)
  function preflopStrength(c1, c2, isShortDeck) {
    let r1 = Core.rankOf(c1);
    let r2 = Core.rankOf(c2);
    if (r1 < r2) { const t = r1; r1 = r2; r2 = t; }
    const suited = Core.suitOf(c1) === Core.suitOf(c2);
    const pair = r1 === r2;

    const baseVal = r => (r === 14 ? 10 : r === 13 ? 8 : r === 12 ? 7 : r === 11 ? 6 : r / 2);
    let score = baseVal(r1);
    if (pair) {
      score = Math.max(5, score * 2);
      if (isShortDeck) {
        if (r1 >= 12) score += 2.2;
        else if (r1 <= 8) score -= 0.8; // smaller sets hit less dramatically vs flush/straights
      }
    } else {
      if (suited) score += isShortDeck ? 3.2 : 2.0; // Flush beats Full House in Short Deck!
      const gap = r1 - r2 - 1;
      const wheelGap = (isShortDeck && r1 === 14 && r2 <= 9) ? (9 - r2) : (!isShortDeck && r1 === 14 && r2 <= 5 ? (5 - r2) : 99);
      const effGap = Math.min(gap, wheelGap);
      if (effGap === 0) score += (r1 <= 11 ? 1.0 : 0.4);
      else if (effGap === 1) score -= 0.8;
      else if (effGap === 2) score -= 1.8;
      else if (effGap === 3) score -= 3.5;
      else score -= 4.8;
      if (r1 >= 12 && r2 >= 10) score += 1.0;
    }
    // Map Chen [-1.5 .. 20] to [5 .. 100]
    return Math.max(5, Math.min(100, Math.round((score + 1.5) * 4.65)));
  }

  // Approximate remaining outs for Flop/Turn (Flush draw, OESD, Gutshot, Overcards)
  function countOuts(hole, board, isShortDeck) {
    if (!hole || hole.length < 2 || board.length < 3 || board.length >= 5) {
      return { outs: 0, draws: [] };
    }
    const all = hole.concat(board);
    const known = new Set(all);
    const deck = isShortDeck ? Core.SHORT_DECK_CARDS : (() => {
      const d = []; for (let i = 0; i < 52; i++) d.push(i); return d;
    })();
    const suitCnt = [0, 0, 0, 0];
    const hSuits = [Core.suitOf(hole[0]), Core.suitOf(hole[1])];
    for (const c of all) suitCnt[Core.suitOf(c)]++;
    const draws = [];
    let outCards = new Set();

    // Flush draw (4 to a flush where hero contributes >=1)
    for (let s = 0; s < 4; s++) {
      if (suitCnt[s] === 4 && (hSuits[0] === s || hSuits[1] === s)) {
        draws.push('flushDraw');
        for (const c of deck) if (!known.has(c) && Core.suitOf(c) === s) outCards.add(c);
      }
    }

    // Straight outs check (exact 1-card completion check!)
    const curStr = (() => {
      let m = 0;
      for (const c of all) m |= 1 << Core.rankOf(c);
      return Core.findStraightHigh(m, isShortDeck);
    })();
    if (!curStr) {
      let m = 0;
      for (const c of all) m |= 1 << Core.rankOf(c);
      const strOutSet = new Set();
      for (const c of deck) {
        if (known.has(c)) continue;
        if (Core.findStraightHigh(m | (1 << Core.rankOf(c)), isShortDeck) > 0) strOutSet.add(c);
      }
      if (strOutSet.size >= 8) {
        draws.push('oesd');
        for (const c of strOutSet) outCards.add(c);
      } else if (strOutSet.size > 0) {
        draws.push('gutshot');
        for (const c of strOutSet) outCards.add(c);
      }
    }

    // Overcard pair outs when hero currently has high card only
    const curEv = Core.evaluateHand(all, { variant: isShortDeck ? 'sd' : 'nl' });
    if (curEv.cat === 0 && board.length >= 3) {
      const maxBoard = Math.max(...board.map(Core.rankOf));
      let overs = 0;
      for (const hc of hole) {
        if (Core.rankOf(hc) > maxBoard) {
          overs++;
          for (const c of deck) if (!known.has(c) && Core.rankOf(c) === Core.rankOf(hc)) outCards.add(c);
        }
      }
      if (overs > 0) draws.push('overcards');
    }

    return { outs: outCards.size, draws };
  }

  function isBoardWet(board, isShortDeck) {
    if (board.length < 3) return 0;
    const sc = [0, 0, 0, 0];
    const ranks = [];
    for (const c of board) {
      sc[Core.suitOf(c)]++;
      ranks.push(Core.rankOf(c));
    }
    const maxSuit = Math.max(...sc);
    const uniq = [...new Set(ranks)].sort((a, b) => a - b);
    let conn = 0;
    for (let i = 1; i < uniq.length; i++) {
      if (uniq[i] - uniq[i - 1] <= 2) conn++;
    }
    let wetness = 0;
    if (maxSuit >= 3) wetness += 0.55;
    else if (maxSuit === 2) wetness += 0.25;
    wetness += Math.min(0.45, conn * 0.2);
    if (isShortDeck) wetness += 0.1;
    return Math.min(1, wetness);
  }

  // Classify opponent range tightness from public action history this hand
  function opponentAggressionScore(vs, oppSeat) {
    let agg = 0;
    for (const h of vs.history) {
      if (h.seat !== oppSeat) continue;
      if (h.action === 'bet' || h.action === 'raise' || h.action === 'allin') agg += (h.street === 'preflop' ? 2 : 1.5);
      else if (h.action === 'call') agg += 0.5;
    }
    return agg;
  }

  // CRN Monte Carlo Equity Estimator (strictly zero-peek!)
  // Uses exact heads-up River enumeration when board.length === 5 and activeOpps === 1 and exactRiver=true.
  function estimateEquity(hole, board, activeOppSeats, vs, samples, seed, opts) {
    const o = opts || {};
    const rules = vs.rules;
    const isShortDeck = rules.variant === 'sd';
    const fullDeck = isShortDeck ? Core.SHORT_DECK_CARDS : (() => {
      const d = []; for (let i = 0; i < 52; i++) d.push(i); return d;
    })();
    const known = new Set([...hole, ...board]);
    const pool = fullDeck.filter(c => !known.has(c));
    const nOpps = activeOppSeats.length;
    if (nOpps === 0) return 1.0;

    // Exact River Heads-Up enumeration (zero Monte Carlo noise!)
    if (o.exactRiver && board.length === 5 && nOpps === 1) {
      const hero7 = [hole[0], hole[1], board[0], board[1], board[2], board[3], board[4]];
      const heroScore = Core.evalScore(hero7, 7, isShortDeck, rules);
      const agg = o.rangeWeight ? opponentAggressionScore(vs, activeOppSeats[0]) : 0;
      const oppBuf = [0, 0, board[0], board[1], board[2], board[3], board[4]];
      let totalW = 0, winsW = 0;
      for (let i = 0; i < pool.length; i++) {
        const c1 = pool[i];
        oppBuf[0] = c1;
        for (let j = i + 1; j < pool.length; j++) {
          const c2 = pool[j];
          oppBuf[1] = c2;
          let w = 1;
          if (agg >= 2) {
            const s = preflopStrength(c1, c2, isShortDeck);
            w = s >= 52 ? 1.5 : s >= 38 ? 0.9 : 0.25;
          } else if (agg >= 1) {
            const s = preflopStrength(c1, c2, isShortDeck);
            w = s >= 42 ? 1.25 : 0.55;
          }
          const oppScore = Core.evalScore(oppBuf, 7, isShortDeck, rules);
          totalW += w;
          if (heroScore > oppScore) winsW += w;
          else if (heroScore === oppScore) winsW += w * 0.5;
        }
      }
      return totalW > 0 ? winsW / totalW : 0.5;
    }

    const rng = Core.makeRng(seed);
    const needBoard = 5 - board.length;
    const totalDraw = needBoard + nOpps * 2;
    const buf = pool.slice();
    const heroBuf = new Array(7);
    const oppBuf = new Array(7);
    heroBuf[0] = hole[0]; heroBuf[1] = hole[1];
    for (let k = 0; k < board.length; k++) {
      heroBuf[2 + k] = board[k];
      oppBuf[2 + k] = board[k];
    }
    const useRange = Boolean(o.rangeWeight);
    const oppAgg = activeOppSeats.map(s => (useRange ? opponentAggressionScore(vs, s) : 0));

    let totalW = 0;
    let winSum = 0;
    for (let iter = 0; iter < samples; iter++) {
      // Partial Fisher-Yates (only shuffle first totalDraw slots for max speed)
      for (let i = 0; i < totalDraw && i < buf.length; i++) {
        const j = i + Math.floor(rng() * (buf.length - i));
        const t = buf[i]; buf[i] = buf[j]; buf[j] = t;
      }
      for (let k = 0; k < needBoard; k++) {
        const bc = buf[k];
        heroBuf[2 + board.length + k] = bc;
        oppBuf[2 + board.length + k] = bc;
      }
      let weight = 1.0;
      if (useRange) {
        let pIdx = needBoard;
        for (let oi = 0; oi < nOpps; oi++) {
          const c1 = buf[pIdx], c2 = buf[pIdx + 1];
          pIdx += 2;
          if (oppAgg[oi] >= 2) {
            const ps = preflopStrength(c1, c2, isShortDeck);
            weight *= (ps >= 55 ? 1.45 : ps >= 40 ? 0.85 : 0.22);
          } else if (oppAgg[oi] >= 1) {
            const ps = preflopStrength(c1, c2, isShortDeck);
            weight *= (ps >= 40 ? 1.2 : 0.6);
          }
        }
      }
      const heroScore = Core.evalScore(heroBuf, 7, isShortDeck, rules);
      let bestOpp = -1;
      let tieCount = 0;
      let idx = needBoard;
      for (let oi = 0; oi < nOpps; oi++) {
        oppBuf[0] = buf[idx++];
        oppBuf[1] = buf[idx++];
        const sc = Core.evalScore(oppBuf, 7, isShortDeck, rules);
        if (sc > bestOpp) { bestOpp = sc; tieCount = 1; }
        else if (sc === bestOpp) tieCount++;
      }
      totalW += weight;
      if (heroScore > bestOpp) winSum += weight;
      else if (heroScore === bestOpp) winSum += weight / (tieCount + 1);
    }
    return totalW > 0 ? winSum / totalW : 0.5;
  }

  function isInPosition(vs, seat) {
    const n = vs.players.length;
    const alive = vs.players.filter(p => !p.folded && p.seat !== seat);
    if (!alive.length) return true;
    const dist = s => (s - vs.dealer - 1 + n) % n;
    const myDist = dist(seat);
    return alive.every(p => dist(p.seat) < myDist);
  }

  function positionBonus(vs, seat) {
    const n = vs.players.length;
    const d = (seat - vs.dealer + n) % n;
    if (n === 2) return d === 0 ? 0.06 : -0.02;
    if (d === 0) return 0.08; // BTN
    if (d === n - 1) return 0.05; // CO
    if (d === 1) return -0.04; // SB
    if (d === 2) return -0.02; // BB
    return -0.03; // UTG/EP
  }

  function clampRaise(legal, desired) {
    if (!legal.canBet && !legal.canRaise) return 0;
    const v = Math.round(desired);
    if (v <= legal.minTo) return legal.minTo;
    if (v >= legal.maxTo) return legal.maxTo;
    return v;
  }

  function hasPreflopRaiseBy(vs, seat) {
    return vs.history.some(h => h.street === 'preflop' && h.seat === seat && (h.action === 'raise' || h.action === 'bet' || h.action === 'allin'));
  }

  function activeOpponents(vs, seat) {
    return vs.players.filter(p => p.seat !== seat && !p.folded).map(p => p.seat);
  }

  // Calibrated opponent-adjusted win expectation for "◎ Eval"
  function calibrateWinRate(rawEquity, opponentLevel) {
    const lvl = Math.max(1, Math.min(6, Number(opponentLevel) || 4));
    // Lower-level opponents fold less optimally / miss thin value -> modest positive shift
    const shift = (4 - lvl) * 0.035;
    return Math.max(0.02, Math.min(0.98, rawEquity + shift));
  }

  function chooseAction(vs, seat, level, opts) {
    const o = opts || {};
    const lvl = Math.max(1, Math.min(6, Number(level) || 4));
    const legal = vs.legal && vs.viewerSeat === seat ? vs.legal : Core.legalActions(vs, seat);
    const me = vs.players[seat];
    const hole = me.hole;
    const isShortDeck = vs.rules.variant === 'sd';
    const opps = activeOpponents(vs, seat);
    const pot = vs.pot;
    const callAmt = legal.callAmt;
    const potOdds = callAmt > 0 ? callAmt / (pot + callAmt) : 0;
    const spr = pot > 0 ? me.stack / pot : 20;
    const seed = o.seed != null ? o.seed : hashSeed(vs, seat);
    const rng = Core.makeRng(seed ^ (lvl * 0x9e3779b9));
    const ip = isInPosition(vs, seat);
    const posB = positionBonus(vs, seat);
    const street = vs.street;
    const isPreflop = street === 'preflop';
    const canRaiseNow = legal.canBet || legal.canRaise;
    const pStrength = hole.length === 2 ? preflopStrength(hole[0], hole[1], isShortDeck) : 50;

    // Sample counts & intelligence flags scaled smoothly across L1..L6
    const samples = [0, 0, 0, 36, 200, 360, 560][lvl];
    const exactRiver = lvl >= 6;
    const rangeWeight = lvl >= 4;

    let equity = 0.5;
    let outInfo = { outs: 0, draws: [] };
    if (hole.length === 2) {
      if (isPreflop) {
        if (lvl <= 2) {
          equity = Math.max(0.08, Math.min(0.90, (pStrength / 100) * 0.85 + 0.08 - Math.min(0.22, (opps.length - 1) * 0.055)));
        } else {
          const mc = estimateEquity(hole, vs.board, opps, vs, Math.max(30, Math.round(samples * 0.65)), seed, { rangeWeight: lvl >= 5 && vs.currentBet > vs.bbAmt * 1.5 });
          const heur = Math.max(0.08, Math.min(0.90, pStrength / 100 - Math.min(0.25, (opps.length - 1) * 0.06)));
          equity = lvl >= 5 ? (mc * 0.72 + heur * 0.28) : (mc * 0.55 + heur * 0.45);
        }
      } else {
        outInfo = countOuts(hole, vs.board, isShortDeck);
        if (lvl <= 2) {
          const ev = Core.evaluateHand(hole.concat(vs.board), vs.rules);
          equity = Math.min(0.96, 0.14 + ev.cat * 0.14 + outInfo.outs * 0.015);
        } else {
          equity = estimateEquity(hole, vs.board, opps, vs, samples, seed, { exactRiver, rangeWeight });
        }
      }
    }

    const evCheckOrCall = callAmt > 0 ? (equity * (pot + callAmt) - callAmt) : (equity * pot);
    const drawBonus = (!isPreflop && vs.board.length < 5 && spr >= 2.5)
      ? Math.min(0.07, outInfo.outs * 0.006 * (lvl >= 5 ? 1.15 : 0.75))
      : 0;
    const effEquity = Math.min(0.99, equity + (ip ? 0.02 : -0.015) + drawBonus);

    // ---- Level 1: Novice (over-calls garbage, randomly over-bets/folds decent spots, never illegal) ----
    if (lvl === 1) {
      const r = rng();
      if (legal.canCheck) {
        if (canRaiseNow && r < 0.22) {
          const wild = r < 0.08 ? pot * 1.2 : legal.minTo;
          return { action: legal.canBet ? 'bet' : 'raise', amount: clampRaise(legal, wild), equity, potOdds, outInfo, reason: 'l1probe' };
        }
        return { action: 'check', amount: 0, equity, potOdds, outInfo, reason: 'l1check' };
      }
      if (canRaiseNow && r < 0.14) {
        return { action: 'raise', amount: clampRaise(legal, vs.currentBet + pot * 0.9), equity, potOdds, outInfo, reason: 'l1raise' };
      }
      if (legal.canFold && r < (equity < 0.35 ? 0.45 : 0.26)) {
        return { action: 'fold', amount: 0, equity, potOdds, outInfo, reason: 'l1fold' };
      }
      return { action: 'call', amount: callAmt, equity, potOdds, outInfo, reason: 'l1station' };
    }

    // ---- Level 2: Beginner (basic hand-strength awareness, values strong hands, folds total air) ----
    if (lvl === 2) {
      const r = rng();
      if (legal.canCheck) {
        if (canRaiseNow && ((isPreflop && pStrength >= 62) || (!isPreflop && equity >= 0.56)) && r < 0.72) {
          return { action: legal.canBet ? 'bet' : 'raise', amount: clampRaise(legal, vs.currentBet + Math.max(vs.bbAmt, pot * 0.55)), equity, potOdds, outInfo, reason: 'l2value' };
        }
        return { action: 'check', amount: 0, equity, potOdds, outInfo, reason: 'l2check' };
      }
      if (canRaiseNow && ((isPreflop && pStrength >= 78) || (!isPreflop && equity >= 0.74)) && r < 0.6) {
        return { action: 'raise', amount: clampRaise(legal, vs.currentBet + pot * 0.6), equity, potOdds, outInfo, reason: 'l2raise' };
      }
      const l2CallBar = isPreflop ? 0.33 : Math.max(0.26, potOdds * 1.05);
      if (legal.canFold && equity < l2CallBar && callAmt > vs.bbAmt * 1.5) {
        return { action: 'fold', amount: 0, equity, potOdds, outInfo, reason: 'l2fold' };
      }
      return { action: 'call', amount: callAmt, equity, potOdds, outInfo, reason: 'l2call' };
    }

    // ---- Level 3: Solid fundamentals (basic pot odds + starting hands, modest betting) ----
    if (lvl === 3) {
      if (isPreflop) {
        const thresh = 44 - (posB * 45) + Math.min(18, (vs.currentBet / Math.max(1, vs.bbAmt) - 1) * 5);
        if (legal.canCheck) {
          if (canRaiseNow && pStrength >= 68) return { action: legal.canBet ? 'bet' : 'raise', amount: clampRaise(legal, vs.bbAmt * 3), equity, potOdds, outInfo, reason: 'preflopOpen' };
          return { action: 'check', amount: 0, equity, potOdds, outInfo, reason: 'checkOption' };
        }
        if (canRaiseNow && pStrength >= 74 && rng() < 0.65) {
          return { action: 'raise', amount: clampRaise(legal, vs.currentBet * 2.7), equity, potOdds, outInfo, reason: 'preflopRaise' };
        }
        if (pStrength >= thresh || callAmt <= pot * 0.22) {
          return { action: 'call', amount: callAmt, equity, potOdds, outInfo, reason: 'preflopCall' };
        }
        return { action: 'fold', amount: 0, equity, potOdds, outInfo, reason: 'preflopFold' };
      }
      if (legal.canCheck) {
        if (canRaiseNow && effEquity >= 0.64) {
          return { action: legal.canBet ? 'bet' : 'raise', amount: clampRaise(legal, pot * 0.55), equity, potOdds, outInfo, reason: 'valueBet' };
        }
        return { action: 'check', amount: 0, equity, potOdds, outInfo, reason: 'potControl' };
      }
      if (canRaiseNow && effEquity >= 0.78) {
        return { action: 'raise', amount: clampRaise(legal, vs.currentBet + pot * 0.65), equity, potOdds, outInfo, reason: 'valueRaise' };
      }
      if (effEquity + 0.015 >= potOdds) {
        return { action: 'call', amount: callAmt, equity, potOdds, outInfo, reason: 'potOddsCall' };
      }
      return { action: 'fold', amount: 0, equity, potOdds, outInfo, reason: 'oddsFold' };
    }

    // ---- Levels 4–6: Human-Ceiling GTO-Inspired + Exploitative Engine ----
    const wetness = isBoardWet(vs.board, isShortDeck);
    const wasPFR = hasPreflopRaiseBy(vs, seat);
    const bluffFreq = lvl === 4 ? 0.14 : lvl === 5 ? 0.20 : 0.23;

    // Slight exploitative tweak for L6 against loose stations / overly tight opponents
    let exploitFoldBias = 0;
    let exploitValueBias = 0;
    if (lvl === 6 && opps.length === 1) {
      const opp = vs.players[opps[0]];
      if (opp.handsPlayed >= 4) {
        const vpip = opp.vpipCount / opp.handsPlayed;
        if (vpip > 0.55) { exploitValueBias = -0.05; exploitFoldBias = -0.04; } // value bet thinner, bluff less
        else if (vpip < 0.25) { exploitFoldBias = 0.06; } // fold more vs nit
      }
    }

    if (isPreflop) {
      const openRaiseTo = vs.rules.variant === 'fl'
        ? legal.maxTo
        : vs.bbAmt * (isShortDeck ? 2.5 : (vs.players.length === 2 ? 2.4 : 2.7));
      const facingRaises = vs.currentBet > vs.bbAmt;
      const facing3Bet = vs.currentBet > vs.bbAmt * 3.5;

      // Facing no raise (option or first to open)
      if (!facingRaises) {
        const openCut = (isShortDeck ? 40 : 49) - posB * 100 - (lvl >= 5 ? 3 : 0);
        if (canRaiseNow && pStrength >= openCut) {
          return { action: legal.canBet ? 'bet' : 'raise', amount: clampRaise(legal, openRaiseTo), equity, potOdds, outInfo, reason: 'preflopOpen' };
        }
        if (legal.canCheck) return { action: 'check', amount: 0, equity, potOdds, outInfo, reason: 'checkOption' };
        if (pStrength >= openCut - 8 || potOdds <= 0.28) {
          return { action: 'call', amount: callAmt, equity, potOdds, outInfo, reason: 'limpCall' };
        }
        return { action: 'fold', amount: 0, equity, potOdds, outInfo, reason: 'preflopFold' };
      }

      // Facing raise / 3-bet / 4-bet — respect raiser's range tightness
      const threeBetCut = facing3Bet ? 85 : (73 - posB * 65);
      if (canRaiseNow && (pStrength >= threeBetCut || (lvl >= 5 && !facing3Bet && ip && pStrength >= 58 && pStrength <= 63 && rng() < 0.18))) {
        const sizeTo = vs.currentBet * (ip ? 2.8 : 3.1);
        return { action: 'raise', amount: clampRaise(legal, sizeTo), equity, potOdds, outInfo, reason: facing3Bet ? 'fourBet' : 'threeBet' };
      }
      const isPocketPair = Core.rankOf(hole[0]) === Core.rankOf(hole[1]);
      const setMiningOk = isPocketPair && spr >= 12 && callAmt <= me.stack * 0.07;
      const needEq = Math.max(0.22, potOdds - (ip ? 0.025 : -0.01) - (setMiningOk ? 0.07 : 0) + (facing3Bet ? 0.06 : 0.02));
      if (effEquity >= needEq || (callAmt <= pot * 0.20 && pStrength >= 38)) {
        return { action: 'call', amount: callAmt, equity, potOdds, outInfo, reason: setMiningOk ? 'impliedOddsCall' : 'preflopDefend' };
      }
      return { action: 'fold', amount: 0, equity, potOdds, outInfo, reason: 'preflopFold' };
    }

    // ---- Postflop (Flop / Turn / River) ----
    if (legal.canCheck) {
      // Strong value bet / polarized sizing
      const valueBar = (street === 'river' ? 0.60 : 0.62) + exploitValueBias;
      if (canRaiseNow && effEquity >= valueBar) {
        const frac = effEquity >= 0.85
          ? (street === 'river' ? 0.78 : (wetness > 0.5 ? 0.72 : 0.55))
          : (street === 'flop' ? (wetness > 0.5 ? 0.52 : 0.34) : 0.50);
        if (lvl >= 6 && street !== 'river' && effEquity >= 0.92 && wetness < 0.35 && rng() < 0.22) {
          return { action: 'check', amount: 0, equity, potOdds, outInfo, reason: 'slowplayTrap' };
        }
        return { action: legal.canBet ? 'bet' : 'raise', amount: clampRaise(legal, pot * frac), equity, potOdds, outInfo, reason: 'valueBet' };
      }
      // C-Bet by PFR on Flop
      if (canRaiseNow && street === 'flop' && wasPFR && (ip || wetness < 0.45)) {
        const cbetProb = ip ? (wetness < 0.45 ? 0.66 : 0.42) : 0.32;
        if (rng() < cbetProb && (effEquity >= 0.34 || outInfo.outs >= 6)) {
          const frac = wetness < 0.45 ? 0.33 : 0.50;
          return { action: legal.canBet ? 'bet' : 'raise', amount: clampRaise(legal, pot * frac), equity, potOdds, outInfo, reason: 'cbet' };
        }
      }
      // Semi-bluff strong draws (Flush draw / OESD)
      if (canRaiseNow && street !== 'river' && outInfo.outs >= 8 && rng() < (lvl >= 5 ? 0.48 : 0.30)) {
        return { action: legal.canBet ? 'bet' : 'raise', amount: clampRaise(legal, pot * 0.52), equity, potOdds, outInfo, reason: 'semiBluff' };
      }
      // Balanced river bluff with low showdown value (blockers / missed draws)
      if (canRaiseNow && street === 'river' && lvl >= 5 && equity < 0.20 && rng() < bluffFreq * 0.55) {
        return { action: legal.canBet ? 'bet' : 'raise', amount: clampRaise(legal, pot * 0.62), equity, potOdds, outInfo, reason: 'bluff' };
      }
      return { action: 'check', amount: 0, equity, potOdds, outInfo, reason: 'potControl' };
    }

    // Facing a Bet / Raise postflop
    const raiseThresh = (street === 'river' ? 0.84 : 0.80) + exploitValueBias;
    if (canRaiseNow && effEquity >= raiseThresh) {
      const target = vs.currentBet + pot * (wetness > 0.5 ? 0.80 : 0.62);
      if (spr <= 1.1 && effEquity >= 0.85 && legal.canAllIn) {
        return { action: 'allin', amount: legal.allInTo, equity, potOdds, outInfo, reason: 'valueJam' };
      }
      return { action: 'raise', amount: clampRaise(legal, target), equity, potOdds, outInfo, reason: 'valueRaise' };
    }
    if (canRaiseNow && lvl >= 5 && street !== 'river' && outInfo.outs >= 9 && spr >= 2.5 && rng() < 0.24) {
      return { action: 'raise', amount: clampRaise(legal, vs.currentBet + pot * 0.65), equity, potOdds, outInfo, reason: 'semiBluffRaise' };
    }

    // Respect heavy opponent aggression with stricter call bar on large bets
    const bigBetTax = (callAmt > pot * 0.65) ? 0.04 : 0;
    const callThreshold = potOdds + exploitFoldBias + bigBetTax - (outInfo.outs >= 8 && street !== 'river' ? 0.04 : 0);
    if (effEquity >= callThreshold) {
      return { action: 'call', amount: callAmt, equity, potOdds, outInfo, reason: equity >= 0.45 ? 'bluffCatchOrValue' : 'potOddsCall' };
    }
    return { action: 'fold', amount: 0, equity, potOdds, outInfo, reason: 'oddsFold' };
  }

  // Real-time evaluation payload for "◎ Eval" panel
  function evaluateVisible(vs, seat, opponentLevel, opts) {
    const o = opts || {};
    const me = vs.players[seat];
    if (!me || me.folded || me.hole.length < 2) return null;
    const isShortDeck = vs.rules.variant === 'sd';
    const opps = activeOpponents(vs, seat);
    const legal = vs.legal && vs.viewerSeat === seat ? vs.legal : Core.legalActions(vs, seat);
    const seed = o.seed != null ? o.seed : hashSeed(vs, seat);

    const eq = estimateEquity(me.hole, vs.board, opps, vs, vs.board.length === 5 ? 240 : 280, seed, {
      exactRiver: vs.board.length === 5 && opps.length === 1,
      rangeWeight: true
    });
    const calibrated = calibrateWinRate(eq, opponentLevel);
    const potOdds = legal.callAmt > 0 ? legal.callAmt / (vs.pot + legal.callAmt) : 0;
    const outInfo = countOuts(me.hole, vs.board, isShortDeck);
    const best = vs.board.length >= 3 ? Core.evaluateHand(me.hole.concat(vs.board), vs.rules) : null;
    const rec = chooseAction(vs, seat, 6, { seed });

    // Compute simple EV delta note
    const evCall = legal.callAmt > 0 ? Math.round(eq * (vs.pot + legal.callAmt) - legal.callAmt) : 0;
    return {
      seat,
      equity: eq,
      calibratedWinRate: calibrated,
      opponentLevel: opponentLevel || 4,
      potOdds,
      callAmt: legal.callAmt,
      pot: vs.pot,
      evCall,
      preflopScore: preflopStrength(me.hole[0], me.hole[1], isShortDeck),
      outs: outInfo.outs,
      draws: outInfo.draws,
      bestHand: best,
      recommended: rec
    };
  }

  const api = {
    preflopStrength,
    countOuts,
    isBoardWet,
    estimateEquity,
    calibrateWinRate,
    chooseAction,
    evaluateVisible
  };

  root.HoldemAI = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
