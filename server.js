const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const { WebSocketServer } = require('ws');
const PORT = process.env.PORT || 3000, TOKEN = process.env.BOT_TOKEN || '';
const PUB = path.join(__dirname, 'public'), DB = path.join(__dirname, 'data.json');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };

const server = http.createServer((q, r) => {
  const f = path.join(PUB, q.url === '/' ? 'index.html' : q.url.split('?')[0]);
  if (!f.startsWith(PUB)) { r.writeHead(403); return r.end(); }
  fs.readFile(f, (e, d) => {
    if (e) { r.writeHead(404); return r.end('404'); }
    r.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'text/plain' }); r.end(d);
  });
});

// ---- bank (play-money chips, saved to data.json) ----
let bank = {}; try { bank = JSON.parse(fs.readFileSync(DB)); } catch {}
let saveT; const save = () => { clearTimeout(saveT); saveT = setTimeout(() => fs.writeFile(DB, JSON.stringify(bank), () => {}), 500); };

// ---- Telegram initData check (skipped only when BOT_TOKEN is not set: dev mode) ----
function tgAuth(initData) {
  const p = new URLSearchParams(initData), h = p.get('hash'); p.delete('hash');
  const s = [...p.entries()].map(([k, v]) => k + '=' + v).sort().join('\n');
  const key = crypto.createHmac('sha256', 'WebAppData').update(TOKEN).digest();
  if (TOKEN && crypto.createHmac('sha256', key).update(s).digest('hex') !== h) return null;
  try { const u = JSON.parse(p.get('user')); return { id: 'tg' + u.id, name: u.first_name || 'Player' }; } catch { return null; }
}

// ---- hand evaluation ----
function eval5(c) {
  const r = c.map(x => x % 13 + 2).sort((a, b) => b - a), fl = c.every(x => (x / 13 | 0) === (c[0] / 13 | 0));
  const n = {}; r.forEach(x => n[x] = (n[x] || 0) + 1);
  const g = Object.entries(n).map(([k, v]) => [+k, v]).sort((a, b) => b[1] - a[1] || b[0] - a[0]);
  let st = 0;
  if (g.length === 5) { if (r[0] - r[4] === 4) st = r[0]; else if (r[0] === 14 && r[1] === 5) st = 5; }
  let cat = 0;
  if (st && fl) cat = 8; else if (g[0][1] === 4) cat = 7; else if (g[0][1] === 3 && g[1][1] === 2) cat = 6;
  else if (fl) cat = 5; else if (st) cat = 4; else if (g[0][1] === 3) cat = 3;
  else if (g[0][1] === 2 && g[1][1] === 2) cat = 2; else if (g[0][1] === 2) cat = 1;
  const t = st ? [st] : g.map(x => x[0]);
  let s = cat; for (let i = 0; i < 5; i++) s = s * 15 + (t[i] || 0); return s;
}
function best7(c) {
  let b = 0;
  for (let i = 0; i < 7; i++) for (let j = i + 1; j < 7; j++) b = Math.max(b, eval5(c.filter((_, k) => k !== i && k !== j)));
  return b;
}
const HAND = ['High card', 'Pair', 'Two pair', 'Three of a kind', 'Straight', 'Flush', 'Full house', 'Four of a kind', 'Straight flush'];

// ---- tables ----
const N = 6, BUYIN = 1000, TURN_MS = 25000;
const tables = [['Rookie', 10], ['Regular', 50], ['High roller', 200]].map(([name, bb], i) => ({
  id: i, name, bb, sb: bb / 2, seats: Array(N).fill(null), board: [], deck: [], dealer: -1, turn: -1, stage: 'wait', cur: 0, minRaise: bb, result: null, deadline: 0
}));
const clients = new Map(); // ws -> {id,name,table}

const live = t => t.seats.filter(p => p && p.inHand && !p.folded);
const canAct = t => live(t).filter(p => !p.allin);
const nextSeat = (t, i, f) => { for (let k = 1; k <= N; k++) { const j = (i + k) % N, p = t.seats[j]; if (p && f(p)) return j; } return -1; };
const potOf = t => t.seats.reduce((s, p) => s + (p ? p.total : 0), 0);

function put(p, amt) { amt = Math.min(amt, p.stack); p.stack -= amt; p.bet += amt; p.total += amt; if (!p.stack) p.allin = true; }

