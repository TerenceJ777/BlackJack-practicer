'use strict';

/* =========================================================================
   Multiplayer: lobby, connections, and showing the shared table
   The host's browser runs a Table (table.js). Everyone else connects straight
   to it over WebRTC. PeerJS's public server is only used to find the host by
   table code; the game itself doesn't go through it.

   Each player's page copies what the host sends into `state` and `money`, so
   grading, tips, the count and the chart work as they do in solo play.
   ========================================================================= */
const MP_VERSION = 2; // raise when messages change, so old pages are told to refresh
const PEER_PREFIX = 'bj-trainer-';
// Browsers that can't reach each other directly go through this relay (free account at metered.ca).
// Any page visitor can read this login, so it must only ever be a relay credential, never the account's secret key.
const RELAY = { username: '45cfcead6714ca2b8dd266dc', credential: 'dySIlnbnhv7eX+21' };
const PEER_OPTIONS = {
  config: {
    iceServers: [
      { urls: 'stun:stun.relay.metered.ca:80' },
      { urls: 'turn:na.relay.metered.ca:80', ...RELAY },
      { urls: 'turn:na.relay.metered.ca:80?transport=tcp', ...RELAY },
      { urls: 'turns:na.relay.metered.ca:443?transport=tcp', ...RELAY }, // looks like normal HTTPS, for strict networks
    ],
  },
};
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O or 1/I/L
const CODE_LENGTH = 5;
const HOST = 'host';
const PING_EVERY = 4000;
const SILENT_AFTER = 16000; // no word for this long = connection lost
const CONNECT_WITHIN = 15000;
const REJOIN_TRIES = 8;

const NAME_KEY = 'bjTrainer.name';
const SEAT_KEY = 'bjTrainer.seat'; // per tab: lets a refreshed page take its seat back

const randomText = (chars, n) => [...crypto.getRandomValues(new Uint32Array(n))].map((x) => chars[x % chars.length]).join('');

/* =========================================================================
   Checking what arrives. It comes from another person's browser and ends up
   in the page, so only known values get through.
   ========================================================================= */
const RESULT_TEXTS = ['Blackjack!', 'Win', 'Lose', 'Push', 'Bust', 'Surrendered', 'Dealer BJ'];
const VIEW_PHASES = ['betting', 'dealing', 'insurance', 'checking', 'player', 'dealer'];
const toNum = (v, lo = 0, hi = 1e12) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : 0);
const toInt = (v, lo, hi) => Math.round(toNum(v, lo, hi));
const toList = (v, max) => (Array.isArray(v) ? v.slice(0, max) : []);
const toName = (v) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, 20);

function readRules(r = {}) {
  return {
    decks: toInt(r.decks, 1, 8) || 6,
    penetration: toInt(r.penetration, 50, 90) || 75,
    das: !!r.das,
    surrender: !!r.surrender,
    h17: !!r.h17,
    insurance: !!r.insurance,
    chips: !!r.chips,
    chipSet: CHIP_SETS.some((s) => s.id === r.chipSet) ? r.chipSet : DEFAULT_SETTINGS.chipSet,
    chipBank: Number.isFinite(r.chipBank) ? toInt(r.chipBank, 0, 1e9) : null,
  };
}

