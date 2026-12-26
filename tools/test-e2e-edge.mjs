// Gate 6b: Real Headless Edge CDP Dual-Viewport & Dual-Tab P2P E2E Verification (Texas Hold'em)
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, join } from 'node:path';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAllowedPreviewFile } from './preview.mjs';

const EDGE_PATHS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
];
const BROWSER = EDGE_PATHS.find(p => existsSync(p));
if (!BROWSER) throw new Error('No Chromium/Edge binary found for E2E.');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml'
};

function startStaticServer(rootDir) {
  const server = createServer(async (req, res) => {
    const p = new URL(req.url, 'http://127.0.0.1').pathname;
    const file = p === '/' ? 'index.html' : p.slice(1);
    if (isAllowedPreviewFile(file)) {
      try {
        const data = await readFile(join(rootDir, file));
        res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(data);
        return;
      } catch { /* fallthrough */ }
    }
    res.writeHead(404).end();
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r({ server, url: `http://127.0.0.1:${server.address().port}/` })));
}

class CDPClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.ready = new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true });
      this.ws.addEventListener('error', rej, { once: true });
    });
    this.ws.addEventListener('message', ev => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { res, rej } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message));
        else res(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error('Eval error: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result?.value;
  }
  close() { try { this.ws.close(); } catch { /* ignore */ } }
}

const wait = ms => new Promise(r => setTimeout(r, ms));
const rootDir = resolve('.');
const { server, url } = await startStaticServer(rootDir);
const userData = mkdtempSync(join(tmpdir(), 'txh-edge-'));
const debugPort = 9300 + Math.floor(Math.random() * 400);
const proc = spawn(BROWSER, [
  '--headless=new', '--disable-gpu', '--no-sandbox',
  `--remote-debugging-port=${debugPort}`,
  `--user-data-dir=${userData}`,
  'about:blank'
], { stdio: 'ignore' });

async function getJSON(u) {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(u); if (r.ok) return r.json(); } catch { /* retry */ }
    await wait(150);
  }
  throw new Error('CDP endpoint timeout: ' + u);
}

async function openTab(targetUrl) {
  const res = await fetch(`http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(targetUrl)}`, { method: 'PUT' });
  const info = await res.json();
  const c = new CDPClient(info.webSocketDebuggerUrl);
  await c.ready;
  await c.send('Runtime.enable');
  await c.send('Page.enable');
  return { client: c, id: info.id };
}