function startHand(t) {
  clearTimeout(t.timer);
  t.seats.forEach((p, i) => { if (p && p.stack < t.bb) { bank[p.id] = (bank[p.id] || 0) + p.stack; save(); t.seats[i] = null; } });
  const ps = t.seats.filter(Boolean);
  if (ps.length < 2) { t.stage = 'wait'; t.turn = -1; t.result = null; t.board = []; return broadcast(t); }
  t.deck = [...Array(52).keys()].sort(() => crypto.randomInt(2) - 0.5);
  for (let i = t.deck.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1);[t.deck[i], t.deck[j]] = [t.deck[j], t.deck[i]]; }
  t.board = []; t.result = null; t.stage = 'pre';
  t.seats.forEach(p => { if (p) Object.assign(p, { inHand: true, folded: false, allin: false, acted: false, bet: 0, total: 0, cards: [t.deck.pop(), t.deck.pop()] }); });
  t.dealer = nextSeat(t, t.dealer, () => true);
  const heads = ps.length === 2;
  const sb = heads ? t.dealer : nextSeat(t, t.dealer, () => true), bb = nextSeat(t, sb, () => true);
  put(t.seats[sb], t.sb); put(t.seats[bb], t.bb);
  t.cur = t.bb; t.minRaise = t.bb;
  setTurn(t, nextSeat(t, bb, p => !p.allin));
}
function setTurn(t, i) {
  t.turn = i; t.deadline = Date.now() + TURN_MS; clearTimeout(t.timer);
  t.timer = setTimeout(() => { const p = t.seats[t.turn]; if (p) act(t, t.turn, p.bet < t.cur ? 'fold' : 'call'); }, TURN_MS + 300);
  broadcast(t);
}
function act(t, i, a, amt) {
  const p = t.seats[i]; if (!p || t.turn !== i) return;
  const toCall = t.cur - p.bet;
  if (a === 'fold') p.folded = true;
  else if (a === 'call') put(p, toCall);
  else if (a === 'raise') {
    const max = p.bet + p.stack; let to = Math.min(Math.floor(+amt) || 0, max);
    if (to < t.cur + t.minRaise && to < max) return;
    if (to <= t.cur) return act(t, i, 'call');
    t.minRaise = Math.max(t.minRaise, to - t.cur); t.cur = to; put(p, to - p.bet);
    t.seats.forEach(q => { if (q && q !== p && q.inHand && !q.folded && !q.allin) q.acted = false; });
  } else return;
  p.acted = true; advance(t, i);
}
function advance(t, i) {
  const lv = live(t);
  if (lv.length === 1) return payout(t);
  const ca = canAct(t);
  const done = ca.length === 0 || ca.every(p => p.acted && p.bet === t.cur) || (ca.length === 1 && ca[0].bet >= t.cur && lv.every(p => p.allin || p === ca[0]));
  if (!done) return setTurn(t, nextSeat(t, i, p => p.inHand && !p.folded && !p.allin));
  t.seats.forEach(p => { if (p) { p.bet = 0; p.acted = false; } });
  t.cur = 0; t.minRaise = t.bb;
  while (true) {
    if (t.board.length === 5) return payout(t);
    t.board.push(...Array(t.board.length ? 1 : 3).fill().map(() => t.deck.pop()));
    t.stage = ['pre', 'pre', 'pre', 'flop', 'turn', 'river'][t.board.length];
    if (canAct(t).length > 1) break;
  }
  setTurn(t, nextSeat(t, t.dealer, p => p.inHand && !p.folded && !p.allin));
}
function payout(t) {
  clearTimeout(t.timer);
  const all = t.seats.filter(p => p && p.total > 0), won = {};
  const showdown = live(t).length > 1;
  if (showdown) live(t).forEach(p => p.score = best7([...p.cards, ...t.board]));
  const levels = [...new Set(all.map(p => p.total))].sort((a, b) => a - b); let prev = 0;
  for (const L of levels) {
    const pot = all.reduce((s, p) => s + Math.min(p.total, L) - Math.min(p.total, prev), 0); prev = L;
    const el = all.filter(p => !p.folded && p.total >= L);
    if (!el.length) { const o = all.find(p => p.total === L); o.stack += pot; continue; }
    const top = showdown ? Math.max(...el.map(p => p.score)) : 0, w = showdown ? el.filter(p => p.score === top) : el;
    const share = Math.floor(pot / w.length);
    w.forEach((p, k) => { const x = share + (k === 0 ? pot - share * w.length : 0); p.stack += x; won[p.id] = (won[p.id] || 0) + x; });
  }
  t.result = Object.entries(won).map(([id, amount]) => {
    const p = all.find(q => q.id === id); return { seat: t.seats.indexOf(p), name: p.name, amount, hand: showdown ? HAND[Math.floor(p.score / 15 ** 5)] : null };
  });
  t.stage = 'showdown'; t.showdown = showdown; t.turn = -1; broadcast(t);
  t.timer = setTimeout(() => startHand(t), 6000);
}