const readCard = (c) => ({
  rank: RANKS.includes(c?.rank) ? c.rank : '?',
  suit: SUITS.includes(c?.suit) ? c.suit : '',
  id: toInt(c?.id, -1),
});
const readHand = (h) => ({
  cards: toList(h?.cards, 22).map(readCard),
  bet: toNum(h?.bet, 0, 2),
  isSplit: !!h?.isSplit, splitAces: !!h?.splitAces, doubled: !!h?.doubled, surrendered: !!h?.surrendered, done: !!h?.done,
  result: ['win', 'lose', 'push'].includes(h?.result) ? h.result : null,
  resultText: RESULT_TEXTS.includes(h?.resultText) ? h.resultText : '',
});
const readSeat = (s) => ({
  num: toInt(s?.num), name: toName(s?.name) || 'Player', online: !!s?.online, ready: !!s?.ready,
  bank: toInt(s?.bank), buyIn: toInt(s?.buyIn), playing: !!s?.playing, bet: toInt(s?.bet),
  insured: typeof s?.insured === 'boolean' ? s.insured : null, insurance: toNum(s?.insurance, 0, 1),
  units: toNum(s?.units, -100, 100), won: toInt(s?.won, -1e12),
  hands: toList(s?.hands, 4).map(readHand),
});
const readView = (v) => ({
  nak: !!v.nak,
  you: toInt(v.you),
  phase: VIEW_PHASES.includes(v.phase) ? v.phase : 'betting',
  round: toInt(v.round), settled: toInt(v.settled), turnId: toInt(v.turnId),
  turn: v.turn ? { num: toInt(v.turn.num), hand: toInt(v.turn.hand, 0, 3) } : null,
  msLeft: Number.isFinite(v.msLeft) ? toNum(v.msLeft, 0, 600000) : null,
  cardsLeft: toInt(v.cardsLeft, 0, 416), shoeTotal: toInt(v.shoeTotal, 0, 416), rc: toInt(v.rc, -416, 416),
  holeHidden: !!v.holeHidden,
  dealer: toList(v.dealer, 22).map(readCard),
  notice: { id: toInt(v.notice?.id), text: String(v.notice?.text ?? '').slice(0, 120) },
  seats: toList(v.seats, MAX_SEATS).map(readSeat),
});

/* =========================================================================
   Sitting down and getting up
   ========================================================================= */
// link = { code, host, rules, send, close }
function enterTable(link) {
  const fb = $('feedback');
  const solo = {
    state: { ...state }, money,
    rules: Object.fromEntries(TABLE_RULES.map((k) => [k, settings[k]])),
    feedback: [fb.className, fb.innerHTML],
  };
  save(); // the solo game, before the table's rules take over
  mp = {
    ...link, solo,
    view: null,
    ready: false, // bet is in, waiting for the deal
    acted: 0, // turnId already answered, until the host confirms
    decided: false, // made a (graded) decision this round
    offline: false,
    deadline: 0,
    cards: new Map(), // card id -> card object, so only new cards come out of the shoe
    turningTill: 0, // the hole card is turning over until then
    play(action) {
      mp.acted = state.mpTurn;
      mp.decided = true;
      state.phase = 'dealer'; // nothing to press until the host answers
      render();
      const insurance = action === 'Y' || action === 'N';
      mp.send(insurance ? { type: 'insure', take: action === 'Y', turn: mp.acted } : { type: 'act', action, turn: mp.acted });
    },
  };
  settings = { ...settings, ...link.rules };
  money = freshMoney();
  Object.assign(state, {
    phase: 'idle', dealer: [], hands: [], active: -1, holeHidden: true, insuranceBet: 0, retrying: false,
    lastCells: [], pendingReshuffle: false, shoeLog: freshShoeLog(), review: null, roundBet: 0, roundMoney: 0,
    round: state.round + 1, // stops a solo dealer turn in progress
    mpTurn: 0, check: '',
  });
  countCheckMsg = { cls: '', text: '' };
  setFeedback('info', '<span class="muted">Place your bet to start. The cards come out when everyone is ready.</span>');
  closeOverlays();
  lobbyMsg('');
  syncSettingsUI();
  renderChart();
}

// Back to the solo game, exactly where it was left
function exitTable(msg) {
  if (!mp) return;
  const { solo, close } = mp;
  mp = null;
  close();
  forgetSeat();
  settings = { ...settings, ...solo.rules };
  money = solo.money;
  Object.assign(state, solo.state, { round: state.round + 1 });
  countCheckMsg = { cls: '', text: '' };
  [$('feedback').className, $('feedback').innerHTML] = solo.feedback;
  save();
  closeOverlays();
  syncSettingsUI();
  renderChart();
  renderMp();
  if (state.holeHidden && state.dealer[1]) delete state.dealer[1]._flip; // was cut off halfway
  if (state.phase === 'dealer') state.next();
  else render();
  if (msg) toast(msg);
}

