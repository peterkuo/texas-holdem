'use strict';
/*
 * Texas Hold'em App Controller — zero external deps.
 * Integrates poker-cards.js, mental-poker.js, p2p-net.js, qr.js, holdem-core.js, holdem-ai.js.
 * MIT License (c) 2026 TaiOne.
 */
(function () {
  const STORE_KEY = 'texas-holdem:state:v1';
  const SCHEMA_VERSION = 1;
  const Core = window.HoldemCore;
  const AI = window.HoldemAI;
  const Cards = window.PokerCards;
  const MP = window.MentalPoker;

  // ---- Safe Storage Helpers ----
  function readStore() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (!raw) return null;
      const obj = JSON.parse(raw);
      if (!obj || typeof obj !== 'object') return null;
      return obj;
    } catch {
      return null;
    }
  }
  function writeStore(obj) {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(Object.assign({ schemaVersion: SCHEMA_VERSION }, obj)));
    } catch { /* ignore quota/private mode */ }
  }

  // ---- Fatal Error Escape Hatch (uses location.replace) ----
  function showFatal(msg) {
    const el = document.getElementById('fatalOverlay');
    const txt = document.getElementById('fatalMsg');
    if (txt) txt.textContent = String(msg || 'Runtime error');
    if (el) el.hidden = false;
  }
  window.addEventListener('error', ev => { if (ev && ev.message) showFatal(ev.message); });
  window.addEventListener('unhandledrejection', ev => {
    const reason = ev && ev.reason ? (ev.reason.message || String(ev.reason)) : 'Promise rejected';
    showFatal(reason);
  });

  // ---- Language Helper ----
  let langPref = 'auto';
  let currentLang = 'en';
  function t(key, vars) {
    const dict = messages[currentLang] || messages.en;
    let s = dict[key] != null ? dict[key] : (messages.en[key] != null ? messages.en[key] : key);
    if (vars) {
      for (const [k, v] of Object.entries(vars)) s = s.replaceAll('{' + k + '}', String(v));
    }
    return s;
  }
  function resolveLanguage() {
    const params = new URLSearchParams(location.search);
    const urlLang = params.get('lang');
    if (urlLang && messages[urlLang]) return urlLang;
    if (langPref !== 'auto' && messages[langPref]) return langPref;
    const first = (navigator.languages && navigator.languages.length > 0) ? [navigator.languages[0]] : [];
    return detectLanguage(first, navigator.language || 'en');
  }
  function applyLanguage() {
    currentLang = resolveLanguage();
    document.documentElement.lang = currentLang;
    document.documentElement.dir = currentLang === 'ar' ? 'rtl' : 'ltr';
    document.title = t('appTitle');
    for (const node of document.querySelectorAll('[data-text]')) {
      const k = node.dataset.text;
      if (k.startsWith('help') && k !== 'help' && k !== 'helpTitle') {
        node.innerHTML = t(k);
      } else {
        node.textContent = t(k);
      }
    }
    const verEl = document.getElementById('version');
    if (verEl) verEl.textContent = (typeof RELEASE === 'string' ? RELEASE : 'v001') + ' by TaiOne';
    const resClose = document.getElementById('resultCloseBtn');
    if (resClose) {
      resClose.setAttribute('aria-label', t('close'));
      resClose.title = t('close');
    }
    const langSel = document.getElementById('language');
    if (langSel) langSel.value = langPref;
    const lvlSel = document.getElementById('levelSelect');
    if (lvlSel) {
      lvlSel.innerHTML = '';
      for (let i = 1; i <= 6; i++) {
        const opt = document.createElement('option');
        opt.value = String(i);
        opt.textContent = t('aiLevel', { n: i });
        lvlSel.appendChild(opt);
      }
      lvlSel.value = String(uiState.aiLevel);
    }
    renderAll();
  }

  // ---- App State ----
  const saved = readStore() || {};
  if (saved.langPref) langPref = saved.langPref;

  const uiState = {
    playMode: 'solo', // solo | local | p2p
    isSpectator: false,
    felt: saved.felt || 'pine',
    fourColor: Boolean(saved.fourColor),
    aiLevel: Math.max(1, Math.min(6, Number(saved.aiLevel) || 4)),
    assistPolicy: saved.assistPolicy || 'off', // off | all | seat0
    evalOn: false,
    rules: Core.normalizeRules(saved.rules || Core.RULE_PRESETS.nl_standard),
    seatConfigs: [],
    scoresSolo: saved.scoresSolo || { net: 0, hands: 0, wins: 0 },
    scoresMulti: saved.scoresMulti || { net: 0, hands: 0, wins: 0 },
    mobileTab: 'table',
    sideTab: 'record',
    draftBet: 0,
    activePuzzle: null,
    puzzleFeedback: null,
    cryptoVerified: null,
    p2pRoom: '',
    p2pTransport: 'webrtc',
    p2pPeerCount: 1,
    p2pSpectators: 0,
    p2pIsHost: false,
    mySeat: 0,
    curtainSeat: -1,
    showResult: false,
    pendingUndoFrom: null
  };

  function defaultSeatConfigs(n, mode) {
    const arr = [];
    for (let i = 0; i < n; i++) {
      const isHuman = mode === 'solo' ? i === 0 : (mode === 'local' ? true : i === 0);
      arr.push({
        seat: i,
        name: i === 0 ? t('you') : (isHuman ? t('seatLabel', { n: i + 1 }) : ('AI ' + i)),
        isAI: !isHuman,
        aiLevel: [4, 2, 3, 4, 5, 6][i] || uiState.aiLevel
      });
    }
    return arr;
  }
  uiState.seatConfigs = defaultSeatConfigs(uiState.rules.playerCount, 'solo');

  let state = null;
  let undoStack = [];
  let redoStack = [];
  let aiTimer = null;
  let p2p = null;
  let mpProto = null;
  let mpPublicFlipped = 0;
  let seatPeers = new Map();
  let peerDisconnectTimers = new Map();
  let toastTimer = null;
  let resetConfirmTimer = null;
  let resetConfirmPending = false;
  let controllerEpoch = 0;
  let guestReqSeq = 0;
  let lastNetStateSeq = -1;
  let pendingGuestAction = false;
  let pendingGuestTimer = null;

  function persist() {
    writeStore({
      langPref,
      felt: uiState.felt,
      fourColor: uiState.fourColor,
      aiLevel: uiState.aiLevel,
      assistPolicy: uiState.assistPolicy,
      rules: uiState.rules,
      scoresSolo: uiState.scoresSolo,
      scoresMulti: uiState.scoresMulti
    });
  }

  function showToast(msg) {
    const el = document.getElementById('appToast');
    if (!el) return;
    el.textContent = msg;
    try { el.showPopover(); } catch { el.hidden = false; }
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      try { el.hidePopover(); } catch { el.hidden = true; }
    }, 2000);
  }

  function activeViewerSeat() {
    if (uiState.isSpectator) return -1;
    if (uiState.playMode === 'local') {
      if (state && !state.ended && !state.players[state.turn].isAI) {
        return uiState.curtainSeat >= 0 ? -1 : state.turn;
      }
      return 0;
    }
    return uiState.mySeat;
  }

  function formatChips(n) {
    const v = Core.cleanZero(Math.round(Number(n) || 0));
    return v.toLocaleString('en-US');
  }

  function formatActionLabel(action, amount) {
    const key = 'act_' + action;
    const base = t(key) !== key ? t(key) : action;
    if (amount > 0 && !['fold', 'check', 'timeout_fold'].includes(action)) {
      return base + ' ' + formatChips(amount);
    }
    return base;
  }

  function formatPlayerBaseName(player) {
    if (!player) return '';
    if (player.isAI) return player.name || ('AI ' + player.seat);
    return t('seatLabel', { n: player.seat + 1 });
  }

  function formatSeatDisplay(player, posLabel, viewerSeat, compact) {
    if (!player) return '';
    const isSelf = viewerSeat >= 0 && player.seat === viewerSeat;
    const pos = posLabel || '';
    if (compact) {
      if (isSelf) return pos ? t('seatPosYou', { pos }) : t('you');
      const base = formatPlayerBaseName(player);
      return pos ? `${pos} · ${base}` : base;
    }
    return isSelf ? t('seatYou', { n: player.seat + 1 }) : formatPlayerBaseName(player);
  }

  function canUseEvalForSeat(seat) {
    if (uiState.playMode === 'solo' || uiState.activePuzzle) return true;
    if (uiState.assistPolicy === 'all') return true;
    if (uiState.assistPolicy === 'seat0' && seat === 0) return true;
    return false;
  }

  function clearAiTimer() {
    if (aiTimer) { clearTimeout(aiTimer); aiTimer = null; }
  }

  function clearPendingGuest() {
    pendingGuestAction = false;
    if (pendingGuestTimer) { clearTimeout(pendingGuestTimer); pendingGuestTimer = null; }
  }

  function cleanup() {
    clearAiTimer();
    clearPendingGuest();
    if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
    if (resetConfirmTimer) { clearTimeout(resetConfirmTimer); resetConfirmTimer = null; }
    resetConfirmPending = false;
    for (const tm of peerDisconnectTimers.values()) clearTimeout(tm);
    peerDisconnectTimers.clear();
  }
  window.addEventListener('pagehide', cleanup);

  // ---- Start Hand / Next Hand / Rebuy ----
  function startNewHand(opts) {
    clearAiTimer();
    const o = opts || {};
    const keepSession = Boolean(o.keepSession && state && state.players.length === uiState.rules.playerCount);
    const dealer = keepSession ? ((state.dealer + 1) % uiState.rules.playerCount) : 0;
    const handNumber = keepSession ? (state.handNumber + 1) : 1;
    let seats = null;
    if (keepSession) {
      seats = state.players.map((p, i) => ({
        seat: i,
        name: uiState.seatConfigs[i]?.name || p.name,
        isAI: uiState.seatConfigs[i] ? uiState.seatConfigs[i].isAI : p.isAI,
        aiLevel: uiState.seatConfigs[i] ? uiState.seatConfigs[i].aiLevel : uiState.aiLevel,
        stack: p.stack,
        buyIn: p.buyIn,
        handsWon: p.handsWon,
        handsPlayed: p.handsPlayed,
        vpipCount: p.vpipCount,
        pfrCount: p.pfrCount,
        rebuys: p.rebuys
      }));
    } else {
      seats = uiState.seatConfigs.map((cfg, i) => ({
        seat: i,
        name: cfg.name || (i === 0 ? t('you') : ('AI ' + i)),
        isAI: cfg.isAI,
        aiLevel: uiState.playMode === 'solo' && i > 0 ? uiState.aiLevel : (cfg.aiLevel || uiState.aiLevel),
        stack: uiState.rules.buyInBB * uiState.rules.bb,
        buyIn: uiState.rules.buyInBB * uiState.rules.bb,
        handsWon: 0,
        handsPlayed: 0,
        vpipCount: 0,
        pfrCount: 0,
        rebuys: 0
      }));
    }

    // P2P host deals with Mental Poker SRA encryption!
    let presetHands = null;
    let presetBoard = null;
    uiState.cryptoVerified = null;
    if (uiState.playMode === 'p2p' && uiState.p2pIsHost && MP) {
      const deckSize = uiState.rules.variant === 'sd' ? 36 : 52;
      const pids = seats.map(s => 's' + s.seat);
      mpProto = MP.runFullProtocol(pids, { deckSize, handSize: 2 });
      const dealt = mpProto.dealHands();
      const mapCard = idx => deckSize === 36 ? Core.SHORT_DECK_CARDS[idx] : idx;
      presetHands = pids.map(pid => dealt[pid].map(mapCard));
      presetBoard = [];
      for (let b = 0; b < 5; b++) {
        const f = mpProto.flipNextPublicCard();
        presetBoard.push(mapCard(f.card));
      }
      mpPublicFlipped = 0;
    }

    state = Core.startHand({
      rules: uiState.rules,
      handNumber,
      dealer,
      seats,
      presetHands,
      presetBoard
    });
    undoStack = [];
    redoStack = [];
    controllerEpoch++;
    lastNetStateSeq = -1;
    clearPendingGuest();
    uiState.activePuzzle = null;
    uiState.puzzleFeedback = null;
    uiState.showResult = false;
    uiState.draftBet = 0;
    uiState.curtainSeat = -1;

    if (uiState.playMode === 'local' && state.turn >= 0 && !state.players[state.turn].isAI && humanCount() >= 2) {
      uiState.curtainSeat = state.turn;
    }

    syncDraftBetToLegal();
    renderAll();

    if (uiState.playMode === 'p2p' && uiState.p2pIsHost && p2p) {
      broadcastP2PState();
    }
    scheduleAiIfNeeded();
  }

  function humanCount() {
    return uiState.seatConfigs.filter(s => !s.isAI).length;
  }

  function syncDraftBetToLegal() {
    if (!state || state.ended) return;
    const vs = Core.visibleState(state, activeViewerSeat());
    const leg = vs.legal;
    if (leg && (leg.canBet || leg.canRaise)) {
      uiState.draftBet = Math.max(leg.minTo, Math.min(leg.maxTo, uiState.draftBet || leg.minTo));
    }
  }

  function onHandEnded() {
    uiState.showResult = true;
    const isMulti = uiState.playMode !== 'solo' || humanCount() >= 2;
    const bucket = isMulti ? uiState.scoresMulti : uiState.scoresSolo;
    const me = state.players[uiState.mySeat];
    if (me && !uiState.activePuzzle && !uiState.isSpectator) {
      const delta = Core.cleanZero(me.stack - me.startStack);
      bucket.net = Core.cleanZero(bucket.net + delta);
      bucket.hands += 1;
      if (delta > 0) bucket.wins += 1;
      persist();
    }

    // Verify Mental Poker SRA proof at end of P2P hand!
    if (uiState.playMode === 'p2p' && mpProto && MP) {
      const proof = mpProto.buildProofBundle();
      const res = MP.verifyProofBundle(proof);
      uiState.cryptoVerified = Boolean(res.ok);
      state.cryptoProofOk = uiState.cryptoVerified;
      if (uiState.p2pIsHost && p2p) {
        p2p.broadcast({ type: 'txh_crypto_verified', ok: uiState.cryptoVerified });
      }
    }
  }

  function performAction(seat, action, amount, opts) {
    const o = opts || {};
    if (!state || state.ended) return;
    if (seat !== state.turn) return;

    // P2P guest sends request to host (with pending lock & reqId idempotency)
    if (uiState.playMode === 'p2p' && !uiState.p2pIsHost && !o.fromNet) {
      if (pendingGuestAction) return;
      if (p2p) {
        pendingGuestAction = true;
        if (pendingGuestTimer) clearTimeout(pendingGuestTimer);
        pendingGuestTimer = setTimeout(() => clearPendingGuest(), 4000);
        const reqId = 'g:' + p2p.peerId + ':' + (++guestReqSeq);
        p2p.sendTo(p2p.hostPeerId, { type: 'txh_action', seat, action, amount, reqId, seq: state.seq || 0 });
      }
      return;
    }

    const prevStreet = state.street;
    const prevSnap = Core.cloneState(state);
    let next;
    try {
      const meta = (o.reqId != null || typeof o.seq === 'number') ? { reqId: o.reqId, seq: o.seq } : undefined;
      next = Core.applyAction(state, seat, action, amount, meta);
    } catch (err) {
      showToast(err.message || 'Invalid move');
      return;
    }
    if (next === state) return;

    // Track undo stack (clear forward history on new branch)
    if (!o.skipUndo) {
      undoStack.push(prevSnap);
      if (undoStack.length > 120) undoStack.shift();
      redoStack = [];
    }
    state = next;

    // Check classic puzzle feedback
    if (uiState.activePuzzle && seat === 0) {
      const pz = uiState.activePuzzle;
      const ok = pz.expectedActions.includes(action);
      const lead = ok ? t('pzCorrect') : t('pzTryAgain');
      uiState.puzzleFeedback = { ok, text: lead + ' — ' + t(pz.tipKey) };
      showToast(lead);
    }

    // Track progressive board reveal counter for P2P crypto badge
    if (uiState.playMode === 'p2p' && state.street !== prevStreet) {
      mpPublicFlipped = state.board.length;
    }

    if (state.ended) {
      onHandEnded();
    } else if (uiState.playMode === 'local' && !state.players[state.turn].isAI && humanCount() >= 2 && state.turn !== seat) {
      uiState.curtainSeat = state.turn;
    }

    syncDraftBetToLegal();
    renderAll();

    if (uiState.playMode === 'p2p' && uiState.p2pIsHost && p2p) {
      broadcastP2PState();
    }
    scheduleAiIfNeeded();
  }

  function scheduleAiIfNeeded() {
    clearAiTimer();
    if (!state || state.ended) return;
    if (uiState.playMode === 'p2p' && !uiState.p2pIsHost) return;
    const seat = state.turn;
    if (seat < 0 || !state.players[seat].isAI) return;
    const capturedEpoch = controllerEpoch;
    const capturedHand = state.handNumber;
    const capturedSeq = state.seq || 0;
    aiTimer = setTimeout(() => {
      if (controllerEpoch !== capturedEpoch) return;
      if (!state || state.ended || state.handNumber !== capturedHand || (state.seq || 0) !== capturedSeq) return;
      if (state.turn !== seat || !state.players[seat].isAI) return;
      const vs = Core.visibleState(state, seat);
      const lvl = uiState.playMode === 'solo' ? uiState.aiLevel : (state.players[seat].aiLevel || uiState.aiLevel);
      const move = AI.chooseAction(vs, seat, lvl);
      performAction(seat, move.action, move.amount, { fromNet: false });
    }, 360);
  }

  // ---- Undo / Forward Constitution ----
  function handleUndo() {
    if (!state || !undoStack.length || uiState.isSpectator) return;
    const multiHuman = (uiState.playMode === 'local' && humanCount() >= 2) || (uiState.playMode === 'p2p' && peerSeatCount() >= 2);
    if (multiHuman) {
      if (uiState.playMode === 'p2p' && p2p) {
        p2p.broadcast({ type: 'txh_undo_req', seat: uiState.mySeat });
        showToast(t('undoRequestTitle') + '…');
      } else {
        openUndoRequestModal(t('seatLabel', { n: (state.turn >= 0 ? state.turn : 0) + 1 }), () => executeUndo());
      }
      return;
    }
    executeUndo();
  }

  function executeUndo() {
    clearAiTimer();
    controllerEpoch++;
    if (!undoStack.length) return;
    // In solo mode, pop back to the last time seat 0 (human) was to act
    if (uiState.playMode === 'solo') {
      let target = null;
      while (undoStack.length > 0) {
        const snap = undoStack.pop();
        redoStack.push(Core.cloneState(state));
        state = snap;
        if (!state.ended && state.turn === 0) { target = snap; break; }
      }
      if (!target && undoStack.length === 0) { /* landed at hand start */ }
    } else {
      redoStack.push(Core.cloneState(state));
      state = undoStack.pop();
    }
    uiState.showResult = Boolean(state.ended);
    uiState.curtainSeat = -1;
    syncDraftBetToLegal();
    renderAll();
    if (uiState.playMode === 'p2p' && uiState.p2pIsHost && p2p) broadcastP2PState();
    scheduleAiIfNeeded();
  }

  function handleForward() {
    if (!redoStack.length || uiState.isSpectator) return;
    clearAiTimer();
    controllerEpoch++;
    undoStack.push(Core.cloneState(state));
    state = redoStack.pop();
    uiState.showResult = Boolean(state.ended);
    syncDraftBetToLegal();
    renderAll();
    if (uiState.playMode === 'p2p' && uiState.p2pIsHost && p2p) broadcastP2PState();
    scheduleAiIfNeeded();
  }

  function openUndoRequestModal(requesterName, onAccept) {
    const dlg = document.getElementById('undoReqDialog');
    const desc = document.getElementById('undoReqDesc');
    if (desc) desc.textContent = t('undoRequestDesc', { name: requesterName });
    document.getElementById('undoAcceptBtn').onclick = () => {
      dlg.close();
      onAccept();
      showToast(t('undoAccepted'));
    };
    document.getElementById('undoDeclineBtn').onclick = () => {
      dlg.close();
      showToast(t('undoDenied'));
    };
    dlg.showModal();
  }

  function peerSeatCount() {
    let cnt = 1;
    for (const [, info] of seatPeers) if (info && info.connected) cnt++;
    return cnt;
  }

  // ---- P2P Networking & Zero-Trust Spectator Broadcast ----
  function broadcastP2PState() {
    if (!p2p || !state) return;
    const baseState = {
      rules: state.rules,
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
      pots: state.pots,
      ended: state.ended,
      winners: state.winners,
      revealedSeats: state.revealedSeats,
      uncalledRefund: state.uncalledRefund,
      history: state.history,
      cryptoProofOk: state.cryptoProofOk,
      seq: state.seq || 0,
      controllerEpoch: state.controllerEpoch || 0,
      players: state.players.map(p => Object.assign({}, p, { hole: p.revealed ? p.hole.slice() : [] }))
    };
    for (const [peerId, entry] of p2p.conns) {
      if (!entry.open) continue;
      if (entry.role === 'spectator') {
        p2p.sendTo(peerId, { type: 'txh_state', state: baseState, room: p2p.roomCode });
      } else {
        const assignedSeat = findSeatByPeer(peerId);
        const personal = Object.assign({}, baseState, {
          players: baseState.players.map((p, idx) =>
            idx === assignedSeat ? Object.assign({}, p, { hole: state.players[idx].hole.slice() }) : p
          )
        });
        p2p.sendTo(peerId, { type: 'txh_state', state: personal, yourSeat: assignedSeat, room: p2p.roomCode });
      }
    }
  }

  function findSeatByPeer(peerId) {
    for (const [seat, info] of seatPeers) {
      if (info && info.peerId === peerId) return seat;
    }
    return -1;
  }

  function startP2P(opts) {
    if (!window.HoldemP2P) {
      showToast(t('roomOfflineMsg'));
      return;
    }
    stopP2P();
    const o = opts || {};
    uiState.playMode = 'p2p';
    uiState.p2pTransport = o.transport || uiState.p2pTransport || 'webrtc';
    uiState.p2pIsHost = Boolean(o.isHost);
    uiState.isSpectator = o.role === 'spectator';
    const roomCode = window.HoldemP2P.normalizeRoomCode(o.roomCode) || window.HoldemP2P.genRoomCode();
    uiState.p2pRoom = roomCode;
    seatPeers = new Map();

    p2p = new window.HoldemP2P.PeerTransport({
      mode: uiState.p2pTransport,
      roomCode,
      isHost: uiState.p2pIsHost,
      role: uiState.isSpectator ? 'spectator' : 'player',
      onStatus: (st, detail) => {
        if (st === 'ready' && uiState.p2pIsHost) {
          uiState.mySeat = 0;
          uiState.seatConfigs = defaultSeatConfigs(uiState.rules.playerCount, 'p2p');
          startNewHand({ keepSession: false });
          updateP2PRoomUI();
        } else if (st === 'rejected') {
          showToast(t('spectatorFull'));
          stopP2P();
        } else if (st === 'error') {
          showToast('P2P: ' + detail);
        }
        updateP2PRoomUI();
      },
      onPeerJoin: (peerId, role, msg) => {
        if (!uiState.p2pIsHost) return;
        if (role === 'spectator') {
          uiState.p2pSpectators = p2p.spectatorIds.size;
          broadcastP2PState();
          updateP2PRoomUI();
          return;
        }
        // Reclaim seat by reconnectToken first, else peerId, else first available AI seat (1..playerCount-1)
        const token = (msg && msg.reconnectToken) || '';
        let targetSeat = -1;
        if (token) {
          for (const [s, info] of seatPeers) {
            if (info && info.reconnectToken === token) { targetSeat = s; break; }
          }
        }
        if (targetSeat === -1) targetSeat = findSeatByPeer(peerId);
        if (targetSeat === -1) {
          for (let s = 1; s < uiState.rules.playerCount; s++) {
            if (!seatPeers.has(s)) { targetSeat = s; break; }
          }
        }
        if (targetSeat !== -1) {
          seatPeers.set(targetSeat, { peerId, reconnectToken: token, connected: true });
          const oldTm = peerDisconnectTimers.get(targetSeat);
          if (oldTm) { clearTimeout(oldTm); peerDisconnectTimers.delete(targetSeat); }
          controllerEpoch++;
          if (state) {
            state = Core.bumpControllerEpoch(state);
            if (state.players[targetSeat]) {
              state.players[targetSeat].isAI = false;
              state.players[targetSeat].name = t('seatLabel', { n: targetSeat + 1 });
            }
          }
          if (uiState.seatConfigs[targetSeat]) {
            uiState.seatConfigs[targetSeat].isAI = false;
            uiState.seatConfigs[targetSeat].name = t('seatLabel', { n: targetSeat + 1 });
          }
        }
        uiState.p2pPeerCount = peerSeatCount();
        broadcastP2PState();
        updateP2PRoomUI();
        renderAll();
      },
      onPeerLeave: (peerId, reason) => {
        if (!uiState.p2pIsHost) return;
        const seat = findSeatByPeer(peerId);
        if (seat !== -1) {
          if (reason === 'voluntary') {
            seatPeers.delete(seat);
            const oldTm = peerDisconnectTimers.get(seat);
            if (oldTm) { clearTimeout(oldTm); peerDisconnectTimers.delete(seat); }
            controllerEpoch++;
            if (state) {
              state = Core.bumpControllerEpoch(state);
              if (state.players[seat]) state.players[seat].isAI = true;
            }
            if (uiState.seatConfigs[seat]) uiState.seatConfigs[seat].isAI = true;
            showToast(t('peerHandover', { name: t('seatLabel', { n: seat + 1 }) }));
            broadcastP2PState();
            scheduleAiIfNeeded();
          } else {
            const info = seatPeers.get(seat);
            if (info) info.connected = false;
            showToast(t('peerDisconnected', { name: t('seatLabel', { n: seat + 1 }) }));
            const oldTm = peerDisconnectTimers.get(seat);
            if (oldTm) clearTimeout(oldTm);
            const tm = setTimeout(() => {
              peerDisconnectTimers.delete(seat);
              // Timeout after 90s: safely settle the hand with exact chip conservation
              if (state && !state.ended) {
                controllerEpoch++;
                state = Core.settleTimeoutSeat(state, seat);
                onHandEnded();
                showToast(t('peerTimeout', { name: t('seatLabel', { n: seat + 1 }) }));
                renderAll();
                broadcastP2PState();
              }
            }, window.HoldemP2P.RECONNECT_WINDOW_MS);
            peerDisconnectTimers.set(seat, tm);
          }
        }
        uiState.p2pSpectators = p2p ? p2p.spectatorIds.size : 0;
        uiState.p2pPeerCount = peerSeatCount();
        updateP2PRoomUI();
      },
      onMessage: (msg, fromPeer) => {
        if (uiState.p2pIsHost) {
          if (msg.type === 'txh_action') {
            const seat = findSeatByPeer(fromPeer);
            if (seat !== -1 && seat === state.turn) {
              performAction(seat, msg.action, msg.amount, { fromNet: true, reqId: msg.reqId, seq: msg.seq });
            }
          } else if (msg.type === 'txh_undo_req') {
            const seat = findSeatByPeer(fromPeer);
            if (seat !== -1) {
              openUndoRequestModal(t('seatLabel', { n: seat + 1 }), () => executeUndo());
            }
          } else if (msg.type === 'mp_key_handover') {
            const seat = findSeatByPeer(fromPeer);
            if (seat !== -1 && state && state.players[seat]) {
              controllerEpoch++;
              state = Core.bumpControllerEpoch(state);
              state.players[seat].isAI = true;
              if (uiState.seatConfigs[seat]) uiState.seatConfigs[seat].isAI = true;
              showToast(t('peerHandover', { name: t('seatLabel', { n: seat + 1 }) }));
              broadcastP2PState();
              scheduleAiIfNeeded();
            }
          }
        } else {
          if (msg.type === 'txh_state' && msg.state) {
            if (typeof msg.state.seq === 'number' && msg.state.seq < lastNetStateSeq) return;
            if (typeof msg.state.seq === 'number') lastNetStateSeq = msg.state.seq;
            clearPendingGuest();
            if (typeof msg.yourSeat === 'number' && msg.yourSeat >= 0) uiState.mySeat = msg.yourSeat;
            state = Object.assign({}, msg.state, { fullBoard: msg.state.board.slice(), deck: [] });
            uiState.rules = Core.normalizeRules(msg.state.rules);
            uiState.showResult = Boolean(state.ended);
            if (msg.state.cryptoProofOk != null) uiState.cryptoVerified = msg.state.cryptoProofOk;
            syncDraftBetToLegal();
            renderAll();
          } else if (msg.type === 'txh_crypto_verified') {
            uiState.cryptoVerified = Boolean(msg.ok);
            renderAll();
          }
        }
      }
    });
    p2p.start();
    updateP2PRoomUI();
  }

  function stopP2P() {
    clearPendingGuest();
    for (const tm of peerDisconnectTimers.values()) clearTimeout(tm);
    peerDisconnectTimers.clear();
    if (p2p) { p2p.close(); p2p = null; }
    uiState.p2pRoom = '';
    uiState.isSpectator = false;
    lastNetStateSeq = -1;
    mpProto = null;
    updateP2PRoomUI();
  }

  function updateP2PRoomUI() {
    const info = document.getElementById('p2pRoomInfo');
    const leaveRow = document.getElementById('p2pLeaveRow');
    if (!info || !leaveRow) return;
    if (!uiState.p2pRoom) {
      info.hidden = true;
      leaveRow.hidden = true;
      return;
    }
    info.hidden = false;
    leaveRow.hidden = false;
    info.textContent = t('roomWaiting', {
      code: uiState.p2pRoom,
      p: peerSeatCount(),
      s: uiState.p2pSpectators
    });
  }

  // ---- Dynamic Oval Seat Coordinates ----
  function getOpponentCoords(n) {
    // Positions around the oval perimeter for n-1 opponents (hero sits in self-zone below)
    if (n === 2) return [{ x: 50, y: 12 }];
    if (n === 3) return [{ x: 22, y: 24 }, { x: 78, y: 24 }];
    if (n === 4) return [{ x: 14, y: 48 }, { x: 50, y: 10 }, { x: 86, y: 48 }];
    if (n === 5) return [{ x: 13, y: 58 }, { x: 28, y: 12 }, { x: 72, y: 12 }, { x: 87, y: 58 }];
    return [{ x: 11, y: 69 }, { x: 20, y: 17 }, { x: 50, y: 9 }, { x: 80, y: 17 }, { x: 89, y: 69 }];
  }

  // ---- Rendering ----
  function renderAll() {
    if (!state) return;
    document.documentElement.setAttribute('data-felt', uiState.felt);
    const modeBadge = document.getElementById('modeBadge');
    if (modeBadge) {
      modeBadge.textContent = uiState.activePuzzle ? t('modePuzzle')
        : uiState.isSpectator ? t('modeSpectate')
        : uiState.playMode === 'local' ? t('modeLocal')
        : uiState.playMode === 'p2p' ? t('modeP2P')
        : t('modeSolo');
    }

    const r = state.rules;
    const ruleTag = document.getElementById('ruleTag');
    if (ruleTag) {
      const vLabel = r.variant === 'nl' ? 'NL' : r.variant === 'fl' ? 'FL' : r.variant === 'pl' ? 'PL' : '6+ SD';
      ruleTag.textContent = `${vLabel} ${state.sbAmt}/${state.bbAmt}${state.anteAmt ? ' +' + state.anteAmt : ''}`;
    }
    const handTag = document.getElementById('handTag');
    if (handTag) handTag.textContent = '#' + state.handNumber;

    const cryptoBadge = document.getElementById('cryptoBadge');
    if (cryptoBadge) {
      if (uiState.playMode === 'p2p' && uiState.cryptoVerified !== null) {
        cryptoBadge.hidden = false;
        cryptoBadge.textContent = uiState.cryptoVerified ? '✓ ' + t('cryptoVerified') : '⚠ ' + t('cryptoFailed');
      } else {
        cryptoBadge.hidden = true;
      }
    }
    const hostAiBadge = document.getElementById('hostAiBadge');
    const hasAi = state.players.some(p => p.isAI);
    if (hostAiBadge) {
      hostAiBadge.hidden = !(uiState.playMode === 'p2p' && hasAi);
      hostAiBadge.textContent = t('hostAiNotice');
    }
    const lvlSel = document.getElementById('levelSelect');
    if (lvlSel) {
      lvlSel.hidden = uiState.playMode === 'local' && !hasAi;
    }

    const viewer = activeViewerSeat();
    const vs = Core.visibleState(state, viewer);
    const posLabels = Core.seatPositions(vs.players.length, vs.dealer);
    const winSeats = new Set((vs.winners || []).map(w => w.seat));

    // Render Opponent Seats around Oval
    const seatsLayer = document.getElementById('seatsLayer');
    if (seatsLayer) {
      seatsLayer.replaceChildren();
      const baseSeat = viewer >= 0 ? viewer : 0;
      const opps = [];
      for (let step = 1; step < vs.players.length; step++) {
        opps.push((baseSeat + step) % vs.players.length);
      }
      const coords = getOpponentCoords(vs.players.length);
      opps.forEach((seatIdx, i) => {
        const p = vs.players[seatIdx];
        const node = document.createElement('div');
        node.className = 'seat-node'
          + (vs.turn === seatIdx && !vs.ended ? ' active-turn' : '')
          + (p.folded ? ' folded' : '')
          + (winSeats.has(seatIdx) ? ' winner' : '');
        node.style.left = coords[i].x + '%';
        node.style.top = coords[i].y + '%';

        const cardsDiv = document.createElement('div');
        cardsDiv.className = 'seat-cards';
        if (p.hole && p.hole.length === 2) {
          cardsDiv.innerHTML = p.hole.map(c => Cards.renderCardSVG(c, { fourColor: uiState.fourColor })).join('');
        } else if (!p.folded && p.holeCount > 0) {
          cardsDiv.innerHTML = Cards.renderCardSVG(-1, { faceDown: true }) + Cards.renderCardSVG(-1, { faceDown: true });
        }
        node.appendChild(cardsDiv);

        const chip = document.createElement('div');
        chip.className = 'seat-chip';
        const topLine = document.createElement('div');
        topLine.className = 'seat-top-line';
        const nm = document.createElement('span');
        nm.className = 'seat-name';
        nm.textContent = formatSeatDisplay(p, posLabels[seatIdx], viewer, false);
        const pos = document.createElement('span');
        pos.className = 'pos-pill' + (posLabels[seatIdx].includes('BTN') ? ' btn-pill' : '');
        pos.textContent = posLabels[seatIdx];
        topLine.append(nm, pos);
        const stEl = document.createElement('div');
        stEl.className = 'seat-stack';
        stEl.setAttribute('dir', 'ltr');
        stEl.textContent = formatChips(p.stack);
        chip.append(topLine, stEl);
        if (p.lastAction) {
          const act = document.createElement('div');
          act.className = 'seat-act' + (p.lastAction === 'allin' ? ' allin' : '');
          act.textContent = p.mucked ? t('mucked') : formatActionLabel(p.lastAction, p.lastActionAmt);
          chip.appendChild(act);
        }
        node.appendChild(chip);

        if (p.streetBet > 0 && !vs.ended) {
          const bp = document.createElement('div');
          bp.className = 'seat-bet-pill';
          bp.setAttribute('dir', 'ltr');
          bp.textContent = formatChips(p.streetBet);
          node.appendChild(bp);
        }
        seatsLayer.appendChild(node);
      });
    }

    // Center Pots & 5 Community Cards
    const potTotal = document.getElementById('potTotal');
    if (potTotal) potTotal.textContent = formatChips(vs.pot);
    const sidePotsWrap = document.getElementById('sidePotsWrap');
    if (sidePotsWrap) {
      sidePotsWrap.replaceChildren();
      if (vs.pots && vs.pots.length > 1) {
        vs.pots.slice(1).forEach((sp, idx) => {
          const pill = document.createElement('span');
          pill.className = 'pot-pill side-pot';
          pill.textContent = t('sidePotLabel', { n: idx + 1 }) + ': ' + formatChips(sp.amount);
          sidePotsWrap.appendChild(pill);
        });
      }
    }

    const boardEl = document.getElementById('boardCards');
    if (boardEl) {
      boardEl.replaceChildren();
      for (let i = 0; i < 5; i++) {
        const slot = document.createElement('div');
        if (i < vs.board.length) {
          slot.className = 'board-slot filled';
          slot.innerHTML = Cards.renderCardSVG(vs.board[i], { fourColor: uiState.fourColor });
        } else {
          slot.className = 'board-slot';
        }
        boardEl.appendChild(slot);
      }
    }

    const turnBanner = document.getElementById('turnBanner');
    if (turnBanner) {
      if (vs.ended && vs.winners && vs.winners.length) {
        const w0 = vs.winners[0];
        turnBanner.textContent = vs.winners.length > 1
          ? t('splitPotText', { n: vs.winners.length })
          : t('winnerText', { name: formatSeatDisplay(vs.players[w0.seat], posLabels[w0.seat], viewer, true), n: formatChips(w0.won) });
      } else if (vs.turn >= 0) {
        turnBanner.textContent = vs.turn === viewer
          ? t('yourTurn') + ' · ' + t('seatPosYou', { pos: posLabels[viewer] }) + ' · ' + t('street_' + vs.street)
          : t('seatTurn', { name: formatSeatDisplay(vs.players[vs.turn], posLabels[vs.turn], viewer, true) }) + ' · ' + t('street_' + vs.street);
      }
    }

    // Puzzle Banner
    const pzBanner = document.getElementById('puzzleBanner');
    if (pzBanner) {
      if (uiState.activePuzzle) {
        pzBanner.hidden = false;
        document.getElementById('puzzleTitle').textContent = t(uiState.activePuzzle.titleKey);
        document.getElementById('puzzleDesc').textContent = t(uiState.activePuzzle.descKey);
        const fb = document.getElementById('puzzleFeedback');
        if (fb) {
          if (uiState.puzzleFeedback) {
            fb.hidden = false;
            fb.className = 'puzzle-feedback ' + (uiState.puzzleFeedback.ok ? 'ok' : 'warn');
            fb.textContent = uiState.puzzleFeedback.text;
          } else {
            fb.hidden = true;
            fb.textContent = '';
          }
        }
      } else {
        pzBanner.hidden = true;
      }
    }

    // Self Zone (Hero)
    const selfSeat = viewer >= 0 ? viewer : 0;
    const me = vs.players[selfSeat];
    const selfInfo = document.getElementById('selfInfo');
    if (selfInfo && me) {
      selfInfo.innerHTML = '';
      const nameSpan = document.createElement('span');
      nameSpan.textContent = formatSeatDisplay(me, posLabels[selfSeat], viewer, false);
      const posSpan = document.createElement('span');
      posSpan.className = 'pos-pill' + (posLabels[selfSeat].includes('BTN') ? ' btn-pill' : '');
      posSpan.textContent = posLabels[selfSeat];
      const stackStrong = document.createElement('strong');
      stackStrong.setAttribute('dir', 'ltr');
      stackStrong.textContent = formatChips(me.stack);
      selfInfo.append(nameSpan, posSpan, stackStrong);
    }

    const rebuyBtn = document.getElementById('rebuyBtn');
    if (rebuyBtn && me) {
      rebuyBtn.hidden = !(me.stack === 0 && vs.ended && !uiState.isSpectator);
    }

    const heroHole = document.getElementById('heroHole');
    const handBadge = document.getElementById('selfHandBadge');
    if (heroHole && me) {
      if (me.hole && me.hole.length === 2 && !uiState.isSpectator && uiState.curtainSeat < 0) {
        heroHole.innerHTML = me.hole.map(c => Cards.renderCardSVG(c, { fourColor: uiState.fourColor })).join('');
        if (vs.board.length >= 3 && handBadge) {
          const ev = Core.evaluateHand(me.hole.concat(vs.board), vs.rules);
          handBadge.hidden = false;
          handBadge.textContent = t(ev.catKey);
        } else if (handBadge) {
          handBadge.hidden = true;
        }
      } else {
        heroHole.innerHTML = Cards.renderCardSVG(-1, { faceDown: true }) + Cards.renderCardSVG(-1, { faceDown: true });
        if (handBadge) handBadge.hidden = true;
      }
    }

    renderBetControls(vs, viewer);
    renderResultOverlay(vs, posLabels, viewer);
    renderScoreboard(vs, posLabels, viewer);
    renderActionLog(vs, posLabels, viewer);
    renderEvalPanel(vs, viewer);
    renderPassCurtain();

    // Toolbar button states (desktop side toolbar + mobile table quick bar)
    const undoDisabled = undoStack.length === 0 || uiState.isSpectator;
    const undoBtn = document.getElementById('undoBtn');
    const redoBtn = document.getElementById('redoBtn');
    const mUndoBtn = document.getElementById('mUndoBtn');
    if (undoBtn) undoBtn.disabled = undoDisabled;
    if (mUndoBtn) mUndoBtn.disabled = undoDisabled;
    if (redoBtn) redoBtn.disabled = redoStack.length === 0 || uiState.isSpectator;

    const evalBtn = document.getElementById('evalToggleBtn');
    const mEvalBtn = document.getElementById('mEvalBtn');
    const evalPressed = uiState.evalOn ? 'true' : 'false';
    if (evalBtn) evalBtn.setAttribute('aria-pressed', evalPressed);
    if (mEvalBtn) mEvalBtn.setAttribute('aria-pressed', evalPressed);
  }

  function renderBetControls(vs, viewer) {
    const leg = (!vs.ended && viewer >= 0 && vs.turn === viewer && uiState.curtainSeat < 0) ? vs.legal : null;
    const foldBtn = document.getElementById('foldBtn');
    const callBtn = document.getElementById('callCheckBtn');
    const raiseBtn = document.getElementById('raiseBetBtn');
    const slider = document.getElementById('betSlider');
    const numInput = document.getElementById('betInput');
    const qRow = document.querySelector('.quick-bet-row');
    const sRow = document.querySelector('.slider-row');
    const pRow = document.getElementById('primaryActionRow');
    const rRow = document.getElementById('reviewActionRow');
    const rRebuy = document.getElementById('reviewRebuyBtn');
    const qBtns = [
      document.getElementById('betThirdBtn'),
      document.getElementById('betHalfBtn'),
      document.getElementById('betPotBtn'),
      document.getElementById('betAllInBtn')
    ];

    const inReview = Boolean(vs.ended && !uiState.showResult);
    if (qRow) qRow.hidden = inReview;
    if (sRow) sRow.hidden = inReview;
    if (pRow) pRow.hidden = inReview;
    if (rRow) {
      rRow.hidden = !inReview;
      if (inReview && rRebuy) {
        const selfSeat = viewer >= 0 ? viewer : 0;
        const me = vs.players[selfSeat];
        rRebuy.hidden = !(me && me.stack === 0 && !uiState.isSpectator);
      }
    }
    if (inReview) return;

    if (!leg) {
      foldBtn.disabled = true;
      callBtn.disabled = true;
      callBtn.textContent = t('check');
      raiseBtn.disabled = true;
      raiseBtn.textContent = t('bet', { n: '' }).trim();
      slider.disabled = true;
      numInput.disabled = true;
      qBtns.forEach(b => { if (b) b.disabled = true; });
      return;
    }

    foldBtn.disabled = !leg.canFold;
    callBtn.disabled = !(leg.canCheck || leg.canCall);
    callBtn.textContent = leg.canCheck ? t('check') : t('call', { n: formatChips(leg.callAmt) });

    const canAgg = leg.canBet || leg.canRaise;
    raiseBtn.disabled = !canAgg;
    slider.disabled = !canAgg || leg.isLimit;
    numInput.disabled = !canAgg || leg.isLimit;

    if (canAgg) {
      slider.min = String(leg.minTo);
      slider.max = String(leg.maxTo);
      slider.step = String(Math.max(1, leg.isLimit ? leg.raiseUnit : Math.min(vs.bbAmt, Math.max(1, Math.floor(vs.sbAmt / 2)))));
      numInput.min = String(leg.minTo);
      numInput.max = String(leg.maxTo);
      const clamped = Math.max(leg.minTo, Math.min(leg.maxTo, Math.round(uiState.draftBet || leg.minTo)));
      uiState.draftBet = clamped;
      slider.value = String(clamped);
      numInput.value = String(clamped);
      raiseBtn.textContent = leg.canBet ? t('bet', { n: formatChips(clamped) }) : t('raiseTo', { n: formatChips(clamped) });
      qBtns.forEach((b, idx) => {
        if (!b) return;
        if (leg.isLimit) { b.disabled = true; return; }
        b.disabled = idx === 3 ? !leg.canAllIn : false;
      });
    } else {
      raiseBtn.textContent = t('bet', { n: '' }).trim();
      qBtns.forEach(b => { if (b) b.disabled = true; });
    }
  }

  function renderResultOverlay(vs, posLabels, viewer) {
    const ov = document.getElementById('handResult');
    if (!ov) return;
    if (!vs.ended || !uiState.showResult) { ov.hidden = true; return; }
    ov.hidden = false;
    const labels = posLabels || Core.seatPositions(vs.players.length, vs.dealer);
    const viewSeat = typeof viewer === 'number' ? viewer : activeViewerSeat();
    document.getElementById('resultHeadline').textContent = t('handComplete');
    const sub = document.getElementById('resultSub');
    if (sub && vs.uncalledRefund) {
      sub.textContent = t('uncalledReturn', { n: formatChips(vs.uncalledRefund.amount) });
    } else if (sub) {
      sub.textContent = '';
    }
    const cryptoEl = document.getElementById('resultCrypto');
    if (cryptoEl) {
      if (uiState.playMode === 'p2p' && uiState.cryptoVerified !== null) {
        cryptoEl.hidden = false;
        cryptoEl.className = 'result-crypto' + (uiState.cryptoVerified ? '' : ' fail');
        cryptoEl.textContent = uiState.cryptoVerified ? '✓ ' + t('cryptoVerified') : '⚠ ' + t('cryptoFailed');
      } else {
        cryptoEl.hidden = true;
      }
    }
    const winnersEl = document.getElementById('resultWinners');
    if (winnersEl) {
      winnersEl.replaceChildren();
      for (const w of (vs.winners || [])) {
        const row = document.createElement('div');
        row.className = 'win-row';
        const left = document.createElement('span');
        left.textContent = formatSeatDisplay(vs.players[w.seat], labels[w.seat], viewSeat, true) + (w.catKey ? ' · ' + t(w.catKey) : '');
        const right = document.createElement('strong');
        right.setAttribute('dir', 'ltr');
        right.textContent = '+' + formatChips(w.won);
        row.append(left, right);
        winnersEl.appendChild(row);
      }
    }
    const rb = document.getElementById('resultBoard');
    if (rb) {
      rb.innerHTML = vs.board.map(c => Cards.renderCardSVG(c, { fourColor: uiState.fourColor })).join('');
    }
  }

  function renderScoreboard(vs, posLabels, viewer) {
    const grid = document.getElementById('scoreboardGrid');
    const labels = posLabels || Core.seatPositions(vs.players.length, vs.dealer);
    const viewSeat = typeof viewer === 'number' ? viewer : activeViewerSeat();
    if (grid) {
      grid.replaceChildren();
      for (const p of vs.players) {
        const net = Core.cleanZero(p.stack - p.buyIn);
        const cell = document.createElement('div');
        cell.className = 'sb-cell';
        const nm = document.createElement('span');
        nm.className = 'sb-name';
        nm.textContent = formatSeatDisplay(p, labels[p.seat], viewSeat, true);
        nm.title = formatSeatDisplay(p, labels[p.seat], viewSeat, false) + (labels[p.seat] ? ' · ' + labels[p.seat] : '');
        const val = document.createElement('span');
        val.className = 'sb-net' + (net > 0 ? ' pos' : net < 0 ? ' neg' : '');
        val.setAttribute('dir', 'ltr');
        val.textContent = (net > 0 ? '+' : '') + formatChips(net);
        cell.append(nm, val);
        grid.appendChild(cell);
      }
    }
    const note = document.getElementById('scoreScopeNote');
    if (note) {
      const isMulti = uiState.playMode !== 'solo' || humanCount() >= 2;
      const b = isMulti ? uiState.scoresMulti : uiState.scoresSolo;
      note.textContent = (isMulti ? t('scoreMulti') : t('scoreSolo')) + ` · ${b.wins}/${b.hands} (${b.net >= 0 ? '+' : ''}${formatChips(b.net)})`;
    }
  }

  function renderActionLog(vs, posLabels, viewer) {
    const ol = document.getElementById('actionLog');
    if (!ol) return;
    const labels = posLabels || Core.seatPositions(vs.players.length, vs.dealer);
    const viewSeat = typeof viewer === 'number' ? viewer : activeViewerSeat();
    ol.replaceChildren();
    let lastStreet = '';
    for (const h of vs.history) {
      if (h.street !== lastStreet) {
        lastStreet = h.street;
        const sh = document.createElement('li');
        sh.className = 'log-street';
        sh.textContent = t('street_' + h.street);
        ol.appendChild(sh);
      }
      const li = document.createElement('li');
      const pName = formatSeatDisplay(vs.players[h.seat], labels[h.seat], viewSeat, true) || ('S' + h.seat);
      li.textContent = `${pName}: ${formatActionLabel(h.action, h.amount)}`;
      ol.appendChild(li);
    }
    ol.scrollTop = ol.scrollHeight;
  }

  function renderEvalPanel(vs, viewer) {
    const tag = document.getElementById('evalStatusTag');
    const body = document.getElementById('evalBody');
    const mobileBar = document.getElementById('mobileEvalBar');
    if (!body) return;

    const allowed = viewer >= 0 && canUseEvalForSeat(viewer);
    if (!allowed) {
      if (tag) {
        tag.disabled = true;
        tag.setAttribute('aria-pressed', 'false');
        tag.textContent = t('evalLocked');
        tag.className = 'status-pill status-toggle-btn';
      }
      body.innerHTML = `<p class="eval-empty">${t('evalLocked')}</p>`;
      if (mobileBar) mobileBar.hidden = true;
      return;
    }
    if (!uiState.evalOn) {
      if (tag) {
        tag.disabled = false;
        tag.setAttribute('aria-pressed', 'false');
        tag.textContent = t('evalOff');
        tag.className = 'status-pill status-toggle-btn';
      }
      body.innerHTML = `<p class="eval-empty">${t('evalPrompt')}</p>`;
      if (mobileBar) mobileBar.hidden = true;
      return;
    }
    if (tag) {
      tag.disabled = false;
      tag.setAttribute('aria-pressed', 'true');
      tag.textContent = t('evalOn');
      tag.className = 'status-pill status-toggle-btn on';
    }

    const ev = (!vs.ended && viewer >= 0 && uiState.curtainSeat < 0)
      ? AI.evaluateVisible(vs, viewer, uiState.aiLevel)
      : null;
    if (!ev) {
      body.innerHTML = `<p class="eval-empty">—</p>`;
      if (mobileBar) mobileBar.hidden = true;
      return;
    }

    const eqPct = (ev.equity * 100).toFixed(1) + '%';
    const calPct = (ev.calibratedWinRate * 100).toFixed(1) + '%';
    const poPct = ev.callAmt > 0 ? (ev.potOdds * 100).toFixed(1) + '%' : '—';
    const recAct = ev.recommended.action;
    const recTxt = recAct === 'fold' ? t('fold')
      : recAct === 'check' ? t('check')
      : recAct === 'call' ? t('call', { n: formatChips(ev.callAmt) })
      : recAct === 'allin' ? t('allIn')
      : (recAct === 'bet' ? t('bet', { n: formatChips(ev.recommended.amount) }) : t('raiseTo', { n: formatChips(ev.recommended.amount) }));

    body.innerHTML = `
      <div class="eval-grid">
        <div class="eval-stat"><small>${t('evalEquity')}</small><strong>${eqPct}</strong></div>
        <div class="eval-stat"><small>${t('evalCalibrated', { n: ev.opponentLevel })}</small><strong>${calPct}</strong></div>
        <div class="eval-stat"><small>${t('evalPotOdds')}</small><strong>${poPct}</strong></div>
        <div class="eval-stat"><small>${t('evalOuts')}</small><strong>${ev.outs}</strong></div>
      </div>
      <div class="eval-rec-box">
        <div>${t('evalRec')}: <strong>${recTxt}</strong></div>
        ${ev.callAmt > 0 ? `<small>${t('evalEvCall')}: ${ev.evCall >= 0 ? '+' : ''}${formatChips(ev.evCall)}</small>` : ''}
      </div>
      ${ev.bestHand ? `<div class="eval-stat"><small>${t('evalBestHand')}</small><strong>${t(ev.bestHand.catKey)}</strong><div class="eval-mini-cards">${ev.bestHand.bestCards.map(c => Cards.renderCardSVG(c, { fourColor: uiState.fourColor })).join('')}</div></div>` : ''}
      ${ev.draws.length ? `<small>${ev.draws.map(d => t('draw_' + d)).join(' · ')}</small>` : ''}
    `;

    if (mobileBar) {
      mobileBar.hidden = false;
      mobileBar.textContent = `${t('evalEquity')} ${eqPct} · ${t('evalPotOdds')} ${poPct} → ${recTxt}`;
    }
  }

  function renderPassCurtain() {
    const el = document.getElementById('passCurtain');
    if (!el) return;
    if (uiState.playMode === 'local' && uiState.curtainSeat >= 0 && state && !state.ended) {
      el.hidden = false;
      const nm = state.players[uiState.curtainSeat]?.name || t('seatLabel', { n: uiState.curtainSeat + 1 });
      document.getElementById('curtainTitle').textContent = t('passCurtainTitle', { name: nm });
      document.getElementById('curtainDesc').textContent = t('passCurtainDesc');
    } else {
      el.hidden = true;
    }
  }

  // ---- Mode Dialog Seat Config ----
  function renderSeatConfigBox(mode, n) {
    const box = document.getElementById('seatConfigBox');
    if (!box) return;
    box.replaceChildren();
    if (uiState.seatConfigs.length !== n) {
      uiState.seatConfigs = defaultSeatConfigs(n, mode);
    }
    uiState.seatConfigs.forEach((cfg, i) => {
      const row = document.createElement('div');
      row.className = 'seat-cfg-row';
      const lbl = document.createElement('span');
      lbl.textContent = t('seatLabel', { n: i + 1 });
      const sel = document.createElement('select');
      const oH = new Option(t('human'), 'human');
      sel.appendChild(oH);
      for (let lv = 1; lv <= 6; lv++) sel.appendChild(new Option('AI ' + t('aiLevel', { n: lv }), 'ai' + lv));
      sel.value = cfg.isAI ? ('ai' + (cfg.aiLevel || 4)) : 'human';
      sel.onchange = () => {
        if (sel.value === 'human') {
          cfg.isAI = false;
          cfg.name = i === 0 ? t('you') : t('seatLabel', { n: i + 1 });
        } else {
          cfg.isAI = true;
          cfg.aiLevel = Number(sel.value.slice(2)) || 4;
          cfg.name = 'AI ' + i;
        }
      };
      row.append(lbl, sel);
      box.appendChild(row);
    });
  }

  // ---- Share Dialog + QR <svg> ----
  function buildShareUrl() {
    const base = location.origin + location.pathname;
    const params = new URLSearchParams();
    if (langPref !== 'auto') params.set('lang', currentLang);
    if (uiState.p2pRoom) params.set('room', uiState.p2pRoom);
    const hashParts = ['r=' + Core.encodeRulesParam(uiState.rules)];
    if (uiState.activePuzzle) hashParts.push('puzzle=' + encodeURIComponent(uiState.activePuzzle.id));
    const q = params.toString();
    return base + (q ? '?' + q : '') + '#' + hashParts.join('&');
  }

  function openShareDialog() {
    const shareUrl = buildShareUrl();
    document.getElementById('shareUrlInput').value = shareUrl;
    const desc = document.getElementById('shareDesc');
    if (desc) {
      desc.textContent = uiState.p2pRoom ? t('shareDescRoom', { code: uiState.p2pRoom })
        : uiState.activePuzzle ? t('shareDescPuzzle')
        : t('shareDescDefault');
    }
    const qrBox = document.getElementById('shareQrBox');
    if (qrBox && typeof window.QrEncode === 'function') {
      try {
        qrBox.innerHTML = window.QrEncode(shareUrl, 'M').toSvg({ pixelSize: 184, margin: 2 });
      } catch {
        qrBox.textContent = shareUrl;
      }
    }
    const nativeBtn = document.getElementById('shareNativeBtn');
    if (nativeBtn) nativeBtn.hidden = !navigator.share;
    document.getElementById('shareDialog').showModal();
  }

  // ---- Puzzle Loader ----
  function loadPuzzle(puzzleId) {
    const loaded = Core.loadPuzzleState(puzzleId);
    if (!loaded) return;
    clearAiTimer();
    stopP2P();
    uiState.playMode = 'solo';
    uiState.activePuzzle = loaded.puzzle;
    uiState.puzzleFeedback = null;
    uiState.rules = loaded.state.rules;
    uiState.showResult = false;
    uiState.curtainSeat = -1;
    state = loaded.state;
    undoStack = [];
    redoStack = [];
    syncDraftBetToLegal();
    renderAll();
  }

  function openPuzzleDialog() {
    const list = document.getElementById('puzzleList');
    if (!list) return;
    list.replaceChildren();
    for (const pz of Core.PUZZLES) {
      const item = document.createElement('div');
      item.className = 'puzzle-item';
      const info = document.createElement('div');
      info.className = 'puzzle-item-info';
      const st = document.createElement('strong');
      st.textContent = t(pz.titleKey);
      const sp = document.createElement('span');
      sp.textContent = t(pz.descKey);
      info.append(st, sp);
      const btns = document.createElement('div');
      btns.className = 'puzzle-item-btns';
      const ld = document.createElement('button');
      ld.type = 'button';
      ld.className = 'act-btn primary';
      ld.textContent = t('loadBtn');
      ld.onclick = () => {
        document.getElementById('puzzleDialog').close();
        loadPuzzle(pz.id);
      };
      btns.appendChild(ld);
      item.append(info, btns);
      list.appendChild(item);
    }
    document.getElementById('puzzleDialog').showModal();
  }

  // ---- Wire Events ----
  function bindEvents() {
    // Language selector
    const langSel = document.getElementById('language');
    if (langSel) {
      langSel.replaceChildren();
      langSel.appendChild(new Option(t('auto'), 'auto'));
      for (const code of SUPPORTED_LANGS) {
        langSel.appendChild(new Option(messages[code].name, code));
      }
      langSel.value = langPref;
      langSel.onchange = () => {
        langPref = langSel.value;
        persist();
        applyLanguage();
      };
    }

    document.getElementById('levelSelect').onchange = ev => {
      uiState.aiLevel = Number(ev.target.value) || 4;
      for (let i = 1; i < uiState.seatConfigs.length; i++) {
        if (uiState.seatConfigs[i].isAI) uiState.seatConfigs[i].aiLevel = uiState.aiLevel;
      }
      if (state) {
        for (let i = 1; i < state.players.length; i++) {
          if (state.players[i].isAI) state.players[i].aiLevel = uiState.aiLevel;
        }
      }
      persist();
      renderAll();
    };

    // Betting controls
    document.getElementById('foldBtn').onclick = () => performAction(activeViewerSeat(), 'fold');
    document.getElementById('callCheckBtn').onclick = () => {
      const s = activeViewerSeat();
      const leg = Core.legalActions(state, s);
      performAction(s, leg.canCheck ? 'check' : 'call', leg.callAmt);
    };
    document.getElementById('raiseBetBtn').onclick = () => {
      const s = activeViewerSeat();
      const leg = Core.legalActions(state, s);
      const act = leg.canBet ? 'bet' : 'raise';
      performAction(s, act, uiState.draftBet || leg.minTo);
    };

    const setDraftBet = val => {
      const s = activeViewerSeat();
      const leg = Core.legalActions(state, s);
      if (!leg.canBet && !leg.canRaise) return;
      uiState.draftBet = Math.max(leg.minTo, Math.min(leg.maxTo, Math.round(Number(val) || leg.minTo)));
      renderBetControls(Core.visibleState(state, s), s);
    };

    document.getElementById('betSlider').oninput = ev => setDraftBet(ev.target.value);
    document.getElementById('betInput').onchange = ev => setDraftBet(ev.target.value);

    for (const [id, frac] of [['betThirdBtn', 0.33], ['betHalfBtn', 0.5], ['betPotBtn', 1]]) {
      document.getElementById(id).onclick = () => {
        const s = activeViewerSeat();
        const leg = Core.legalActions(state, s);
        if (!leg.canBet && !leg.canRaise) return;
        const target = state.currentBet + leg.potAfterCall * frac;
        setDraftBet(target);
      };
    }
    document.getElementById('betAllInBtn').onclick = () => {
      const s = activeViewerSeat();
      const leg = Core.legalActions(state, s);
      if (leg.canAllIn) setDraftBet(leg.allInTo);
    };

    document.getElementById('rebuyBtn').onclick = () => {
      if (!state) return;
      const startChips = uiState.rules.buyInBB * uiState.rules.bb;
      const p = state.players[uiState.mySeat];
      if (p && p.stack === 0) {
        p.stack = startChips;
        p.buyIn += startChips;
        p.rebuys += 1;
        showToast(t('rebuyDone'));
        startNewHand({ keepSession: true });
      }
    };

    // Toolbar (Desktop + Mobile Quick Bar)
    const toggleEval = () => {
      if (!canUseEvalForSeat(activeViewerSeat())) return;
      uiState.evalOn = !uiState.evalOn;
      renderAll();
    };
    document.getElementById('undoBtn').onclick = handleUndo;
    document.getElementById('redoBtn').onclick = handleForward;
    document.getElementById('evalToggleBtn').onclick = toggleEval;
    document.getElementById('evalStatusTag').onclick = toggleEval;
    document.getElementById('newHandBtn').onclick = () => startNewHand({ keepSession: true });
    document.getElementById('mUndoBtn').onclick = handleUndo;
    document.getElementById('mEvalBtn').onclick = toggleEval;
    document.getElementById('mNewBtn').onclick = () => startNewHand({ keepSession: true });
    document.getElementById('mModeBtn').onclick = () => document.getElementById('modeBtn').click();

    const closeResultOverlay = () => {
      uiState.showResult = false;
      renderAll();
    };
    document.getElementById('resultNextBtn').onclick = () => startNewHand({ keepSession: true });
    document.getElementById('resultReplayBtn').onclick = closeResultOverlay;
    document.getElementById('resultCloseBtn').onclick = closeResultOverlay;
    document.getElementById('reviewNextBtn').onclick = () => startNewHand({ keepSession: true });
    document.getElementById('reviewShowResultBtn').onclick = () => {
      uiState.showResult = true;
      renderAll();
    };
    document.getElementById('reviewRebuyBtn').onclick = () => document.getElementById('rebuyBtn').click();
    document.getElementById('resultShareBtn').onclick = openShareDialog;
    document.getElementById('shareBtn').onclick = openShareDialog;

    // Two-step destructive confirmation for Reset Stats (R099)
    const resetBtn = document.getElementById('resetScoreBtn');
    const clearResetConfirm = () => {
      resetConfirmPending = false;
      if (resetConfirmTimer) { clearTimeout(resetConfirmTimer); resetConfirmTimer = null; }
      if (resetBtn) {
        resetBtn.classList.remove('danger-confirm');
        resetBtn.textContent = t('resetScores');
      }
    };
    resetBtn.onclick = () => {
      if (uiState.playMode === 'p2p' && !uiState.p2pIsHost) return;
      if (!resetConfirmPending) {
        resetConfirmPending = true;
        resetBtn.classList.add('danger-confirm');
        resetBtn.textContent = t('confirmReset');
        showToast(t('confirmReset'));
        resetConfirmTimer = setTimeout(clearResetConfirm, 4000);
        return;
      }
      clearResetConfirm();
      if (uiState.playMode === 'solo') uiState.scoresSolo = { net: 0, hands: 0, wins: 0 };
      else uiState.scoresMulti = { net: 0, hands: 0, wins: 0 };
      if (state) {
        const startChips = uiState.rules.buyInBB * uiState.rules.bb;
        for (const p of state.players) { p.stack = startChips; p.buyIn = startChips; p.handsWon = 0; p.handsPlayed = 0; }
      }
      persist();
      showToast(t('scoreResetDone'));
      renderAll();
    };

    // Tabs (Desktop Side + Mobile Bottom)
    document.querySelectorAll('.side-tab-btn').forEach(btn => {
      btn.onclick = () => {
        uiState.sideTab = btn.dataset.sideTarget;
        document.getElementById('paneSide').dataset.sideTab = uiState.sideTab;
        document.querySelectorAll('.side-tab-btn').forEach(b => {
          const act = b === btn;
          b.classList.toggle('active', act);
          b.setAttribute('aria-selected', act ? 'true' : 'false');
        });
      };
    });
    document.querySelectorAll('.tab-btn').forEach(btn => {
      btn.onclick = () => {
        uiState.mobileTab = btn.dataset.tabTarget;
        document.querySelector('.workspace').dataset.tab = uiState.mobileTab;
        document.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b === btn));
      };
    });

    // Pass-and-Play Curtain
    document.getElementById('curtainRevealBtn').onclick = () => {
      uiState.curtainSeat = -1;
      renderAll();
    };

    // Dialog close buttons
    document.querySelectorAll('[data-close]').forEach(btn => {
      btn.onclick = () => document.getElementById(btn.dataset.close)?.close();
    });

    // Help, Puzzle Controls & Desktop Keyboard Shortcuts
    document.getElementById('help').onclick = () => document.getElementById('helpDialog').showModal();
    document.getElementById('puzzleHintBtn').onclick = () => {
      if (uiState.activePuzzle) {
        const tip = t(uiState.activePuzzle.tipKey);
        uiState.puzzleFeedback = { ok: false, text: tip };
        showToast(tip);
        renderAll();
      }
    };
    document.getElementById('puzzleRetryBtn').onclick = () => {
      if (uiState.activePuzzle) loadPuzzle(uiState.activePuzzle.id);
    };
    document.getElementById('puzzleNextBtn').onclick = () => {
      if (!uiState.activePuzzle) return;
      const idx = Core.PUZZLES.findIndex(p => p.id === uiState.activePuzzle.id);
      const next = Core.PUZZLES[(idx + 1) % Core.PUZZLES.length];
      if (next) loadPuzzle(next.id);
    };
    document.addEventListener('keydown', ev => {
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
      if (ev.key === '?') {
        document.getElementById('helpDialog').showModal();
        return;
      }
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
      if (document.querySelector('dialog[open]')) return;
      if (uiState.curtainSeat >= 0) return;
      if (ev.key === 'Escape' && uiState.showResult && state && state.ended) {
        uiState.showResult = false;
        renderAll();
        return;
      }

      const k = ev.key.toLowerCase();
      if (k === 'f') {
        const b = document.getElementById('foldBtn');
        if (b && !b.disabled && !b.closest('[hidden]')) b.click();
      } else if (k === 'c') {
        const b = document.getElementById('callCheckBtn');
        if (b && !b.disabled && !b.closest('[hidden]')) b.click();
      } else if (k === 'r' || k === 'b') {
        const b = document.getElementById('raiseBetBtn');
        if (b && !b.disabled && !b.closest('[hidden]')) b.click();
      } else if (k === '1') {
        const b = document.getElementById('betThirdBtn');
        if (b && !b.disabled && !b.closest('[hidden]')) b.click();
      } else if (k === '2') {
        const b = document.getElementById('betHalfBtn');
        if (b && !b.disabled && !b.closest('[hidden]')) b.click();
      } else if (k === '3') {
        const b = document.getElementById('betPotBtn');
        if (b && !b.disabled && !b.closest('[hidden]')) b.click();
      } else if (k === '4') {
        const b = document.getElementById('betAllInBtn');
        if (b && !b.disabled && !b.closest('[hidden]')) b.click();
      } else if (k === 'z') {
        handleUndo();
      } else if (ev.key === ' ' && state && state.ended) {
        ev.preventDefault();
        startNewHand({ keepSession: true });
      }
    });

    // Mode Dialog
    let draftMode = uiState.playMode;
    let draftRules = Object.assign({}, uiState.rules);
    const syncModeModal = () => {
      document.querySelectorAll('#modeSegRow .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.mode === draftMode));
      document.getElementById('p2pLobbyBox').hidden = draftMode !== 'p2p';
      document.getElementById('rPlayerCount').value = String(draftRules.playerCount);
      document.getElementById('assistPolicySelect').value = uiState.assistPolicy;
      document.getElementById('rBuyInBB').value = String(draftRules.buyInBB);
      document.getElementById('rBlinds').value = draftRules.sb + '/' + draftRules.bb;
      document.getElementById('rAnteEnabled').checked = Boolean(draftRules.anteEnabled);
      document.getElementById('rTourney').checked = Boolean(draftRules.tourney);
      document.getElementById('rSdFlushFull').checked = draftRules.shortDeckFlushBeatsFull !== false;
      document.getElementById('rSdTripsStr').checked = Boolean(draftRules.shortDeckTripsBeatsStraight);
      document.getElementById('rMuckLosing').checked = draftRules.muckLosing !== false;
      document.querySelectorAll('#presetSegRow .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.preset === draftRules.preset));
      renderSeatConfigBox(draftMode, draftRules.playerCount);
    };
    document.getElementById('modeBtn').onclick = () => {
      draftMode = uiState.playMode;
      draftRules = Object.assign({}, uiState.rules);
      syncModeModal();
      document.getElementById('modeDialog').showModal();
    };
    document.querySelectorAll('#modeSegRow .seg-btn').forEach(b => {
      b.onclick = () => {
        draftMode = b.dataset.mode;
        uiState.seatConfigs = defaultSeatConfigs(draftRules.playerCount, draftMode);
        syncModeModal();
      };
    });
    document.querySelectorAll('#presetSegRow .seg-btn').forEach(b => {
      b.onclick = () => {
        const p = Core.RULE_PRESETS[b.dataset.preset];
        if (p) {
          draftRules = Object.assign({}, p, { playerCount: draftRules.playerCount });
          syncModeModal();
        }
      };
    });
    document.getElementById('rPlayerCount').onchange = ev => {
      draftRules.playerCount = Number(ev.target.value) || 6;
      uiState.seatConfigs = defaultSeatConfigs(draftRules.playerCount, draftMode);
      renderSeatConfigBox(draftMode, draftRules.playerCount);
    };
    document.getElementById('applyModeBtn').onclick = () => {
      const [sb, bb] = document.getElementById('rBlinds').value.split('/').map(Number);
      draftRules.sb = sb || 10;
      draftRules.bb = bb || 20;
      draftRules.buyInBB = Number(document.getElementById('rBuyInBB').value) || 100;
      draftRules.anteEnabled = document.getElementById('rAnteEnabled').checked;
      draftRules.anteAmt = draftRules.anteEnabled ? Math.max(1, Math.floor(draftRules.bb / 2)) : 0;
      draftRules.tourney = document.getElementById('rTourney').checked;
      draftRules.shortDeckFlushBeatsFull = document.getElementById('rSdFlushFull').checked;
      draftRules.shortDeckTripsBeatsStraight = document.getElementById('rSdTripsStr').checked;
      draftRules.muckLosing = document.getElementById('rMuckLosing').checked;
      uiState.rules = Core.normalizeRules(draftRules);
      uiState.playMode = draftMode;
      uiState.assistPolicy = document.getElementById('assistPolicySelect').value;
      persist();
      document.getElementById('modeDialog').close();
      if (draftMode !== 'p2p') stopP2P();
      startNewHand({ keepSession: false });
    };

    // P2P controls
    document.getElementById('createRoomBtn').onclick = () => {
      startP2P({ isHost: true, transport: document.getElementById('p2pTransportSelect').value });
    };
    document.getElementById('joinRoomBtn').onclick = () => {
      const code = document.getElementById('joinRoomInput').value;
      if (!code.trim()) return;
      startP2P({ isHost: false, roomCode: code, role: 'player', transport: document.getElementById('p2pTransportSelect').value });
    };
    document.getElementById('spectateBtn').onclick = () => {
      const code = document.getElementById('joinRoomInput').value;
      if (!code.trim()) return;
      startP2P({ isHost: false, roomCode: code, role: 'spectator', transport: document.getElementById('p2pTransportSelect').value });
    };
    document.getElementById('p2pInviteBtn').onclick = () => {
      document.getElementById('modeDialog').close();
      openShareDialog();
    };
    document.getElementById('leaveToAiBtn').onclick = () => {
      if (p2p && !uiState.p2pIsHost) {
        p2p.sendTo(p2p.hostPeerId, { type: 'mp_key_handover', seat: uiState.mySeat });
      }
      stopP2P();
      uiState.playMode = 'solo';
      startNewHand({ keepSession: false });
    };
    document.getElementById('disconnectBtn').onclick = () => {
      stopP2P();
      uiState.playMode = 'solo';
      startNewHand({ keepSession: false });
    };

    // Appearance sync inside Help Dialog (single source of truth)
    const syncAppear = (felt, fc) => {
      uiState.felt = felt;
      uiState.fourColor = fc;
      document.getElementById('helpFeltSelect').value = felt;
      document.getElementById('helpFourColor').checked = fc;
      persist();
      renderAll();
    };
    document.getElementById('helpFeltSelect').value = uiState.felt;
    document.getElementById('helpFourColor').checked = uiState.fourColor;
    document.getElementById('helpFeltSelect').onchange = e => syncAppear(e.target.value, uiState.fourColor);
    document.getElementById('helpFourColor').onchange = e => syncAppear(uiState.felt, e.target.checked);

    // Record IO Dialog
    document.getElementById('ioBtn').onclick = () => {
      document.getElementById('ioTextarea').value = Core.serializeRecord(state, { hidePrivate: uiState.playMode === 'p2p', viewerSeat: uiState.mySeat });
      document.getElementById('ioStatus').textContent = '';
      document.getElementById('ioDialog').showModal();
    };
    document.getElementById('ioCopyBtn').onclick = async () => {
      try { await navigator.clipboard.writeText(document.getElementById('ioTextarea').value); showToast(t('copied')); }
      catch { document.getElementById('ioTextarea').select(); }
    };
    document.getElementById('ioDownloadBtn').onclick = () => {
      const blob = new Blob([document.getElementById('ioTextarea').value], { type: 'text/plain;charset=utf-8' });
      const a = document.createElement('a');
      const objUrl = URL.createObjectURL(blob);
      a.setAttribute('href', objUrl);
      a.download = `texas-holdem-hand-${state.handNumber}.txt`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(objUrl), 2000);
    };
    document.getElementById('ioImportBtn').onclick = () => {
      try {
        const res = Core.parseRecord(document.getElementById('ioTextarea').value);
        clearAiTimer();
        stopP2P();
        uiState.playMode = 'solo';
        uiState.rules = res.rules;
        state = res.state;
        undoStack = [];
        redoStack = [];
        uiState.showResult = Boolean(state.ended);
        document.getElementById('ioDialog').close();
        showToast(t('ioLoaded', { a: res.appliedActions, t: res.totalActions }));
        syncDraftBetToLegal();
        renderAll();
      } catch (err) {
        document.getElementById('ioStatus').textContent = t('ioError') + ' (' + err.message + ')';
      }
    };

    // Puzzle dialog
    document.getElementById('puzzleBtn').onclick = openPuzzleDialog;

    // Share actions
    document.getElementById('shareCopyLinkBtn').onclick = async () => {
      try { await navigator.clipboard.writeText(document.getElementById('shareUrlInput').value); showToast(t('copied')); }
      catch { document.getElementById('shareUrlInput').select(); }
    };
    document.getElementById('shareCopyRecordBtn').onclick = async () => {
      const txt = Core.serializeRecord(state, { hidePrivate: uiState.playMode === 'p2p', viewerSeat: uiState.mySeat });
      try { await navigator.clipboard.writeText(txt); showToast(t('copied')); } catch { /* ignore */ }
    };
    document.getElementById('shareNativeBtn').onclick = async () => {
      if (!navigator.share) return;
      try { await navigator.share({ title: t('appTitle'), url: document.getElementById('shareUrlInput').value }); } catch { /* cancel */ }
    };

    // Fatal escape buttons (safe replace, never reload)
    document.getElementById('fatalResetBtn').onclick = () => {
      try { localStorage.removeItem(STORE_KEY); } catch { /* ignore */ }
      location.replace(location.href);
    };
    document.getElementById('fatalReloadBtn').onclick = () => location.replace(location.href);
  }

  // ---- URL Deep-Link Bootstrap ----
  function applyInitialParams() {
    const hash = location.hash.startsWith('#') ? location.hash.slice(1) : '';
    const hp = new URLSearchParams(hash);
    if (hp.get('r')) {
      uiState.rules = Core.decodeRulesParam(hp.get('r'));
      uiState.seatConfigs = defaultSeatConfigs(uiState.rules.playerCount, uiState.playMode);
    }
    const pzId = hp.get('puzzle');
    if (pzId && Core.PUZZLES.some(p => p.id === pzId)) {
      loadPuzzle(pzId);
      return true;
    }
    const room = new URLSearchParams(location.search).get('room');
    if (room && window.HoldemP2P) {
      startP2P({ isHost: false, roomCode: room, role: 'player', transport: 'webrtc' });
      return true;
    }
    return false;
  }

  // ---- Public Hook for E2E Verification & Update Safety ----
  window.holdemCanReload = () => !state || state.ended || state.history.length <= 2;
  window.HoldemApp = {
    getState: () => ({
      mode: uiState.playMode,
      room: uiState.p2pRoom,
      handNumber: state ? state.handNumber : 0,
      street: state ? state.street : '',
      turn: state ? state.turn : -1,
      pot: state ? Core.totalPotAmount(state.players) : 0,
      boardCount: state ? state.board.length : 0,
      playerCount: state ? state.players.length : 0,
      holeCount: state && state.players[uiState.mySeat] ? state.players[uiState.mySeat].hole.length : 0,
      draftBet: uiState.draftBet,
      undoCount: undoStack.length,
      redoCount: redoStack.length,
      evalOn: uiState.evalOn,
      curtainSeat: uiState.curtainSeat
    }),
    loadPuzzle,
    startLocalP2P: opts => startP2P(Object.assign({ transport: 'local' }, opts)),
    startPassPlay: (n = 2) => {
      stopP2P();
      uiState.playMode = 'local';
      uiState.rules = Core.normalizeRules(Object.assign({}, uiState.rules, { playerCount: n }));
      uiState.seatConfigs = defaultSeatConfigs(n, 'local');
      startNewHand({ keepSession: false });
    }
  };

  bindEvents();
  if (!applyInitialParams()) startNewHand({ keepSession: false });
  applyLanguage();
})();