try {
  await getJSON(`http://127.0.0.1:${debugPort}/json/version`);
  const errors = [];
  const watchErrors = (client, label) => {
    client.ws.addEventListener('message', ev => {
      const m = JSON.parse(ev.data);
      if (m.method === 'Runtime.exceptionThrown') errors.push(`[${label}] exception: ${m.params?.exceptionDetails?.text}`);
      if (m.method === 'Runtime.consoleAPICalled' && m.params?.type === 'error') errors.push(`[${label}] console.error: ${JSON.stringify(m.params.args)}`);
    });
  };

  // ---- 1. Desktop 1280x800 dual-pane (6-Max default) ----
  const desk = await openTab(url + '?lang=zh-TW');
  watchErrors(desk.client, 'desktop');
  await desk.client.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await wait(700);

  const dInfo = await desk.client.eval(`(() => {
    const tableR = document.getElementById('tableFelt')?.getBoundingClientRect();
    const topR = document.querySelector('.topbar')?.getBoundingClientRect();
    const sideR = document.getElementById('paneSide')?.getBoundingClientRect();
    const boardSvg = document.querySelector('#boardCards .board-slot')?.getBoundingClientRect();
    const heroSvg = document.querySelector('#heroHole svg.pcard-svg')?.getBoundingClientRect();
    const hitOk = id => {
      const el = document.getElementById(id);
      if (!el || el.hidden || el.disabled) return true;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return false;
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return Boolean(hit && (hit === el || el.contains(hit)));
    };
    return {
      lang: document.documentElement.lang,
      version: document.getElementById('version')?.textContent,
      overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
      hasSide: getComputedStyle(document.querySelector('.pane-side')).display !== 'none',
      mobileTabsHidden: getComputedStyle(document.querySelector('.mobile-tabs')).display === 'none',
      tableTopAligned: tableR && topR ? Math.abs(tableR.top - topR.top) <= 2 : false,
      topbarInRightCol: tableR && topR && sideR ? (topR.left >= tableR.right - 1 && Math.abs(topR.left - sideR.left) <= 4) : false,
      tableHeight: tableR ? Math.round(tableR.height) : 0,
      boardCardW: boardSvg ? Math.round(boardSvg.width) : 0,
      heroCardW: heroSvg ? Math.round(heroSvg.width) : 0,
      opponents: document.querySelectorAll('#seatsLayer .seat-node').length,
      heroSvg: document.querySelectorAll('#heroHole svg.pcard-svg').length,
      selfInfo: document.getElementById('selfInfo')?.textContent || '',
      sbText: document.getElementById('scoreboardGrid')?.textContent || '',
      undoText: document.getElementById('undoBtn')?.textContent,
      fwdText: document.getElementById('redoBtn')?.textContent,
      evalPillTag: document.getElementById('evalStatusTag')?.tagName,
      moreAppsHref: document.getElementById('moreAppsLink')?.href,
      hitPass: ['foldBtn', 'callCheckBtn', 'raiseBetBtn', 'evalToggleBtn', 'newHandBtn', 'modeBtn', 'shareBtn', 'help'].every(hitOk)
    };
  })()`);
  assert.equal(dInfo.lang, 'zh-TW');
  assert.match(dInfo.version, /^v\d{3,} by TaiOne$/);
  assert.equal(dInfo.overflow, false, 'Desktop horizontal overflow!');
  assert.equal(dInfo.hasSide, true);
  assert.equal(dInfo.mobileTabsHidden, true);
  assert.equal(dInfo.tableTopAligned, true, 'Desktop left table must align to top of viewport beside sidebar topbar');
  assert.equal(dInfo.topbarInRightCol, true, 'Desktop .topbar must be tucked into right sidebar column');
  assert.ok(dInfo.tableHeight >= 720, `Desktop table must fill full height, got ${dInfo.tableHeight}px`);
  assert.ok(dInfo.boardCardW >= 64 && dInfo.heroCardW >= 72, `Desktop cards should scale responsively, got board=${dInfo.boardCardW}, hero=${dInfo.heroCardW}`);
  assert.equal(dInfo.opponents, 5, 'Default 6-Max table shows 5 opponents around oval');
  assert.equal(dInfo.heroSvg, 2, 'Hero receives 2 hole cards');
  assert.match(dInfo.selfInfo, /你/, 'Self info must mark hero');
  assert.match(dInfo.selfInfo, /(BTN|SB|BB|UTG|HJ|CO)/, 'Self info must mark table position');
  assert.match(dInfo.sbText, /(BTN|SB|BB|UTG|HJ|CO)（你）/, 'Scoreboard must consistently show player position + (你)');
  assert.match(dInfo.undoText, /悔棋/);
  assert.match(dInfo.fwdText, /前進/);
  assert.doesNotMatch(dInfo.fwdText, /重做/);
  assert.equal(dInfo.evalPillTag, 'BUTTON', '#evalStatusTag must be a real <button>, not a false-affordance <span>');
  assert.equal(dInfo.hitPass, true, 'All visible desktop buttons must pass elementFromPoint hit-test');
  assert.equal(dInfo.moreAppsHref, 'https://peterkuo.github.io/webApps/');

  // Load puzzle p1-pot-odds-flush, switch to Eval tab, and click #evalStatusTag directly to toggle ON/OFF/ON
  await desk.client.eval(`window.HoldemApp.loadPuzzle('p1-pot-odds-flush')`);
  await wait(200);
  await desk.client.eval(`document.getElementById('sideTabEval').click()`);
  await wait(120);
  const pillOff = await desk.client.eval(`({
    txt: document.getElementById('evalStatusTag').textContent,
    pressed: document.getElementById('evalStatusTag').getAttribute('aria-pressed'),
    hit: (() => {
      const el = document.getElementById('evalStatusTag');
      const r = el.getBoundingClientRect();
      const h = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return h === el;
    })()
  })`);
  assert.equal(pillOff.txt, '關閉');
  assert.equal(pillOff.pressed, 'false');
  assert.equal(pillOff.hit, true, '#evalStatusTag must pass hit-test');
  await desk.client.eval(`document.getElementById('evalStatusTag').click()`);
  await wait(250);
  const pillOn = await desk.client.eval(`({
    txt: document.getElementById('evalStatusTag').textContent,
    pressed: document.getElementById('evalStatusTag').getAttribute('aria-pressed'),
    evalOn: window.HoldemApp.getState().evalOn,
    body: document.getElementById('evalBody').textContent
  })`);
  assert.equal(pillOn.txt, '開啟');
  assert.equal(pillOn.pressed, 'true');
  assert.equal(pillOn.evalOn, true);
  assert.match(pillOn.body, /%/, 'Eval panel must show Equity % / Pot Odds %');
  await desk.client.eval(`document.getElementById('evalStatusTag').click()`);
  await wait(150);
  assert.equal(await desk.client.eval(`window.HoldemApp.getState().evalOn`), false, 'Clicking #evalStatusTag again must toggle OFF');
  await desk.client.eval(`document.getElementById('evalStatusTag').click()`);
  await wait(150);
  assert.equal(await desk.client.eval(`window.HoldemApp.getState().evalOn`), true);

  // Result overlay × close button check (Fold ends Heads-Up puzzle immediately)
  await desk.client.eval(`document.getElementById('foldBtn').click()`);
  await wait(200);
  const resOverlay = await desk.client.eval(`(() => {
    const ov = document.getElementById('handResult');
    const closeBtn = document.getElementById('resultCloseBtn');
    const r = closeBtn?.getBoundingClientRect();
    const hit = r ? document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) : null;
    return {
      visible: ov && !ov.hidden,
      closeHit: Boolean(closeBtn && hit === closeBtn),
      winnersTxt: document.getElementById('resultWinners')?.textContent || '',
      logTxt: document.getElementById('actionLog')?.textContent || ''
    };
  })()`);
  assert.equal(resOverlay.visible, true, 'Hand result overlay must appear after Heads-Up fold');
  assert.equal(resOverlay.closeHit, true, '#resultCloseBtn must pass hit-test');
  assert.match(resOverlay.winnersTxt, /(BTN\/SB|BTN|SB|BB)/, 'Result winners must show table position');
  assert.match(resOverlay.logTxt, /(BTN\/SB|BTN|SB|BB)（你）/, 'Action log must show hero position + (你)');
  await desk.client.eval(`document.getElementById('resultCloseBtn').click()`);
  await wait(150);
  assert.equal(await desk.client.eval(`document.getElementById('handResult').hidden && !document.getElementById('reviewActionRow').hidden`), true, 'Clicking × must dismiss result overlay and reveal review actions');
  await desk.client.eval(`window.HoldemApp.loadPuzzle('p1-pot-odds-flush')`);
  await wait(150);

  // Share dialog QR <svg> check
  await desk.client.eval(`document.getElementById('shareBtn').click()`);
  await wait(200);
  const qrCheck = await desk.client.eval(`(() => {
    const svg = document.querySelector('#shareQrBox svg');
    if (!svg) return { ok: false };
    const r = svg.getBoundingClientRect();
    return { ok: r.width >= 100 && r.height >= 100 && !!svg.querySelector('path'), w: r.width, h: r.height };
  })()`);
  assert.equal(qrCheck.ok, true, 'QR <svg> must render visibly');
  await desk.client.eval(`document.getElementById('shareDialog').close()`);

  // Call action -> Undo -> Forward symmetry
  await desk.client.eval(`document.getElementById('callCheckBtn').click()`);
  await wait(250);
  assert.ok((await desk.client.eval(`window.HoldemApp.getState().undoCount`)) >= 1);
  await desk.client.eval(`document.getElementById('undoBtn').click()`);
  await wait(150);
  assert.ok((await desk.client.eval(`window.HoldemApp.getState().redoCount`)) >= 1);
  await desk.client.eval(`document.getElementById('redoBtn').click()`);
  await wait(150);

  // Record Export -> Paste Import roundtrip (#ioDialog)
  await desk.client.eval(`document.getElementById('ioBtn').click()`);
  await wait(150);
  const recTxt = await desk.client.eval(`document.getElementById('ioTextarea').value`);
  assert.match(recTxt, /^HOLDEM-RECORD v1/);
  await desk.client.eval(`document.getElementById('ioImportBtn').click()`);
  await wait(200);
  assert.equal(await desk.client.eval(`document.getElementById('ioDialog').open`), false);

  // Pass & Play anti-peek curtain check
  await desk.client.eval(`window.HoldemApp.startPassPlay(2)`);
  await wait(200);
  const curtainVisible = await desk.client.eval(`!document.getElementById('passCurtain').hidden`);
  assert.equal(curtainVisible, true, 'Pass & Play must show anti-peek curtain before revealing hole cards');
  await desk.client.eval(`document.getElementById('curtainRevealBtn').click()`);
  await wait(120);
  assert.equal(await desk.client.eval(`document.getElementById('passCurtain').hidden`), true);

  // ---- 2. Mobile 390x844 full-viewport + 3 tabs keep draftBet + 0px overflow ----
  const mob = await openTab(url + '?lang=zh-TW');
  watchErrors(mob.client, 'mobile');
  await mob.client.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await wait(600);
  await mob.client.eval(`window.HoldemApp.loadPuzzle('p1-pot-odds-flush')`);
  await wait(200);
  const mOv0 = await mob.client.eval(`document.documentElement.scrollWidth - window.innerWidth`);
  assert.ok(mOv0 <= 0, `Mobile table overflow: ${mOv0}px`);

  // Verify Top-3 mobile remediation: quick bar visible & 44px tap targets + localized action strings
  const mChecks = await mob.client.eval(`(() => {
    const qBar = document.querySelector('.mobile-quick-bar');
    const qBarVis = qBar && getComputedStyle(qBar).display !== 'none';
    const minH = id => {
      const el = document.getElementById(id);
      return el ? Math.round(el.getBoundingClientRect().height) : 0;
    };
    const logText = document.getElementById('actionLog')?.textContent || '';
    const hasRawEng = /\\b(postSB|postBB|uncalled|allin)\\b/.test(logText);
    return {
      qBarVis,
      mMode: minH('mModeBtn'),
      mUndo: minH('mUndoBtn'),
      mEval: minH('mEvalBtn'),
      qBtn: minH('betHalfBtn'),
      actBtn: minH('raiseBetBtn'),
      tabBtn: minH('tabTable'),
      shareBtn: minH('shareBtn'),
      hasRawEng
    };
  })()`);
  assert.equal(mChecks.qBarVis, true, 'Mobile quick bar must be visible on Table tab');
  for (const k of ['mMode', 'mUndo', 'mEval', 'qBtn', 'actBtn', 'tabBtn', 'shareBtn']) {
    assert.ok(mChecks[k] >= 44, `Mobile tap target ${k} must be >= 44px, got ${mChecks[k]}px`);
  }
  assert.equal(mChecks.hasRawEng, false, 'Action log must not leak raw English action tokens in zh-TW');

  await mob.client.eval(`document.getElementById('betPotBtn').click()`);
  await wait(120);
  const betBefore = await mob.client.eval(`window.HoldemApp.getState().draftBet`);
  for (const tabId of ['tabRecord', 'tabEval', 'tabTable']) {
    await mob.client.eval(`document.getElementById('${tabId}').click()`);
    await wait(120);
    const ov = await mob.client.eval(`document.documentElement.scrollWidth - window.innerWidth`);
    assert.ok(ov <= 0, `Mobile ${tabId} overflow: ${ov}px`);
    if (tabId === 'tabEval') {
      const mPillH = await mob.client.eval(`Math.round(document.getElementById('evalStatusTag').getBoundingClientRect().height)`);
      assert.ok(mPillH >= 44, `Mobile #evalStatusTag must be >= 44px, got ${mPillH}px`);
    }
  }
  const betAfter = await mob.client.eval(`window.HoldemApp.getState().draftBet`);
  assert.equal(betAfter, betBefore, 'Switching mobile 3 tabs must preserve draft bet!');

  // Extreme locale overflow check (de & ar RTL) on desktop 1280x800 and mobile 390x844
  for (const [loc, w, h, isMob] of [['de', 1280, 800, false], ['ar', 1280, 800, false], ['de', 390, 844, true], ['ar', 390, 844, true]]) {
    const lt = await openTab(url + '?lang=' + loc);
    watchErrors(lt.client, `${loc}-${w}x${h}`);
    await lt.client.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: isMob });
    await wait(350);
    const lOv = await lt.client.eval(`document.documentElement.scrollWidth - window.innerWidth`);
    assert.ok(lOv <= 0, `Locale ${loc} (${w}x${h}) overflow: ${lOv}px`);
    lt.client.close();
  }

  // ---- 3. Dual-window same-browser P2P (Host + Guest Mental Poker SRA!) ----
  const host = await openTab(url + '?lang=en');
  const guest = await openTab(url + '?lang=en');
  watchErrors(host.client, 'p2p-host');
  watchErrors(guest.client, 'p2p-guest');
  await wait(400);
  await host.client.eval(`window.HoldemApp.startLocalP2P({ isHost: true, roomCode: 'TX99', role: 'player' })`);
  await wait(450);
  await guest.client.eval(`window.HoldemApp.startLocalP2P({ isHost: false, roomCode: 'TX99', role: 'player' })`);
  await wait(550);
  const p2pH = await host.client.eval(`window.HoldemApp.getState()`);
  const p2pG = await guest.client.eval(`window.HoldemApp.getState()`);
  assert.equal(p2pH.room, 'TX99');
  assert.equal(p2pG.room, 'TX99');
  assert.equal(p2pG.playerCount, 6);
  assert.equal(p2pG.holeCount, 2, 'P2P guest must receive 2 private hole cards');

  // ---- 4. Standalone offline.html (file://) smoke ----
  const offlineUrl = 'file:///' + join(rootDir, 'offline.html').replaceAll('\\', '/');
  const off = await openTab(offlineUrl);
  watchErrors(off.client, 'offline');
  await wait(450);
  assert.equal(await off.client.eval(`document.querySelectorAll('#heroHole svg.pcard-svg').length`), 2);

  assert.equal(errors.length, 0, 'Browser errors:\n' + errors.join('\n'));
  console.log(`PASS e2e-edge: desktop(1280x800, topbar-right, tableH=${dInfo.tableHeight}, board=${dInfo.boardCardW}px, hero=${dInfo.heroCardW}px)=0px, mobile(390x844)=${mOv0}px, de/ar-rtl=0px, eval-toggle-btn=OK, result-x=OK, seat-pos-labels=OK, 3-tabs-keep-bet=OK, curtain=OK, qr-svg=${qrCheck.w}x${qrCheck.h}, undo/fwd/io=OK, p2p-dual-tab=OK, offline-file=OK, errors=0`);
  desk.client.close(); mob.client.close(); host.client.close(); guest.client.close(); off.client.close();
} catch (err) {
  console.error('FAIL e2e-edge:', err?.stack || err);
  process.exitCode = 1;
} finally {
  try { proc.kill('SIGKILL'); } catch { /* ignore */ }
  server.close();
  await wait(250);
  try { rmSync(userData, { recursive: true, force: true }); } catch { /* ignore */ }
  process.exit(process.exitCode || 0);
}