function leaveTable() {
  if (!mp) return;
  const others = mp.view ? mp.view.seats.length - 1 : 0;
  if (mp.host && others && !confirm('Leave the table?\n\nYou’re the host, so this closes the table for everyone.')) return;
  if (!mp.host) mp.send({ type: 'leave' });
  exitTable('Back to solo practice');
}

/* =========================================================================
   Copying the host's table into this page
   ========================================================================= */
function applyView(v) {
  if (!mp) return;
  const me = v.seats.find((s) => s.num === v.you);
  if (!me) return;
  const prev = mp.view;
  const newRound = prev && v.round !== prev.round;
  const justSettled = prev && v.settled !== prev.settled;
  const newTurn = !prev || v.turnId !== prev.turnId;
  mp.view = v;
  mp.ready = me.ready;
  mp.deadline = v.msLeft === null ? 0 : performance.now() + v.msLeft;
  if (v.nak) mp.acted = 0;
  if (newRound) { mp.cards.clear(); mp.decided = false; }
  if (newTurn) state.retrying = false;

  const keep = (c) => {
    if (!mp.cards.has(c.id)) mp.cards.set(c.id, c);
    return mp.cards.get(c.id);
  };
  state.dealer = v.dealer.map(keep);
  v.seats.forEach((s) => s.hands.forEach((h) => { h.cards = h.cards.map(keep); }));
  if (!prev) tableCards().forEach((c) => { c._in = -Infinity; }); // just sat down: the cards are already out
  const now = performance.now();
  if (prev && !newRound && prev.holeHidden && !v.holeHidden && state.dealer[1]) {
    Object.assign(state.dealer[1], { _in: -Infinity, _flip: now });
    mp.turningTill = now + MOTION.flip;
    setTimeout(holeTurned, MOTION.flip, mp);
  }
  const turning = now < mp.turningTill;
  if (v.phase === 'checking' && prev?.phase !== 'checking') Object.assign(state, { check: 'checking', checkAt: now });
  else if (v.phase !== 'checking' && state.check === 'checking') state.check = v.holeHidden ? 'clear' : '';
  else if (newRound) state.check = '';

  const free = v.turnId !== mp.acted;
  const asked = v.phase === 'insurance' && me.playing && me.insured === null && free;
  const myTurn = v.phase === 'player' && !!v.turn && v.turn.num === me.num && free && !!me.hands[v.turn.hand];
  Object.assign(state, {
    phase: v.phase === 'betting' ? (v.round ? 'done' : 'idle') : asked ? 'insurance' : myTurn ? 'player' : 'dealer',
    holeHidden: v.holeHidden || turning,
    hands: me.hands,
    active: myTurn ? v.turn.hand : -1,
    insuranceBet: me.insurance,
    roundBet: me.bet,
    roundMoney: me.won,
    shoe: new Array(v.cardsLeft), // how many are left; only the host knows which
    shoeTotal: v.shoeTotal,
    rc: v.rc - (turning ? hiLo(state.dealer[1]) : 0),
    mpTurn: v.turnId,
  });
  money.bank = me.bank;
  money.buyIn = me.buyIn;

  if (newRound) {
    countCheckMsg = { cls: '', text: '' };
    if (me.playing) {
      stats.hands++;
      state.shoeLog.hands++;
      save();
      setFeedback('info', '<span class="muted">Good luck.</span>');
    } else setFeedback('info', '<span class="muted">You’re sitting this round out. Bet in time for the next one.</span>');
  }
  if (asked && newTurn) {
    setFeedback('info', `Dealer shows an Ace. <b>${isBlackjack(me.hands[0]) ? 'Even money?' : 'Insurance?'}</b>`);
  } else if (myTurn && newTurn && !mp.decided) setFeedback('info', '<span class="muted">Your move.</span>');

  if (justSettled && me.hands.length) {
    stats.units += me.units;
    tallyHands();
    save();
    if (!mp.decided) {
      const text = me.hands[0].resultText;
      if (text === 'Blackjack!') setFeedback('info', 'Blackjack! Pays 3:2. No decision this hand.');
      else if (text === 'Dealer BJ' || text === 'Push') setFeedback('info', 'Dealer has blackjack. No decision this hand.');
    }
  }
  if (canBet()) fitBet(); // also after a loss or a rebuy
  if (v.notice.text && v.notice.id !== prev?.notice.id && prev) toast(v.notice.text);
  render();
}