// ---- networking ----
function view(t, me) {
  return {
    t: 'state', id: t.id, name: t.name, stage: t.stage, board: t.board, pot: potOf(t), cur: t.cur, minRaise: t.minRaise, bb: t.bb,
    dealer: t.dealer, turn: t.turn, deadline: t.deadline, result: t.result, me,
    seats: t.seats.map((p, i) => p && {
      name: p.name, stack: p.stack, bet: p.bet, folded: p.folded, allin: p.allin, inHand: p.inHand,
      cards: !p.inHand ? null : (i === me || (t.stage === 'showdown' && t.showdown && !p.folded)) ? p.cards : [-1, -1]
    })
  };
}
const send = (ws, o) => ws.readyState === 1 && ws.send(JSON.stringify(o));
function broadcast(t) {
  for (const [ws, c] of clients) if (c.table === t.id) send(ws, view(t, t.seats.findIndex(p => p && p.id === c.id)));
}
function lobby(ws) {
  const c = clients.get(ws);
  send(ws, { t: 'lobby', bank: bank[c.id] || 0, tables: tables.map(t => ({ id: t.id, name: t.name, bb: t.bb, players: t.seats.filter(Boolean).length, max: N })) });
}
function leave(ws) {
  const c = clients.get(ws); if (!c || c.table == null) return;
  const t = tables[c.table], i = t.seats.findIndex(p => p && p.id === c.id); c.table = null;
  if (i >= 0) {
    const p = t.seats[i];
    if (p.inHand && t.stage !== 'showdown' && t.stage !== 'wait') { p.folded = true; if (t.turn === i) advance(t, i); else if (live(t).length === 1) payout(t); }
    bank[c.id] = (bank[c.id] || 0) + p.stack; save();
    if (t.stage === 'showdown' || t.stage === 'wait') t.seats[i] = null; else p.stack = 0, p.left = true;
    t.seats = t.seats.map(q => q && q.left && !q.inHand ? null : q); broadcast(t);
  }
}

const wss = new WebSocketServer({ server });
wss.on('connection', ws => {
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m.t === 'auth') {
      const u = m.initData ? tgAuth(m.initData) : { id: 'w' + String(m.guest).replace(/\W/g, '').slice(0, 24), name: String(m.name || 'Guest').slice(0, 16) };
      if (!u) return send(ws, { t: 'error', msg: 'auth' });
      clients.set(ws, { ...u, table: null });
      if (bank[u.id] === undefined || bank[u.id] < t_min()) { bank[u.id] = 10000; save(); }
      return lobby(ws);
    }
    const c = clients.get(ws); if (!c) return;
    if (m.t === 'join' && c.table == null) {
      const t = tables[m.table]; if (!t) return;
      const i = t.seats.indexOf(null); if (i < 0) return send(ws, { t: 'error', msg: 'Table full' });
      const buy = Math.min(BUYIN, bank[c.id] || 0); if (buy < t.bb * 10) return send(ws, { t: 'error', msg: 'Not enough chips' });
      bank[c.id] -= buy; save(); c.table = t.id;
      t.seats[i] = { id: c.id, name: c.name, stack: buy, bet: 0, total: 0, cards: [], inHand: false, folded: false, allin: false, acted: false };
      if (t.stage === 'wait' && t.seats.filter(Boolean).length >= 2) startHand(t); else broadcast(t);
    } else if (m.t === 'leave') { leave(ws); lobby(ws); }
    else if (m.t === 'act' && c.table != null) { const t = tables[c.table]; act(t, t.seats.findIndex(p => p && p.id === c.id), m.a, m.amt); }
  });
  ws.on('close', () => { leave(ws); clients.delete(ws); });
});
function t_min() { return 100; } // players below 100 chips get a free refill to 10,000

server.listen(PORT, () => console.log('Poker on :' + PORT));
if (TOKEN && process.env.WEBAPP_URL) require('./bot');