// The hole card counts, and shows in the total, once it has turned over
function holeTurned(table) {
  if (mp !== table || mp.view.holeHidden) return;
  mp.turningTill = 0;
  state.holeHidden = false;
  state.rc = mp.view.rc;
  render();
}

/* ---------- Player actions between rounds ---------- */
function mpPrimary() {
  if (!BET_PHASES.includes(state.phase) || mp.ready) return;
  if (busted()) rebuy();
  else mpReady();
}

function mpReady() {
  if (settings.chips) {
    const why = betProblem();
    if (why) { toast(why); return; }
  }
  mp.ready = true;
  render();
  mp.send({ type: 'ready', cents: settings.chips ? betTotal() : 0 });
}

function mpCommand(a) {
  switch (a) {
    case 'leave': leaveTable(); break;
    case 'invite': copyInvite(); break;
    default:
      if (!mp) return;
      if (a === 'ready') mpPrimary();
      if (a === 'unready') mp.send({ type: 'unready' });
  }
}

/* =========================================================================
   Rendering
   ========================================================================= */
function mpBetActions(btn) {
  if (mp.ready) return `<button class="btn ghost" data-act="mp-unready">${settings.chips ? 'Change bet' : 'Not ready'}</button>`;
  const alone = !mp.view || mp.view.seats.filter((s) => s.online).length < 2;
  const label = alone ? 'Deal' : settings.chips ? 'Place bet' : 'Ready';
  return btn('mp-ready', 'deal', label + (settings.chips && betTotal() ? ` · ${fmtMoney(betTotal())}` : ''), 'Space');
}

function mpStatus() {
  if (mp.offline) return 'Connection lost. Reconnecting…';
  const v = mp.view;
  if (!v) return 'Sitting down…';
  const names = (list) => list.map((s) => (s.num === v.you ? 'you' : esc(s.name))).join(', ');
  const on = v.seats.filter((s) => s.online);
  switch (v.phase) {
    case 'betting': {
      if (on.length < 2) return 'Nobody else is here yet. Send the code, or play while you wait.';
      const late = on.filter((s) => !s.ready);
      return late.length < on.length ? `Waiting for ${names(late)}` : 'Place your bets';
    }
    case 'insurance': return `Insurance: waiting for ${names(v.seats.filter((s) => s.playing && s.insured === null))}`;
    case 'player': {
      if (v.turn.num === v.you) return '<b>Your turn</b>';
      return `${names(v.seats.filter((s) => s.num === v.turn.num))}’s turn`;
    }
    case 'dealing': return 'Dealing…';
    case 'checking': return 'The dealer is checking for blackjack';
    default: return 'Dealer’s turn';
  }
}

function seatNote(s, v) {
  if (!s.online) return 'Disconnected';
  if (v.phase === 'betting') return s.ready ? '<b class="pos">✓ Ready</b>' : s.hands.length ? '' : 'Not ready';
  if (!s.playing) return 'Next round';
  if (v.phase === 'insurance') return s.insured === null ? 'Insurance?' : 'Decided';
  return '';
}

function seatHTML(s, v, spot) {
  const turn = v.phase === 'player' && v.turn.num === s.num;
  const hands = s.hands.map((h, i) => {
    const res = h.result ? `<span class="result ${h.result}">${h.resultText}</span>` : '';
    return `<div class="seat-hand ${turn && i === v.turn.hand ? 'active' : ''}">
      <div class="cards">${h.cards.map((c) => cardHTML(c)).join('')}</div>
      <div class="hand-meta">${totalTag(h.cards)}${h.doubled ? '<span>2×</span>' : ''}${res}</div>
    </div>`;
  }).join('');
  const bits = [seatNote(s, v)];
  if (settings.chips) {
    if (s.bet && v.phase !== 'betting') bits.push(`bet ${fmtMoney(s.bet * Math.max(1, sum(s.hands.map((h) => h.bet))))}`);
    if (v.phase === 'betting' && s.bet) bits.push(`<b class="${s.won > 0 ? 'pos' : s.won < 0 ? 'neg' : ''}">${fmtMoney(s.won, true)}</b>`);
    bits.push(`bank ${fmtMoney(s.bank)}`);
  }
  return `<div class="seat spot-${spot} ${turn ? 'turn' : ''} ${s.online ? '' : 'away'}">
    <div class="seat-name">${esc(s.name)}</div>
    ${hands ? `<div class="seat-hands"><div class="hands-row">${hands}</div></div>` : ''}
    <div class="seat-note">${bits.filter(Boolean).join(' · ')}</div>
  </div>`;
}

// Five spots in a half circle, 1 to 5 from left to right. You always sit in the middle (3); play goes
// clockwise as the dealer sees it, so whoever is after you sits on your left.
function renderSeats() {
  const v = mp && mp.view;
  const spots = {};
  if (v) {
    const i = v.seats.findIndex((s) => s.num === v.you);
    const others = [...v.seats.slice(i + 1), ...v.seats.slice(0, i)];
    const order = [[], [2], [2, 4], [2, 1, 4], [2, 1, 5, 4]][others.length] || [];
    others.forEach((s, k) => { spots[order[k]] = seatHTML(s, v, order[k]); });
  }
  $('seats').innerHTML = [1, 2, 4, 5].map((n) => spots[n]
    || `<div class="seat open spot-${n}">${v ? 'Open seat' : ''}</div>`).join('');
}

function renderMp() {
  const bar = $('mpBar');
  $('btnFriends').classList.toggle('on', !!mp);
  $('table').classList.toggle('mp', !!mp);
  bar.hidden = !mp;
  renderSeats();
  if (!mp) return;
  setHTML(bar, `
    <span class="mp-code">Table <b>${mp.code}</b></span>
    <span class="mp-status"><span id="mpStatus"></span> <span class="mp-clock" id="mpClock"></span></span>
    <span class="mp-count" id="mpCount"></span>
    <button class="bet-ctl" data-act="mp-invite">${canShareLink ? 'Copy invite link' : 'Copy code'}</button>
    <button class="bet-ctl" data-act="mp-leave">Leave</button>`);
  $('mpStatus').innerHTML = mpStatus();
  $('mpCount').textContent = `${mp.view ? mp.view.seats.length : 1}/${MAX_SEATS} players`;
  tickClock();
}

function tickClock() {
  const el = $('mpClock');
  if (!mp || !el) return;
  const left = mp.deadline && !mp.offline ? Math.max(0, Math.ceil((mp.deadline - performance.now()) / 1000)) : null;
  el.textContent = left === null ? '' : `${left}s`;
  el.classList.toggle('low', left !== null && left <= 10);
}

/* =========================================================================
   Hosting
   ========================================================================= */
function createTable(name) {
  lobbyMsg('Opening a table…', true);
  const code = randomText(CODE_CHARS, CODE_LENGTH);
  const rules = newTableRules();
  const peer = new Peer(PEER_PREFIX + code, PEER_OPTIONS);
  const conns = new Map(); // seat token -> connection
  let table = null;
  let pinger = null;

  const fail = (msg) => {
    clearTimeout(giveUp);
    peer.destroy();
    lobbyMsg(msg);
  };
  const giveUp = setTimeout(() => fail('Couldn’t reach the matchmaking server. Check your connection and try again.'), CONNECT_WITHIN);

  const sendView = (id, nak = false) => {
    const view = { ...table.view(id), nak };
    if (id === HOST) applyView(readView(JSON.parse(JSON.stringify(view))));
    else {
      const conn = conns.get(id);
      if (conn && conn.open) conn.send(view);
    }
  };
  const broadcast = () => { [...conns.keys(), HOST].forEach((id) => sendView(id)); };

  const receive = (id, msg) => {
    let ok = true;
    switch (msg.type) {
      case 'ready': ok = table.ready(id, msg.cents); break;
      case 'unready': ok = table.unready(id); break;
      case 'insure': ok = table.insure(id, msg.take === true, msg.turn); break;
      case 'act': ok = table.act(id, msg.action, msg.turn); break;
      case 'rebuy': ok = table.rebuy(id); break;
      case 'leave': drop(id); return;
      default: return;
    }
    if (!ok) sendView(id, true); // too late or not allowed: show them where things stand
  };
  const drop = (id) => {
    const conn = conns.get(id);
    conns.delete(id);
    if (conn) conn.close();
    table.leave(id);
  };
  // Say why, then hang up once the message is out
  const turnAway = (conn, reason) => {
    conn.send({ type: 'denied', reason });
    setTimeout(() => conn.close(), 1000);
  };

  const welcome = (conn, msg) => {
    if (msg.v !== MP_VERSION) return turnAway(conn, 'version');
    if (typeof msg.token !== 'string' || !/^[A-Z0-9]{20}$/.test(msg.token)) return turnAway(conn, 'bad');
    const id = msg.token;
    if (!table.seat(id) && table.full) return turnAway(conn, 'full');
    const old = conns.get(id);
    conns.set(id, conn);
    if (old) turnAway(old, 'replaced');
    conn.send({ type: 'welcome', rules });
    table.join(id, toName(msg.name) || 'Player');
    return id;
  };

  peer.on('connection', (conn) => {
    let id = null;
    conn.on('data', (msg) => {
      if (!table || !msg || typeof msg !== 'object') return;
      conn.heard = Date.now();
      if (msg.type === 'join' && !id) id = welcome(conn, msg) || null;
      else if (id && conns.get(id) === conn) receive(id, msg);
    });
    conn.on('close', () => {
      if (!id || conns.get(id) !== conn) return;
      conns.delete(id);
      table.away(id);
    });
    conn.on('error', () => conn.close());
  });

  peer.on('open', () => {
    if (table) return; // back on the matchmaking server after a hiccup
    clearTimeout(giveUp);
    table = new Table(rules, broadcast);
    enterTable({
      code, rules, host: true,
      send: (msg) => receive(HOST, msg),
      close() {
        clearInterval(pinger);
        table.close();
        conns.forEach((c) => { if (c.open) c.send({ type: 'closed' }); });
        setTimeout(() => peer.destroy(), 500);
      },
    });
    table.join(HOST, name);
    pinger = setInterval(() => {
      conns.forEach((c) => {
        if (Date.now() - c.heard > SILENT_AFTER) c.close();
        else if (c.open) c.send({ type: 'ping' });
      });
    }, PING_EVERY);
    openLobby(); // shows the code and invite link
  });
  // Players already seated stay connected; this only lets new ones find the table again
  peer.on('disconnected', () => {
    setTimeout(() => { if (mp && mp.code === code && peer.disconnected && !peer.destroyed) peer.reconnect(); }, 3000);
  });
  peer.on('error', (e) => {
    if (table) return;
    if (e.type === 'unavailable-id') { clearTimeout(giveUp); peer.destroy(); createTable(name); return; }
    fail(peerProblem(e));
  });
}

const peerProblem = (e) => (e.type === 'browser-incompatible'
  ? 'This browser can’t connect to other players. Try a current Chrome, Safari, Firefox or Edge.'
  : 'Couldn’t connect. Check your connection and try again.');

/* =========================================================================
   Joining
   ========================================================================= */
const DENIED = {
  full: `That table is full (${MAX_SEATS} players).`,
  version: 'You and the host have different versions of this page. Both refresh, then try again.',
  replaced: 'You joined this table from another tab.',
  bad: 'The table didn’t accept the connection. Refresh and try again.',
};

function readSeatNote() {
  try { return JSON.parse(sessionStorage.getItem(SEAT_KEY)) || {}; } catch { return {}; }
}
function forgetSeat() { try { sessionStorage.removeItem(SEAT_KEY); } catch { /* ignore */ } }

function joinTable(code, name) {
  lobbyMsg(`Joining table ${code}…`, true);
  const saved = readSeatNote();
  const token = saved.code === code ? saved.token : randomText('ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', 20);
  let peer = null;
  let conn = null;
  let timer = null;
  let tries = 0;
  let over = false;
  const seated = () => mp && mp.code === code;

  const hangUp = () => {
    clearTimeout(timer);
    const old = peer;
    peer = conn = null; // first, so its closing events are ignored
    if (old) old.destroy();
  };
  const quit = (msg) => {
    if (over) return;
    if (seated()) { exitTable(msg); return; } // calls close() below
    over = true;
    hangUp();
    clearInterval(watch);
    forgetSeat();
    lobbyMsg(msg);
    if (!$('lobbyOverlay').classList.contains('open')) toast(msg);
  };
  const lost = () => {
    if (over) return;
    if (!seated()) { quit('Couldn’t connect to that table. Try again, or have someone else host.'); return; }
    hangUp();
    if (++tries > REJOIN_TRIES) { quit('Lost the connection to the table'); return; }
    mp.offline = true;
    render();
    timer = setTimeout(dial, 2500);
  };

  const onData = (msg) => {
    if (over || !msg || typeof msg !== 'object') return;
    conn.heard = Date.now();
    switch (msg.type) {
      case 'ping': conn.send({ type: 'pong' }); break;
      case 'welcome':
        clearTimeout(timer);
        tries = 0;
        try { sessionStorage.setItem(SEAT_KEY, JSON.stringify({ code, token })); } catch { /* ignore */ }
        if (seated()) { mp.offline = false; mp.acted = 0; break; }
        enterTable({
          code, rules: readRules(msg.rules), host: false,
          send(m) { if (conn && conn.open) conn.send(m); },
          close() {
            over = true;
            clearInterval(watch);
            setTimeout(hangUp, 500); // lets a last "leave" message out
          },
        });
        break;
      case 'state': if (seated()) applyView(readView(msg)); break;
      case 'denied': quit(Object.hasOwn(DENIED, msg.reason) ? DENIED[msg.reason] : DENIED.bad); break;
      case 'closed': quit('The host closed the table'); break;
    }
  };

  const dial = () => {
    const p = peer = new Peer(PEER_OPTIONS);
    const mine = (fn) => (...args) => { if (p === peer) fn(...args); };
    timer = setTimeout(mine(lost), CONNECT_WITHIN);
    p.on('open', mine(() => {
      if (conn) return;
      conn = p.connect(PEER_PREFIX + code, { reliable: true, serialization: 'json' });
      conn.heard = Date.now();
      conn.on('open', mine(() => conn.send({ type: 'join', v: MP_VERSION, token, name })));
      conn.on('data', mine(onData));
      conn.on('close', mine(lost));
      conn.on('error', mine(lost));
    }));
    p.on('error', mine((e) => {
      if (conn && conn.open) return; // only the matchmaking server dropped, the table is fine
      if (seated()) lost();
      else quit(e.type === 'peer-unavailable' ? `No open table with code ${code}. Check the code with the host.` : peerProblem(e));
    }));
  };

  const watch = setInterval(() => {
    if (conn && conn.open && Date.now() - conn.heard > SILENT_AFTER) lost();
  }, PING_EVERY);
  dial();
}

/* =========================================================================
   Lobby
   ========================================================================= */
const canShareLink = location.protocol.startsWith('http');
const inviteLink = () => `${location.origin}${location.pathname}?table=${mp.code}`;

function copyInvite() {
  if (!mp) return;
  const text = canShareLink ? inviteLink() : mp.code;
  const done = () => toast(canShareLink ? 'Invite link copied' : 'Table code copied');
  const byHand = () => prompt('Copy this and send it to your friends:', text);
  if (navigator.clipboard) navigator.clipboard.writeText(text).then(done, byHand);
  else byHand();
}

function lobbyMsg(text, busy = false) {
  $('lobbyMsg').textContent = text;
  document.querySelectorAll('#lobbyOut button, #lobbyOut input, #lobbyOut select').forEach((el) => { el.disabled = busy; });
}

function renderLobby() {
  $('lobbyOut').hidden = !!mp;
  $('lobbyIn').hidden = !mp;
  if (mp) {
    $('lobbyIn').innerHTML = `
      <p class="muted">${mp.host ? 'Your table is open. Send this to your friends:' : 'You’re at this table. Friends can join with:'}</p>
      <div class="big-code">${mp.code}</div>
      ${canShareLink ? `<div class="invite-link">${esc(inviteLink())}</div>` : ''}
      <div class="actions">
        <button class="btn deal" data-mp="invite">${canShareLink ? 'Copy invite link' : 'Copy code'}</button>
        <button class="btn ghost" data-mp="leave">Leave table</button>
      </div>
      ${mp.host ? '<p class="muted small">Keep this page open: closing or refreshing it ends the table for everyone.</p>' : ''}`;
    return;
  }
  $('mpChips').checked = settings.chips;
  $('mpChipSet').innerHTML = $('setChipSet').innerHTML;
  $('mpChipSet').value = chipSet().id;
  renderLobbyRules();
}

// Chips are chosen in the lobby; every other rule comes from the host's Settings
function newTableRules() {
  const set = $('mpChipSet').value;
  return readRules({
    ...settings, chips: $('mpChips').checked, chipSet: set, chipBank: set === settings.chipSet ? settings.chipBank : null,
  });
}
function renderLobbyRules() {
  const r = newTableRules();
  const set = CHIP_SETS.find((s) => s.id === r.chipSet);
  $('mpChipSet').hidden = !r.chips;
  $('lobbyRules').textContent = `${r.chips ? `Everyone starts with ${fmtMoney(r.chipBank ?? set.bank)}. ` : ''}From your Settings: ${[
    plural(r.decks, 'deck'),
    r.h17 ? 'dealer hits soft 17' : 'dealer stands on soft 17',
    r.das ? 'double after split' : 'no double after split',
    r.surrender ? 'late surrender' : 'no surrender',
  ].join(', ')}.`;
}

function openLobby() {
  renderLobby();
  openOverlay('lobbyOverlay');
  if (!mp) (($('mpName').value && $('mpCode')) || $('mpName')).focus();
}

// The name to play under, or '' (with a message) if there isn't one yet
function lobbyName() {
  const name = toName($('mpName').value);
  if (!name) { lobbyMsg('Enter your name first.'); $('mpName').focus(); return ''; }
  try { localStorage.setItem(NAME_KEY, name); } catch { /* ignore */ }
  return name;
}
const cleanCode = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, CODE_LENGTH);

function initMultiplayer() {
  renderMp();
  try { $('mpName').value = localStorage.getItem(NAME_KEY) || ''; } catch { /* ignore */ }
  $('btnFriends').addEventListener('click', openLobby);
  $('mpCode').addEventListener('input', (e) => { e.target.value = cleanCode(e.target.value); });
  $('joinForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = lobbyName();
    if (!name) return;
    const code = cleanCode($('mpCode').value);
    if (code.length !== CODE_LENGTH) { lobbyMsg(`Table codes are ${CODE_LENGTH} characters long.`); $('mpCode').focus(); return; }
    joinTable(code, name);
  });
  ['mpChips', 'mpChipSet'].forEach((id) => $(id).addEventListener('change', renderLobbyRules));
  $('createForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = lobbyName();
    if (name) createTable(name);
  });
  $('lobbyIn').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-mp]');
    if (btn) mpCommand(btn.dataset.mp);
  });
  window.addEventListener('beforeunload', (e) => {
    if (mp && mp.host && mp.view && mp.view.seats.length > 1) e.preventDefault();
  });
  setInterval(tickClock, 250);

  // A refreshed page takes its seat back; an invite link opens the lobby with the code filled in
  const saved = readSeatNote();
  const invited = cleanCode(new URLSearchParams(location.search).get('table'));
  if (saved.code && saved.token) {
    $('mpCode').value = saved.code;
    joinTable(saved.code, toName($('mpName').value) || 'Player');
  } else if (invited) {
    $('mpCode').value = invited;
    openLobby();
  }
}

initMultiplayer();
