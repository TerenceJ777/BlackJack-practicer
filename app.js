'use strict';

/* =========================================================================
   Strategy tables (from the Blackjack Apprenticeship basic strategy chart)
   Columns: dealer upcard 2,3,4,5,6,7,8,9,10,A
   ========================================================================= */
const COL_LABELS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'A'];
const row = (s) => s.trim().split(/\s+/);

// Y = split, YN = split only if DAS allowed, N = don't split
const PAIRS = {
  A: row('Y  Y  Y  Y  Y  Y  Y  Y  Y  Y'),
  T: row('N  N  N  N  N  N  N  N  N  N'),
  9: row('Y  Y  Y  Y  Y  N  Y  Y  N  N'),
  8: row('Y  Y  Y  Y  Y  Y  Y  Y  Y  Y'),
  7: row('Y  Y  Y  Y  Y  Y  N  N  N  N'),
  6: row('YN Y  Y  Y  Y  N  N  N  N  N'),
  5: row('N  N  N  N  N  N  N  N  N  N'),
  4: row('N  N  N  YN YN N  N  N  N  N'),
  3: row('YN YN Y  Y  Y  Y  N  N  N  N'),
  2: row('YN YN Y  Y  Y  Y  N  N  N  N'),
};
const PAIR_ORDER = ['A', 'T', '9', '8', '7', '6', '5', '4', '3', '2'];

// Keyed by soft total. D = double else hit, Ds = double else stand
const SOFT = {
  20: row('S  S  S  S  S  S  S  S  S  S'),
  19: row('S  S  S  S  Ds S  S  S  S  S'),
  18: row('Ds Ds Ds Ds Ds S  S  H  H  H'),
  17: row('H  D  D  D  D  H  H  H  H  H'),
  16: row('H  H  D  D  D  H  H  H  H  H'),
  15: row('H  H  D  D  D  H  H  H  H  H'),
  14: row('H  H  H  D  D  H  H  H  H  H'),
  13: row('H  H  H  D  D  H  H  H  H  H'),
};
const SOFT_ORDER = [20, 19, 18, 17, 16, 15, 14, 13];

// Keyed by hard total (17 = 17+, 8 = 8 or less)
const HARD = {
  17: row('S  S  S  S  S  S  S  S  S  S'),
  16: row('S  S  S  S  S  H  H  H  H  H'),
  15: row('S  S  S  S  S  H  H  H  H  H'),
  14: row('S  S  S  S  S  H  H  H  H  H'),
  13: row('S  S  S  S  S  H  H  H  H  H'),
  12: row('H  H  S  S  S  H  H  H  H  H'),
  11: row('D  D  D  D  D  D  D  D  D  D'),
  10: row('D  D  D  D  D  D  D  D  H  H'),
  9:  row('H  D  D  D  D  H  H  H  H  H'),
  8:  row('H  H  H  H  H  H  H  H  H  H'),
};
const HARD_ORDER = [17, 16, 15, 14, 13, 12, 11, 10, 9, 8];

// Late surrender (R = surrender)
const SURR = {
  16: row('-  -  -  -  -  -  -  R  R  R'),
  15: row('-  -  -  -  -  -  -  -  R  -'),
  14: row('-  -  -  -  -  -  -  -  -  -'),
};
const SURR_ORDER = [16, 15, 14];

const ACTION_NAME = { H: 'Hit', S: 'Stand', D: 'Double', P: 'Split', R: 'Surrender', Y: 'Take insurance', N: 'Decline insurance' };
const ACTION_VERB = { H: 'hit', S: 'stood', D: 'doubled', P: 'split', R: 'surrendered', Y: 'took insurance', N: 'declined' };

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/* =========================================================================
   Custom play buttons: text, color and key
   ========================================================================= */
const CUSTOM_BUTTONS = ['H', 'S', 'D', 'P'];
const DEFAULT_BUTTONS = {
  H: { label: 'Hit', color: '#f5f5f2', key: 'h' },
  S: { label: 'Stand', color: '#f2c230', key: 's' },
  D: { label: 'Double', color: '#22b573', key: 'd' },
  P: { label: 'Split', color: '#3cb8b5', key: 'p' },
};
const ARROW_KEYS = { arrowup: '↑', arrowdown: '↓', arrowleft: '←', arrowright: '→' };
const TAKEN_KEYS = {
  c: 'Count', t: 'Tips', k: 'Chart', '?': 'Chart', m: 'Multiplayer', r: 'Surrender', y: 'Insurance', n: 'Insurance',
};
const keyName = (k) => ARROW_KEYS[k] || k.toUpperCase();
const usableKey = (k) => Object.hasOwn(ARROW_KEYS, k) || (k.length === 1 && k !== ' ' && !Object.hasOwn(TAKEN_KEYS, k));

// Saved buttons, with anything missing or broken put back to its default
function readButtons(saved) {
  const out = {};
  for (const a of CUSTOM_BUTTONS) {
    const b = saved?.[a] || {};
    const d = DEFAULT_BUTTONS[a];
    out[a] = {
      label: String(b.label ?? '').trim().slice(0, 12) || d.label,
      color: /^#[0-9a-f]{6}$/i.test(b.color) ? b.color : d.color,
      key: typeof b.key === 'string' && usableKey(b.key) ? b.key : d.key,
    };
  }
  const clash = new Set(CUSTOM_BUTTONS.map((a) => out[a].key)).size < CUSTOM_BUTTONS.length;
  if (clash) CUSTOM_BUTTONS.forEach((a) => { out[a].key = DEFAULT_BUTTONS[a].key; });
  return out;
}

// Dark or white text, whichever reads better on the color
function inkOn(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return r * 0.299 + g * 0.587 + b * 0.114 > 140 ? '#15171a' : '#ffffff';
}

/* =========================================================================
   Settings & persistence
   ========================================================================= */
const STORE_KEY = 'bjTrainer.v1';
const DEFAULT_SETTINGS = {
  decks: 6,
  penetration: 75,
  showCount: false,
  showTags: true,
  countSign: 1,
  das: true,
  surrender: false, // most casinos don't offer it
  h17: true,
  insurance: true,
  stopOnMistake: false,
  showTips: true, // off = play for fun: no right/wrong shown, but mistakes are still logged for the shoe review
  fast: false,
  sound: true, // cards leaving the shoe, the dealer checking for blackjack
  chips: false, // bet real (practice) money with a chip tray
  chipSet: 'low',
  chipBank: null, // starting bankroll in cents; null = the chip set's suggested amount
  buttons: DEFAULT_BUTTONS,
};
const CATS = ['hard', 'soft', 'pair', 'surrender', 'insurance'];
const CAT_NAME = { hard: 'Hard', soft: 'Soft', pair: 'Pairs', surrender: 'Surrender', insurance: 'Insurance' };

function freshStats() {
  const byCat = {};
  CATS.forEach((c) => (byCat[c] = { n: 0, c: 0 }));
  return {
    hands: 0, decisions: 0, correct: 0, streak: 0, best: 0, units: 0, byCat, mistakes: [],
    wins: 0, losses: 0, pushes: 0, blackjacks: 0,
  };
}
const SETTINGS_VERSION = 2;

let settings = { ...DEFAULT_SETTINGS };
let stats = freshStats();
let money = { bank: 0, buyIn: 0, bet: [] }; // cents; bet = chips in the circle, in the order placed
let mp = null; // the multiplayer table you're sitting at (see multiplayer.js); null = playing solo

function load() {
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
    settings = { ...DEFAULT_SETTINGS, ...(saved.settings || {}) };
    // v2: surrender became off by default — apply that once to older saved settings
    if ((settings.version || 1) < SETTINGS_VERSION) settings.surrender = false;
    settings.version = SETTINGS_VERSION;
    if (saved.stats) {
      stats = { ...freshStats(), ...saved.stats };
      CATS.forEach((c) => (stats.byCat[c] = stats.byCat[c] || { n: 0, c: 0 }));
    }
  } catch { /* ignore corrupt storage */ }
  settings.buttons = readButtons(settings.buttons);

  money = freshMoney();
  const m = saved.money;
  if (m) {
    if (Number.isFinite(m.bank)) money.bank = m.bank;
    if (Number.isFinite(m.buyIn)) money.buyIn = m.buyIn;
    if (Array.isArray(m.bet)) money.bet = m.bet.filter((c) => chipSet().chips.includes(c));
  }
}
function save() {
  // At a multiplayer table the rules and chips belong to that table, so the solo ones stay on disk
  const own = mp ? { settings: { ...settings, ...mp.solo.rules }, money: mp.solo.money } : { settings, money };
  try { localStorage.setItem(STORE_KEY, JSON.stringify({ ...own, stats })); } catch { /* ignore */ }
}

/* =========================================================================
   Chips & bankroll (all money is in cents)
   Limits follow real tables: online RNG / video blackjack goes down to 10¢,
   live-dealer streams start around $1, casino floors step $10 → $25 → $50,
   then $100 high-limit rooms and $1,000 salons.
   ========================================================================= */
const CHIP_SETS = [
  { id: 'micro', name: 'Online micro stakes', where: 'RNG & video blackjack',
    min: 10, max: 10000, bank: 2500, chips: [10, 25, 50, 100, 200, 500] },
  { id: 'live', name: 'Online live dealer', where: 'Live-dealer streams',
    min: 100, max: 100000, bank: 20000, chips: [100, 500, 1000, 2500, 5000, 10000] },
  { id: 'low', name: 'Low-limit casino', where: 'Downtown, locals & weekday tables',
    min: 1000, max: 100000, bank: 50000, chips: [100, 250, 500, 2500, 10000] },
  { id: 'mid', name: 'Main-floor casino', where: 'Standard $25 Strip table',
    min: 2500, max: 500000, bank: 100000, chips: [500, 2500, 10000, 50000, 100000] },
  { id: 'fifty', name: 'Higher-limit casino', where: '$50 main-floor table',
    min: 5000, max: 1000000, bank: 250000, chips: [1000, 2500, 5000, 10000, 25000, 50000, 100000] },
  { id: 'high', name: 'High-limit room', where: '$100-minimum salon',
    min: 10000, max: 2500000, bank: 500000, chips: [2500, 10000, 50000, 100000, 500000] },
  { id: 'vip', name: 'High-roller salon', where: '$1,000-minimum private table',
    min: 100000, max: 10000000, bank: 5000000, chips: [10000, 50000, 100000, 500000, 2500000] },
];

// [face, edge spots, text] — the usual US casino colors where there is one
const CHIP_COLORS = {
  10: ['#9aa4ae', '#ffffff', '#1d2329'], // 10¢ silver
  25: ['#58b4e3', '#ffffff', '#0b2533'], // 25¢ light blue
  50: ['#e874aa', '#ffffff', '#ffffff'], // 50¢ pink
  100: ['#f3f3ef', '#2f5fbf', '#1f3f8a'], // $1 white
  200: ['#f2d23f', '#ffffff', '#3a2f00'], // $2 yellow
  250: ['#f29bc4', '#ffffff', '#5a1236'], // $2.50 pink
  500: ['#cf2236', '#ffffff', '#ffffff'], // $5 red
  1000: ['#2c6bd3', '#ffffff', '#ffffff'], // $10 blue
  2500: ['#1e9650', '#ffffff', '#ffffff'], // $25 green
  5000: ['#ef8420', '#ffffff', '#ffffff'], // $50 orange
  10000: ['#1c1c1c', '#ffffff', '#ffffff'], // $100 black
  25000: ['#c2408a', '#ffffff', '#ffffff'], // $250 magenta
  50000: ['#6a3d9e', '#ffffff', '#ffffff'], // $500 purple
  100000: ['#eab308', '#1c1c1c', '#1c1c1c'], // $1,000 yellow
  500000: ['#8b5a2b', '#f3e2c7', '#ffffff'], // $5,000 brown
  2500000: ['#3fae9f', '#ffffff', '#ffffff'], // $25,000 teal
};

const IN_ROUND = ['insurance', 'player', 'dealer'];
const BET_PHASES = ['idle', 'done'];

const sum = (a) => a.reduce((s, x) => s + x, 0);
const chipSet = () => CHIP_SETS.find((s) => s.id === settings.chipSet) || CHIP_SETS.find((s) => s.id === DEFAULT_SETTINGS.chipSet);
const startBank = () => settings.chipBank ?? chipSet().bank;
const betTotal = () => sum(money.bet);
const canBet = () => settings.chips && BET_PHASES.includes(state.phase) && !(mp && mp.ready);
const busted = () => settings.chips && money.bank < chipSet().min;

// Largest-chips-first stack worth at most `cents`
function stackFor(cents) {
  const out = [];
  let left = cents;
  for (const c of [...chipSet().chips].reverse()) while (left >= c) { out.push(c); left -= c; }
  return out;
}
const minStack = () => stackFor(chipSet().min);

function freshMoney() {
  const start = startBank();
  return { bank: start, buyIn: start, bet: minStack() };
}

// Shown "colored up" (fewest chips) when that adds up exactly
function displayStack(list) {
  const total = sum(list);
  const up = stackFor(total);
  return sum(up) === total && up.length <= list.length ? up : [...list].sort((a, b) => b - a);
}

function fmtMoney(cents, sign = false) {
  const r = Math.round(cents);
  const a = Math.abs(r);
  const s = '$' + (a / 100).toLocaleString('en-US', a % 100 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : {});
  return r < 0 ? `−${s}` : sign && r > 0 ? `+${s}` : s;
}

function chipLabel(c) {
  if (c < 100) return `${c}¢`;
  const d = c / 100;
  if (d >= 1000) return `${d / 1000}K`;
  if (Number.isInteger(d)) return String(d);
  return d % 1 === 0.5 ? `${Math.floor(d)}½` : d.toFixed(2);
}

function chipHTML(c, { cls = '', act = '', key = '', style = '', title = '' } = {}) {
  const [face, spot, text] = CHIP_COLORS[c] || ['#777', '#fff', '#fff'];
  const attrs = `class="pchip ${cls}" style="--c:${face};--s:${spot};--t:${text};${style}"`;
  const inner = `<span>${chipLabel(c)}</span>${key ? `<i class="key">${key}</i>` : ''}`;
  return act
    ? `<button ${attrs} data-act="${act}" title="${title}">${inner}</button>`
    : `<div ${attrs}>${inner}</div>`;
}

// Money on the table this round (bets on every hand plus insurance)
function committedCents() {
  if (!state.roundBet || !IN_ROUND.includes(state.phase)) return 0;
  return Math.round((sum(state.hands.map((h) => h.bet)) + state.insuranceBet) * state.roundBet);
}
// Can the bankroll cover another `units` (in base bets) this round?
const canAfford = (units) => !state.roundBet || money.bank - committedCents() >= Math.round(units * state.roundBet);

function betProblem() {
  const set = chipSet();
  const t = betTotal();
  if (busted()) return `Out of chips — rebuy to keep playing`;
  if (t < set.min) return t ? `Table minimum is ${fmtMoney(set.min)} — add chips` : `Place a bet first (table minimum ${fmtMoney(set.min)})`;
  if (t > money.bank) return `Your ${fmtMoney(t)} bet is more than your ${fmtMoney(money.bank)} bankroll`;
  if (t > set.max) return `Table maximum is ${fmtMoney(set.max)}`;
  return '';
}
function overLimit(t) {
  const set = chipSet();
  if (t > set.max) return `Table maximum is ${fmtMoney(set.max)}`;
  if (t > money.bank) return `Not enough chips — your bankroll is ${fmtMoney(money.bank)}`;
  return '';
}

function setBet(list) {
  money.bet = list;
  save();
  renderBet();
  renderActions();
}
function addChip(i) {
  if (!canBet()) return;
  const c = chipSet().chips[i];
  if (c === undefined) return;
  const why = overLimit(betTotal() + c);
  if (why) { toast(why); return; }
  setBet([...money.bet, c]);
}
function removeChip(i) {
  if (!canBet()) return;
  const j = money.bet.lastIndexOf(chipSet().chips[i]);
  if (j < 0) return;
  setBet(money.bet.filter((_, k) => k !== j));
}
function betUndo() { if (canBet() && money.bet.length) setBet(money.bet.slice(0, -1)); }
function betClear() { if (canBet()) setBet([]); }
function betMin() { if (canBet()) setBet(minStack()); }
function betDouble() {
  if (!canBet() || !money.bet.length) return;
  const t = betTotal() * 2;
  const why = overLimit(t);
  if (why) { toast(why); return; }
  const up = stackFor(t);
  setBet(sum(up) === t ? up : [...money.bet, ...money.bet]);
}

// After a losing hand, shrink a bet the bankroll can no longer cover
function fitBet() {
  const set = chipSet();
  const cap = Math.min(set.max, money.bank);
  if (busted() || betTotal() <= cap) return;
  let b = stackFor(cap);
  if (sum(b) < set.min) b = minStack();
  money.bet = b;
  toast(`Bet lowered to ${fmtMoney(sum(b))} to fit your bankroll`);
}

function rebuy() {
  if (!canBet()) return;
  if (mp) { mp.send({ type: 'rebuy' }); return; }
  const add = startBank();
  money.bank += add;
  money.buyIn += add;
  if (betTotal() < chipSet().min || betTotal() > money.bank) money.bet = minStack();
  save();
  toast(`Rebuy: ${fmtMoney(add)} in chips`);
  render();
}

function resetBankroll() {
  money.bank = money.buyIn = startBank();
  money.bet = minStack();
  // A hand in progress is no longer played for money
  state.roundBet = 0;
  state.roundMoney = 0;
  save();
}

/* =========================================================================
   Cards, shoe, count
   ========================================================================= */
const SUITS = ['♠', '♥', '♦', '♣'];
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
let cardId = 0;

const isTen = (c) => ['10', 'J', 'Q', 'K'].includes(c.rank);
const pairKey = (c) => (c.rank === 'A' ? 'A' : isTen(c) ? 'T' : c.rank);
const upIndex = (c) => (c.rank === 'A' ? 9 : isTen(c) ? 8 : Number(c.rank) - 2);

// Standard Hi-Lo tag; display multiplies by settings.countSign
function hiLo(c) {
  if (c.rank === 'A' || isTen(c)) return -1;
  const v = Number(c.rank);
  return v <= 6 ? 1 : 0;
}

function evaluate(cards) {
  let total = 0, aces = 0;
  for (const c of cards) {
    if (c.rank === 'A') { aces++; total += 1; }
    else total += isTen(c) ? 10 : Number(c.rank);
  }
  let soft = false;
  if (aces && total + 10 <= 21) { total += 10; soft = true; }
  return { total, soft };
}

const state = {
  shoe: [],
  shoeTotal: 0,
  rc: 0, // running count in standard Hi-Lo terms
  phase: 'idle', // idle | insurance | player | dealer | done | shoeEnd | review | reviewDone
  dealer: [],
  holeHidden: true,
  hands: [],
  active: 0,
  insuranceBet: 0,
  retrying: false,
  lastCells: [],
  pendingReshuffle: false,
  round: 0, // bumped on restart so an in-progress dealer turn stops
  shoeLog: freshShoeLog(), // this shoe's results + mistakes, for the end-of-shoe screen
  review: null, // { items, i, answered, results } while going through mistakes
  roundBet: 0, // cents per base bet this round; 0 = not playing for chips
  roundMoney: 0, // cents won/lost this round
  check: '', // '' | checking (dealer looks for blackjack) | clear (looked, there is none)
  checkAt: 0,
  next: null, // runs the timed step in progress; restarts it after a visit to a multiplayer table
};

function freshShoeLog() {
  return { hands: 0, decisions: 0, correct: 0, units: 0, money: 0, mistakes: [] };
}

function shuffledCards(decks) {
  const cards = [];
  for (let d = 0; d < decks; d++)
    for (const s of SUITS)
      for (const r of RANKS) cards.push({ rank: r, suit: s, id: ++cardId });
  for (let i = cards.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
  return cards;
}

function buildShoe(msg) {
  state.shoe = shuffledCards(settings.decks);
  state.shoeTotal = state.shoe.length;
  state.rc = 0;
  state.pendingReshuffle = false;
  if (msg) toast(msg);
}

// A deliberate new shoe (not the emergency one when cards run out mid-hand) also starts a new log
function startShoe(msg) {
  buildShoe(msg);
  state.shoeLog = freshShoeLog();
}

// Cut card reached
function shoeFinished() {
  const dealt = state.shoeTotal - state.shoe.length;
  return dealt >= state.shoeTotal * (settings.penetration / 100);
}
// Shoe ended naturally (a settings change forcing a reshuffle doesn't count)
const shoeOver = () => !state.pendingReshuffle && shoeFinished();

function draw(visible = true) {
  if (state.shoe.length === 0) buildShoe('Shoe ran out mid-hand — reshuffled, count reset');
  const c = state.shoe.pop();
  if (visible) state.rc += hiLo(c);
  return c;
}

function revealHole() {
  if (!state.holeHidden) return;
  state.holeHidden = false;
  state.rc += hiLo(state.dealer[1]);
}

const decksRemaining = () => state.shoe.length / 52;
function trueCount() {
  const d = Math.max(decksRemaining(), 0.25);
  return (state.rc * settings.countSign) / d;
}

/* =========================================================================
   Strategy lookup
   ========================================================================= */
function newHand(cards = [], bet = 1) {
  return { cards, bet, isSplit: false, splitAces: false, doubled: false, surrendered: false, done: false, result: null };
}

function available(hand) {
  const twoCards = hand.cards.length === 2;
  const cash = canAfford(hand.bet); // doubling and splitting each need another bet
  const canD = twoCards && !hand.splitAces && (!hand.isSplit || settings.das);
  const canP = twoCards && pairKey(hand.cards[0]) === pairKey(hand.cards[1]) && state.hands.length < 4;
  return {
    H: true,
    S: true,
    D: canD && cash,
    P: canP && cash,
    R: twoCards && settings.surrender && state.hands.length === 1 && !hand.isSplit,
    short: { D: canD && !cash, P: canP && !cash }, // allowed by the rules, but not enough chips
  };
}
const cantDouble = (avail) => (avail.short && avail.short.D ? 'you don’t have the chips to double' : 'you can’t double here');

function pairName(k) {
  return { A: 'Aces', T: '10s', 2: '2s', 3: '3s', 4: '4s', 5: '5s', 6: '6s', 7: '7s', 8: '8s', 9: '9s' }[k];
}

/**
 * Returns the chart-correct action for the hand given what's actually available.
 * { action, cat, desc, note, cells }
 */
function correctAction(hand, up, avail) {
  const col = upIndex(up);
  const vs = `vs ${COL_LABELS[col]}`;
  const { total, soft } = evaluate(hand.cards);
  const cells = [];
  let prefix = '';
  let cat = null;

  // 1. Pairs
  if (avail.P) {
    const k = pairKey(hand.cards[0]);
    const v = PAIRS[k][col];
    cells.push({ t: 'pairs', r: k, c: col });
    if (v === 'Y' || (v === 'YN' && settings.das)) {
      return {
        action: 'P', cat: 'pair', desc: `Pair of ${pairName(k)} ${vs}`, cells,
        note: v === 'YN' ? 'Y/N on the chart — split because DAS is on.' : '',
      };
    }
    cat = 'pair';
    prefix = `Pair of ${pairName(k)} ${vs}: don't split${v === 'YN' ? ' (Y/N, no DAS)' : ''}, play it as ${soft ? 'soft' : 'hard'} ${total}. `;
  } else if (avail.short && avail.short.P) {
    // A pair the chart would split, but the bankroll can't cover the second bet
    const k = pairKey(hand.cards[0]);
    const v = PAIRS[k][col];
    if (v === 'Y' || (v === 'YN' && settings.das)) {
      cells.push({ t: 'pairs', r: k, c: col });
      cat = 'pair';
      prefix = `Pair of ${pairName(k)} ${vs}: chart says split, but you don’t have the chips — play it as ${soft ? 'soft' : 'hard'} ${total}. `;
    }
  }

  // 2. Late surrender
  if (avail.R && !soft && SURR[total]) {
    if (SURR[total][col] === 'R') {
      cells.push({ t: 'surr', r: total, c: col });
      return { action: 'R', cat: 'surrender', desc: `Hard ${total} ${vs}`, cells, note: '' };
    }
  }

  // 3. Soft totals
  if (soft) {
    if (total >= 20) {
      cells.push({ t: 'soft', r: 20, c: col });
      return { action: 'S', cat: cat || 'soft', desc: prefix ? prefix.trim() : `Soft ${total} ${vs}`, cells, note: '', prefixed: !!prefix };
    }
    if (total <= 12) {
      // A,A that can't be split again
      return { action: 'H', cat: cat || 'soft', desc: `Soft ${total} ${vs}`, cells, note: 'Soft 12 always hits.' };
    }
    const v = SOFT[total][col];
    cells.push({ t: 'soft', r: total, c: col });
    let action = v, note = '';
    if (v === 'D') { action = avail.D ? 'D' : 'H'; if (!avail.D) note = `Chart says Double, but ${cantDouble(avail)} → Hit.`; }
    if (v === 'Ds') { action = avail.D ? 'D' : 'S'; if (!avail.D) note = `Chart says Ds, but ${cantDouble(avail)} → Stand.`; }
    return { action, cat: cat || 'soft', desc: prefix ? prefix.trim() : `Soft ${total} ${vs}`, cells, note, prefixed: !!prefix };
  }

  // 4. Hard totals
  const r = total >= 17 ? 17 : total <= 8 ? 8 : total;
  const v = HARD[r][col];
  cells.push({ t: 'hard', r, c: col });
  let action = v, note = '';
  if (v === 'D') { action = avail.D ? 'D' : 'H'; if (!avail.D) note = `Chart says Double, but ${cantDouble(avail)} → Hit.`; }
  if (settings.surrender && !avail.R && SURR[total] && SURR[total][col] === 'R' && action === 'H') {
    note = (note ? note + ' ' : '') + 'Surrender is only allowed on your original two cards → Hit.';
  }
  return { action, cat: cat || 'hard', desc: prefix ? prefix.trim() : `Hard ${total} ${vs}`, cells, note, prefixed: !!prefix };
}

/* =========================================================================
   Grading
   ========================================================================= */
// sit = snapshot of the situation, kept so a mistake can be replayed after the shoe
function grade(rec, chosen, sit) {
  const ok = rec.action === chosen;
  state.lastCells = rec.cells;

  if (!state.retrying) {
    const log = state.shoeLog;
    stats.decisions++;
    log.decisions++;
    stats.byCat[rec.cat].n++;
    if (ok) {
      stats.correct++;
      log.correct++;
      stats.byCat[rec.cat].c++;
      stats.streak++;
      stats.best = Math.max(stats.best, stats.streak);
    } else {
      stats.streak = 0;
      stats.mistakes.unshift({ desc: rec.desc, chose: chosen, correct: rec.action });
      stats.mistakes = stats.mistakes.slice(0, 15);
      log.mistakes.push({ ...sit, rec, chose: chosen });
    }
    save();
  }

  if (!settings.showTips) {
    setFeedback('info', `<span class="muted">You ${ACTION_VERB[chosen]}.</span>`);
    return ok;
  }
  const retry = !ok && retryOnMistake() ? ' <i>Try again.</i>' : '';
  setFeedback(ok ? 'ok' : 'bad', verdictHTML(rec, chosen, ok, retry));
  renderChart();
  return ok;
}

// Retrying would give the mistake away, so it only applies while tips are shown
const retryOnMistake = () => settings.stopOnMistake && settings.showTips;

function verdictHTML(rec, chosen, ok, tail = '') {
  const head = rec.prefixed ? rec.desc : `${rec.desc}:`;
  return ok
    ? `<span class="big">✓ Correct</span> ${head} <b>${ACTION_NAME[rec.action]}</b>. ${rec.note || ''}${tail}`
    : `<span class="big">✗ Wrong</span> ${head} correct play is <b>${ACTION_NAME[rec.action]}</b> — you ${ACTION_VERB[chosen]}. ${rec.note || ''}${tail}`;
}

// Everything needed to put a decision back on the table later
const copyCard = (c) => ({ rank: c.rank, suit: c.suit });
function snapshot(hand, avail, extra = {}) {
  return {
    kind: 'play', up: copyCard(state.dealer[0]), cards: hand.cards.map(copyCard),
    avail: { ...avail }, isSplit: hand.isSplit, showR: settings.surrender, ...extra,
  };
}

/* =========================================================================
   Game flow
   ========================================================================= */
// Gives the table `ms` to move. False if the game was restarted, or left for another table, meanwhile.
async function pause(ms) {
  const { round } = state;
  if (!settings.fast) await new Promise((r) => setTimeout(r, ms));
  return state.round === round;
}
const cur = () => state.hands[state.active];
const isBlackjack = (h) => h.cards.length === 2 && !h.isSplit && evaluate(h.cards).total === 21;

function deal() {
  if (!['idle', 'done'].includes(state.phase)) return;
  if (!state.pendingReshuffle && shoeFinished()) { showShoeEnd(); return; }
  if (settings.chips) {
    const why = betProblem();
    if (why) { toast(why); return; }
  }
  if (state.pendingReshuffle) startShoe('New shoe — shuffled, count reset to 0');

  state.roundBet = settings.chips ? betTotal() : 0;
  state.roundMoney = 0;
  state.dealer = [];
  state.hands = [newHand()];
  state.active = 0;
  state.holeHidden = true;
  state.insuranceBet = 0;
  state.retrying = false;
  state.check = '';
  countCheckMsg = { cls: '', text: '' };
  stats.hands++;
  state.shoeLog.hands++;

  const h = state.hands[0];
  h.cards.push(draw());
  state.dealer.push(draw());
  h.cards.push(draw());
  state.dealer.push(draw(false)); // hole card isn't counted until revealed

  setFeedback('info', '<span class="muted">Good luck.</span>');
  startHand();
}

// Waits for the cards to land, then asks for the first decision
async function startHand() {
  state.phase = 'dealer'; // nothing to press yet
  state.next = startHand;
  render();
  if (!(await pause(landsIn(tableCards())))) return;
  if (state.dealer[0].rank !== 'A' || !settings.insurance) { afterInsurance(); return; }
  state.phase = 'insurance';
  setFeedback('info', `Dealer shows an Ace. <b>${isBlackjack(state.hands[0]) ? 'Even money?' : 'Insurance?'}</b>`);
  render();
}

const insuranceAdvice = (even) => ({
  action: 'N', cat: 'insurance', cells: [],
  desc: even ? 'Even money vs dealer Ace' : 'Insurance vs dealer Ace',
  note: 'Never take insurance or even money with basic strategy.',
});

function decideInsurance(take) {
  if (state.phase !== 'insurance') return;
  if (take && !canAfford(0.5)) return; // insurance costs half the bet
  const even = isBlackjack(state.hands[0]);
  const rec = insuranceAdvice(even);
  const chosen = take ? 'Y' : 'N';
  const ok = grade(rec, chosen, snapshot(state.hands[0], { Y: true, N: true }, { kind: 'insurance', even }));
  if (!ok && retryOnMistake()) { state.retrying = true; render(); return; }
  state.retrying = false;
  if (mp) { mp.play(chosen); return; }
  if (take) state.insuranceBet = 0.5;
  afterInsurance(true);
}

async function afterInsurance(keepFeedback = false) {
  const h = state.hands[0];
  const dealerBJ = evaluate(state.dealer).total === 21;
  const playerBJ = isBlackjack(h);
  let units = 0;

  state.phase = 'dealer';
  state.next = () => afterInsurance(keepFeedback);
  if (mayHaveBlackjack(state.dealer[0])) {
    state.check = 'checking';
    state.checkAt = performance.now();
    render();
    if (!(await pause(MOTION.peek))) return;
    state.check = dealerBJ ? '' : 'clear';
  }
  if ((dealerBJ || playerBJ) && !(await flipHole())) return;

  if (state.insuranceBet) units += dealerBJ ? state.insuranceBet * 2 : -state.insuranceBet;

  if (dealerBJ) {
    h.done = true;
    h.result = playerBJ ? 'push' : 'lose';
    h.resultText = playerBJ ? 'Push' : 'Dealer BJ';
    units += playerBJ ? 0 : -1;
    finishRound(units, keepFeedback ? null : 'Dealer has blackjack. No decision this hand.');
    return;
  }
  if (playerBJ) {
    h.done = true;
    h.result = 'win';
    h.resultText = 'Blackjack!';
    units += 1.5;
    finishRound(units, keepFeedback ? null : 'Blackjack! Pays 3:2. No decision this hand.');
    return;
  }
  addUnits(units);
  state.insuranceBet = 0; // settled (lost) above, so it's no longer on the table
  state.phase = 'player';
  if (!keepFeedback) setFeedback('info', '<span class="muted">Your move.</span>');
  render();
}

function addUnits(u) {
  stats.units += u;
  state.shoeLog.units += u;
  if (state.roundBet && u) {
    const c = Math.round(u * state.roundBet);
    money.bank += c;
    state.roundMoney += c;
    state.shoeLog.money += c;
  }
}

function act(action) {
  if (state.phase === 'review') { reviewAnswer(action); return; }
  if (state.phase === 'insurance') {
    if (action === 'Y' || action === 'N') decideInsurance(action === 'Y');
    return;
  }
  if (state.phase !== 'player') return;
  const hand = cur();
  const avail = available(hand);
  if (!avail[action]) return;

  const rec = correctAction(hand, state.dealer[0], avail);
  const ok = grade(rec, action, snapshot(hand, avail));
  if (!ok && retryOnMistake()) { state.retrying = true; render(); return; }
  state.retrying = false;
  if (mp) { mp.play(action); return; } // the host deals the cards

  switch (action) {
    case 'H':
      hand.cards.push(draw());
      if (evaluate(hand.cards).total >= 21) hand.done = true;
      break;
    case 'S':
      hand.done = true;
      break;
    case 'D':
      hand.bet *= 2;
      hand.doubled = true;
      hand.cards.push(draw());
      hand.done = true;
      break;
    case 'P':
      split();
      break;
    case 'R':
      hand.surrendered = true;
      hand.done = true;
      break;
  }
  advance();
}

function split() {
  const h = cur();
  const second = h.cards.pop();
  const aces = h.cards[0].rank === 'A';
  const nh = newHand([second], h.bet);
  h.isSplit = nh.isSplit = true;
  state.hands.splice(state.active + 1, 0, nh);
  h.cards.push(draw());
  if (aces) {
    // Split aces get one card each and stand
    h.splitAces = nh.splitAces = true;
    nh.cards.push(draw());
    h.done = nh.done = true;
  } else if (evaluate(h.cards).total >= 21) {
    h.done = true;
  }
}

function advance() {
  while (state.active < state.hands.length && cur().done) {
    state.active++;
    if (state.active < state.hands.length) {
      const h = cur();
      if (h.cards.length === 1) {
        h.cards.push(draw());
        if (evaluate(h.cards).total >= 21) h.done = true;
      }
    }
  }
  if (state.active >= state.hands.length) dealerTurn();
  else render();
}

const mayHaveBlackjack = (up) => up.rank === 'A' || isTen(up);

// Turns the hole card over slowly. It counts, and shows in the total, once it has landed.
async function flipHole() {
  if (!state.holeHidden) return true;
  state.dealer[1]._flip = performance.now();
  render();
  if (!(await pause(MOTION.flip))) return false;
  revealHole();
  render();
  return true;
}

async function dealerTurn() {
  state.phase = 'dealer';
  state.active = -1;
  state.next = dealerTurn;
  render();
  if (!(await pause(landsIn(tableCards()) + MOTION.rest))) return;
  if (!(await flipHole())) return;

  const live = state.hands.some((h) => !h.surrendered && evaluate(h.cards).total <= 21);
  while (live) {
    const { total, soft } = evaluate(state.dealer);
    if (total > 17 || (total === 17 && !(soft && settings.h17))) break;
    if (!(await pause(MOTION.rest))) return;
    state.dealer.push(draw());
    render();
    if (!(await pause(landsIn(state.dealer)))) return;
  }
  if (await pause(MOTION.rest)) resolve();
}

function restartGame() {
  const ok = confirm('Restart the game?\n\nThis shuffles a new shoe, resets the count to 0, clears the table and resets all your stats and your bankroll.');
  if (!ok) return;
  state.round++;
  Object.assign(state, {
    phase: 'idle', dealer: [], hands: [], active: 0, holeHidden: true,
    insuranceBet: 0, retrying: false, lastCells: [], review: null, check: '',
  });
  stats = freshStats();
  resetBankroll();
  countCheckMsg = { cls: '', text: '' };
  save();
  startShoe('Game restarted — new shoe, stats cleared');
  closeOverlays();
  setFeedback('info', '<span class="muted">Press <kbd>Space</kbd> or “Deal” to start.</span>');
  renderChart();
  render();
}

function resolve() {
  const d = evaluate(state.dealer).total;
  const dBust = d > 21;
  let units = 0;
  for (const h of state.hands) {
    const p = evaluate(h.cards).total;
    if (h.surrendered) { h.result = 'lose'; h.resultText = 'Surrendered'; units -= h.bet / 2; }
    else if (p > 21) { h.result = 'lose'; h.resultText = 'Bust'; units -= h.bet; }
    else if (dBust || p > d) { h.result = 'win'; h.resultText = 'Win'; units += h.bet; }
    else if (p < d) { h.result = 'lose'; h.resultText = 'Lose'; units -= h.bet; }
    else { h.result = 'push'; h.resultText = 'Push'; }
  }
  finishRound(units, null);
}

// Each player hand counts separately (a split gives two results)
function tallyHands() {
  for (const h of state.hands) {
    if (h.result === 'win') stats.wins++;
    else if (h.result === 'lose') stats.losses++;
    else if (h.result === 'push') stats.pushes++;
    if (h.resultText === 'Blackjack!') stats.blackjacks++;
  }
}

function finishRound(units, msg) {
  addUnits(units);
  tallyHands();
  state.phase = 'done';
  state.active = -1;
  if (state.roundBet) fitBet();
  save();
  if (msg) setFeedback('info', msg);
  if (shoeOver()) toast('Cut card reached — that was the last hand of this shoe');
  if (state.roundBet && busted()) toast(`Out of chips — rebuy ${fmtMoney(startBank())} to keep playing`);
  render();
}

/* =========================================================================
   End of shoe & mistake review
   ========================================================================= */
const END_PHASES = ['shoeEnd', 'review', 'reviewDone'];
const cloneCard = (c) => ({ rank: c.rank, suit: c.suit, id: ++cardId });
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const shortDesc = (desc) => desc.replace(/:.*$/, '');

function showShoeEnd() {
  Object.assign(state, { phase: 'shoeEnd', dealer: [], hands: [], active: -1, review: null, lastCells: [], check: '' });
  renderChart();
  render();
}

function newShoe() {
  Object.assign(state, {
    phase: 'idle', dealer: [], hands: [], active: 0, holeHidden: true,
    insuranceBet: 0, retrying: false, lastCells: [], review: null,
  });
  startShoe('New shoe — shuffled, count reset to 0');
  renderChart();
  deal();
}

function startReview(items) {
  if (!items.length) return;
  state.review = { items, i: 0, answered: null, results: [] };
  state.phase = 'review';
  showReviewItem();
}

// Puts the mistake back on the table exactly as it was (hole card face down)
function showReviewItem() {
  const r = state.review;
  const m = r.items[r.i];
  r.answered = null;
  state.dealer = [cloneCard(m.up), { rank: '?', suit: '', id: ++cardId }];
  state.holeHidden = true;
  state.hands = [Object.assign(newHand(m.cards.map(cloneCard)), { isSplit: m.isSplit, label: m.isSplit ? 'split hand' : '' })];
  state.active = 0;
  state.lastCells = [];
  const ask = m.kind === 'insurance'
    ? `Dealer shows an Ace. <b>${m.even ? 'Even money' : 'Insurance'}?</b>`
    : 'What’s the right play?';
  setFeedback('info', `<span class="big">Mistake ${r.i + 1} of ${r.items.length}</span> ${ask}`);
  renderChart();
  render();
}

// Review answers are practice: they don't touch your stats
function reviewAnswer(action) {
  const r = state.review;
  if (!r || r.answered !== null) return;
  const m = r.items[r.i];
  if (!m.avail[action]) return;
  const ok = action === m.rec.action;
  r.answered = action;
  r.results[r.i] = ok;
  state.lastCells = m.rec.cells;
  const h = state.hands[0];
  h.result = ok ? 'win' : 'lose';
  h.resultText = ok ? 'Fixed' : 'Missed';
  const then = !ok && action === m.chose ? 'Same play as in the shoe.' : `In the shoe you ${ACTION_VERB[m.chose]}.`;
  setFeedback(ok ? 'ok' : 'bad', verdictHTML(m.rec, action, ok, ` <span class="muted">${then}</span>`));
  renderChart();
  render();
}

function nextReview() {
  const r = state.review;
  if (!r || r.answered === null) return;
  if (r.i < r.items.length - 1) { r.i++; showReviewItem(); return; }
  Object.assign(state, { phase: 'reviewDone', dealer: [], hands: [], active: -1 });
  render();
}

const missedInReview = () => (state.review ? state.review.items.filter((_, i) => !state.review.results[i]) : []);

function primaryAction() {
  if (mp) mpPrimary();
  else if (state.phase === 'shoeEnd' || state.phase === 'reviewDone') newShoe();
  else if (state.phase === 'review') nextReview();
  else if (busted()) rebuy();
  else deal();
}

function command(a) {
  switch (a) {
    case 'deal': deal(); break;
    case 'newshoe': newShoe(); break;
    case 'review': startReview(state.shoeLog.mistakes); break;
    case 'retry': startReview(missedInReview()); break;
    case 'next': nextReview(); break;
    case 'exit': showShoeEnd(); break;
    case 'restart': restartGame(); break;
    case 'rebuy': rebuy(); break;
    case 'betundo': betUndo(); break;
    case 'betclear': betClear(); break;
    case 'betx2': betDouble(); break;
    case 'betmin': betMin(); break;
    default:
      if (a.startsWith('mp-')) mpCommand(a.slice(3));
      else if (a.startsWith('chip')) addChip(Number(a.slice(4)));
      else act(a);
  }
}

/* =========================================================================
   Rendering
   ========================================================================= */
const $ = (id) => document.getElementById(id);

// For parts with buttons: leaves them alone unless something changed, so a redraw can't swallow a click
function setHTML(el, html) {
  if (el.drawn === html) return;
  el.drawn = html;
  el.innerHTML = html;
}

/* ---------- Card motion ----------
   Each card remembers when it leaves the shoe (_in) and when it turns over (_flip). Drawing the table again
   halfway picks the animation up at the same point, so nothing restarts or gets cut off.
   Times are in milliseconds; styles.css gets them from here. */
const MOTION = {
  gap: 170, // between two cards leaving the shoe
  fly: 520, // from the shoe to the hand
  flip: 750, // the dealer's hidden card turning over
  peek: 1500, // the dealer checking for blackjack
  rest: 250, // a beat between the dealer's steps
};
const moving = () => !!mp || !settings.fast; // a multiplayer table runs at the host's pace
const until = (t) => Math.round(t - performance.now());
const landsIn = (cards) => Math.max(0, ...cards.map((c) => until(c._in + MOTION.fly)));
const tableHands = () => (mp && mp.view ? mp.view.seats.flatMap((s) => s.hands) : state.hands);
const tableCards = () => [...tableHands().flatMap((h) => h.cards), ...state.dealer];

/* Sounds: a card leaving the shoe, and the dealer peeking at the hole card */
const SOUNDS = {
  deal: { src: 'sounds/oxidvideos-taking-playing-card-522520.mp3', volume: 0.6 },
  check: { src: 'sounds/oxidvideos-taking-playing-card-2-522516.mp3', volume: 1 },
};
const SOUND_LEAD = 0.18; // both files open with ~0.19 s of silence: skip it, so the sound lands with the card
const sound = { ctx: null, buffers: {}, tags: {}, waking: false };

function loadSounds() {
  const AC = window.AudioContext || window.webkitAudioContext;
  // Web Audio plays on time and on phones, but it needs fetch(), which a page opened as a file can't use
  if (AC && location.protocol.startsWith('http')) {
    sound.ctx = new AC();
    Object.entries(SOUNDS).forEach(([name, s]) => {
      fetch(s.src).then((r) => r.arrayBuffer()).then((data) => sound.ctx.decodeAudioData(data))
        .then((buf) => { sound.buffers[name] = buf; }).catch(() => {});
    });
  }
  // Browsers keep sound off until the first click or key press
  const wake = () => {
    if (!sound.ctx || sound.ctx.state === 'running' || sound.waking) return;
    sound.waking = true;
    sound.ctx.resume().catch(() => {}).finally(() => { sound.waking = false; });
  };
  ['pointerdown', 'keydown'].forEach((type) => document.addEventListener(type, wake, true));
}

function playSound(name) {
  if (!settings.sound || document.hidden) return;
  const { src, volume } = SOUNDS[name];
  const buf = sound.buffers[name];
  if (buf) {
    if (sound.ctx.state !== 'running' && !sound.waking) return; // while waking up, it plays as soon as it's on
    const node = sound.ctx.createBufferSource();
    const gain = sound.ctx.createGain();
    node.buffer = buf;
    gain.gain.value = volume;
    node.connect(gain).connect(sound.ctx.destination);
    node.start(0, SOUND_LEAD);
    return;
  }
  // Plain <audio>: a few of each, so a quick deal can overlap
  const tags = sound.tags[name] ||= [0, 1, 2, 3].map(() => Object.assign(new Audio(src), { preload: 'auto', volume }));
  const tag = tags.find((t) => t.paused) || tags[0];
  tag.currentTime = SOUND_LEAD;
  tag.play().catch(() => {});
}

// Gives new cards their turn to leave the shoe, in dealing order: one each, the dealer last, then again
let shoeFree = 0;
function sendCards() {
  const places = [...tableHands().map((h) => h.cards), state.dealer];
  const most = Math.max(...places.map((cards) => cards.length));
  const quiet = state.phase === 'review';
  let fresh = false;
  for (let i = 0; i < most; i++) {
    for (const cards of places) {
      const c = cards[i];
      if (!c || c._in !== undefined) continue;
      c._in = moving() ? Math.max(performance.now(), shoeFree) : -Infinity;
      if (!moving()) fresh = true;
      else if (!quiet) {
        shoeFree = c._in + MOTION.gap;
        // a card can be gone by then (left the table, restarted)
        setTimeout(() => { if (tableCards().includes(c)) playSound('deal'); }, until(c._in));
      }
    }
  }
  if (fresh && !quiet) playSound('deal'); // fast dealer: the cards are all out at once
}

// Starts the flights once the cards are in place and their distance from the shoe is known
function flyCards() {
  const cards = [...document.querySelectorAll('#table [data-fly]')];
  if (!cards.length) return;
  const mouth = $('shoeMouth').getBoundingClientRect();
  const paths = cards.map((el) => {
    const r = el.getBoundingClientRect();
    const scale = r.width / el.offsetWidth || 1;
    return [(mouth.x - r.x - r.width / 2) / scale, (mouth.y - r.y - r.height / 2) / scale];
  });
  cards.forEach((el, i) => {
    el.style.setProperty('--dx', `${paths[i][0]}px`);
    el.style.setProperty('--dy', `${paths[i][1]}px`);
    el.style.setProperty('--delay', `${el.dataset.fly}ms`);
    el.classList.add('fly');
  });
}

// Shrinks a row that has outgrown its spot (splits, lots of hits)
function fitRow(row) {
  if (!row || !row.offsetWidth) return;
  const k = Math.min(1, row.parentElement.clientWidth / row.offsetWidth);
  row.style.transform = k < 1 ? `scale(${k})` : '';
}

// The total waits for the cards, so it doesn't give them away
function totalTag(cards) {
  const ms = landsIn(cards);
  return `<span class="total${ms ? ' late' : ''}" style="--delay:${ms}ms">${totalLabel(cards)}</span>`;
}

function cardHTML(c, hidden = false, checking = false) {
  let cls = 'card';
  let attrs = '';
  if (until(c._in + MOTION.fly) > 0) attrs = `data-fly="${until(c._in)}"`;
  if (hidden && c._flip !== undefined) {
    hidden = false;
    if (until(c._flip + MOTION.flip) > 0) { cls += ' turning'; attrs = `style="--delay:${until(c._flip)}ms"`; }
  }
  if (hidden) {
    if (checking) { cls += ' peek'; attrs = `style="--delay:${until(state.checkAt)}ms"`; }
    return `<div class="${cls} back" ${attrs}></div>`;
  }
  if (c.suit === '♥' || c.suit === '♦') cls += ' red';
  let tag = '';
  if (settings.showCount && settings.showTags) {
    const v = hiLo(c) * settings.countSign;
    tag = `<div class="tag ${v > 0 ? 'pos' : v < 0 ? 'neg' : ''}">${v > 0 ? '+1' : v < 0 ? '−1' : '0'}</div>`;
  }
  return `<div class="${cls}" ${attrs}>${tag}
    <div class="tl">${c.rank}<span>${c.suit}</span></div>
    <div class="mid">${c.suit}</div>
    <div class="br">${c.rank}<span>${c.suit}</span></div></div>`;
}

function totalLabel(cards) {
  const { total, soft } = evaluate(cards);
  if (total > 21) return `Bust ${total}`;
  return soft && total < 21 ? `Soft ${total}` : `${total}`;
}

function fmtUnits(u) {
  const s = Number.isInteger(u) ? String(u) : u.toFixed(1);
  return u > 0 ? `+${s}` : s;
}
const fmtCount = (v) => (v > 0 ? `+${v}` : `${v}`);

const DEALER_NOTES = {
  checking: '<span class="dealer-note checking">Checking for blackjack<i>.</i><i>.</i><i>.</i></span>',
  clear: '<span class="dealer-note clear">No blackjack</span>',
};

function render() {
  sendCards();

  // Dealer
  $('dealerCards').innerHTML = state.dealer.map((c, i) => cardHTML(c, i === 1 && state.holeHidden, state.check === 'checking')).join('');
  $('dealerTotal').innerHTML = state.dealer.length ? totalTag(state.holeHidden ? [state.dealer[0]] : state.dealer) : '';
  const note = $('dealerNote');
  if (note.dataset.check !== state.check) { // only when it changes, so its animation runs once
    note.dataset.check = state.check;
    note.innerHTML = DEALER_NOTES[state.check] || '';
    if (state.check === 'checking' && until(state.checkAt) > -MOTION.peek / 2) playSound('check');
  }

  // Player hands
  const multi = state.hands.length > 1;
  const cash = state.roundBet && (IN_ROUND.includes(state.phase) || state.phase === 'done');
  $('playerHands').innerHTML = `<div class="hands-row">${state.hands.map((h, i) => {
    const active = state.phase === 'player' && i === state.active;
    const cls = ['hand', active && (multi || mp) ? 'active' : '', state.phase === 'player' && multi && !active ? 'dim' : ''].join(' ');
    const betTag = cash ? `<span class="bet-tag">${fmtMoney(h.bet * state.roundBet)}${h.doubled ? ' · 2×' : ''}</span>` : '';
    const tags = [h.doubled && !cash ? '2× bet' : '', h.label || ''].filter(Boolean).map((t) => `<span>${t}</span>`).join('');
    const res = h.result ? `<span class="result ${h.result}">${h.resultText}</span>` : '';
    return `<div class="${cls}">
      <div class="cards">${h.cards.map((c) => cardHTML(c)).join('')}</div>
      <div class="hand-meta">${totalTag(h.cards)}${betTag}${tags}${res}</div>
    </div>`;
  }).join('')}</div>`;

  renderBet();
  renderSummary();
  renderActions();
  renderStats();
  renderCount();
  renderShoe();
  if (mp) renderMp();
  if ($('chartOverlay').classList.contains('open')) renderChart(); // keep its best move current

  document.querySelectorAll('#dealerCards, .hands-row').forEach(fitRow);
  flyCards();
}

const insuranceButtons = (canTake = true) => `
  <button class="btn no" data-act="N">No thanks <kbd>N</kbd></button>
  <button class="btn yes" data-act="Y" ${canTake ? '' : 'disabled title="Not enough chips to cover insurance"'}>Take it <kbd>Y</kbd></button>`;

function renderBet() {
  const el = $('betArea');
  const show = settings.chips && !END_PHASES.includes(state.phase);
  el.hidden = !show;
  if (!show) return;

  const set = chipSet();
  const betting = canBet();
  const live = IN_ROUND.includes(state.phase);
  const total = betTotal();
  const cap = Math.min(set.max, money.bank);
  const session = money.bank - money.buyIn;
  const sign = (v) => (v > 0 ? 'pos' : v < 0 ? 'neg' : '');
  el.classList.toggle('locked', !betting);

  // Bet circle
  const stack = displayStack(money.bet);
  const shown = stack.slice(0, 8);
  const more = stack.length > shown.length ? `<span class="stack-more">+${stack.length - shown.length}</span>` : '';
  const spot = total
    ? `<div class="stack">${shown.map((c, i) => chipHTML(c, { cls: 'sm', style: `bottom:${i * 5}px` })).join('')}${more}</div>`
    : '<span class="spot-empty">Bet</span>';

  let amt = total ? fmtMoney(total) : '—';
  let note = '';
  if (live && state.roundBet) {
    const inPlay = committedCents();
    if (inPlay !== state.roundBet) { amt = fmtMoney(inPlay); note = 'total in play'; }
  } else if (live) note = 'bet starts next hand';
  else if (busted()) note = 'out of chips';
  else if (total < set.min) note = `table minimum ${fmtMoney(set.min)}`;
  else if (total > money.bank) note = 'more than your bankroll';

  const result = state.phase === 'done' && state.roundBet
    ? `<div><span>This hand</span><b class="${sign(state.roundMoney)}">${fmtMoney(state.roundMoney, true)}</b></div>`
    : '';

  // Chip tray (dimmed while a hand is being played)
  const tray = set.chips.map((c, i) => chipHTML(c, {
    act: `chip${i}`, key: i < 9 ? i + 1 : '', cls: betting && total + c > cap ? 'off' : '',
    title: `${fmtMoney(c)} chip — click to add, right-click or Shift-click to remove`,
  })).join('');
  const ctl = (a, label, off) => `<button class="bet-ctl" data-act="${a}" ${off ? 'disabled' : ''}>${label}</button>`;
  const empty = !money.bet.length;
  const ctls = ctl('betundo', 'Undo', !betting || empty)
    + ctl('betclear', 'Clear', !betting || empty)
    + ctl('betx2', '×2', !betting || empty || total * 2 > cap)
    + ctl('betmin', 'Min', !betting);

  setHTML(el, `
    <div class="bet-info left">
      <div><span>Bankroll</span><b>${fmtMoney(money.bank)}</b></div>
      <div><span>Session</span><b class="${sign(session)}">${fmtMoney(session, true)}</b></div>
    </div>
    <div class="bet-center">
      <button class="bet-spot" data-act="betundo" title="${betting && total ? 'Click to take back the last chip' : ''}">${spot}</button>
      <div class="bet-amt">${amt}</div>
      <div class="bet-note">${note}</div>
    </div>
    <div class="bet-info right">
      <div><span>Table</span><b>${fmtMoney(set.min)}–${fmtMoney(set.max)}</b></div>
      ${result}
    </div>
    <div class="tray">${tray}<div class="tray-ctls">${ctls}</div></div>`);
}

function playButtons(a, showR) {
  const custom = CUSTOM_BUTTONS.map((k) => {
    const { label, color, key } = settings.buttons[k];
    return `<button class="btn" style="background:${color};color:${inkOn(color)}" data-act="${k}" ${a[k] ? '' : 'disabled'}>${esc(label)} <kbd>${esc(keyName(key))}</kbd></button>`;
  }).join('');
  return custom + (showR ? `<button class="btn surrender" data-act="R" ${a.R ? '' : 'disabled'}>Surrender <kbd>R</kbd></button>` : '');
}

const renderActions = () => setHTML($('actions'), actionsHTML());

function actionsHTML() {
  const btn = (act, cls, label, key) => `<button class="btn ${cls}" data-act="${act}">${label} <kbd>${key}</kbd></button>`;
  switch (state.phase) {
    case 'insurance': return insuranceButtons(canAfford(0.5));
    case 'player': return playButtons(available(cur()), settings.surrender);
    case 'dealer': return '';
    case 'review': {
      const r = state.review;
      const m = r.items[r.i];
      const last = r.i === r.items.length - 1;
      return (r.answered === null
        ? (m.kind === 'insurance' ? insuranceButtons() : playButtons(m.avail, m.showR))
        : btn('next', 'deal', last ? 'Finish review' : 'Next mistake', 'Space'))
        + btn('exit', 'ghost', 'Exit review', 'Esc');
    }
    case 'shoeEnd': {
      const n = state.shoeLog.mistakes.length;
      return (n ? btn('review', 'review', `Review ${plural(n, 'mistake')}`, 'R') : '')
        + btn('newshoe', 'deal', 'New shoe', 'Space');
    }
    case 'reviewDone': {
      const n = missedInReview().length;
      return (n ? btn('retry', 'review', `Retry ${plural(n, 'missed hand')}`, 'R') : '')
        + btn('newshoe', 'deal', 'New shoe', 'Space');
    }
    default: {
      if (busted()) return btn('rebuy', 'deal', `Rebuy ${fmtMoney(startBank())}`, 'Space');
      if (mp) return mpBetActions(btn);
      const finished = state.phase === 'done' && shoeOver();
      const label = finished ? 'Shoe finished — see results'
        : state.phase === 'idle' ? 'Deal' : 'Deal next hand';
      const amt = settings.chips && !finished && betTotal() ? ` · ${fmtMoney(betTotal())}` : '';
      return btn('deal', 'deal', label + amt, 'Space');
    }
  }
}

function renderSummary() {
  const on = state.phase === 'shoeEnd' || state.phase === 'reviewDone';
  $('table').classList.toggle('summary-mode', on);
  const el = $('summary');
  if (!on) { el.innerHTML = ''; return; }
  const restart = '<button class="link" data-act="restart">Restart the whole game instead (also clears your stats)</button>';

  if (state.phase === 'shoeEnd') {
    const L = state.shoeLog;
    const n = L.mistakes.length;
    const acc = L.decisions ? `${Math.round((L.correct / L.decisions) * 100)}%` : '–';
    const byCat = {};
    L.mistakes.forEach((m) => (byCat[m.rec.cat] = (byCat[m.rec.cat] || 0) + 1));
    const tile = (v, label, cls = '') => `<div><b class="${cls}">${v}</b><span>${label}</span></div>`;
    el.innerHTML = `
      <div class="sum-kicker">Cut card reached</div>
      <div class="sum-title">Shoe complete</div>
      <div class="sum-tiles">
        ${tile(L.hands, 'Hands')}${tile(L.decisions, 'Decisions')}${tile(acc, 'Accuracy')}
        ${settings.chips
          ? tile(fmtMoney(L.money, true), 'Net', L.money > 0 ? 'pos' : L.money < 0 ? 'neg' : '')
          : tile(fmtUnits(L.units), 'Net units', L.units > 0 ? 'pos' : L.units < 0 ? 'neg' : '')}
      </div>
      ${n
        ? `<div class="sum-sub">You made <b>${plural(n, 'mistake')}</b> this shoe. Go back through them, or shuffle up and keep playing.</div>
           <div class="sum-cats">${CATS.filter((c) => byCat[c]).map((c) => `<span>${CAT_NAME[c]} · ${byCat[c]}</span>`).join('')}</div>`
        : '<div class="sum-sub"><b>Perfect shoe</b>: not a single mistake.</div>'}
      ${restart}`;
    return;
  }

  const total = state.review.items.length;
  const missed = missedInReview();
  const right = total - missed.length;
  const allText = total === 1 ? 'You got it right the second time.' : `You got all ${total} right the second time.`;
  el.innerHTML = `
    <div class="sum-kicker">Mistake review</div>
    <div class="sum-title">${missed.length ? `${right} of ${total} right` : 'All fixed!'}</div>
    <div class="sum-sub">${missed.length ? `Still missing ${plural(missed.length, 'hand')}:` : allText}</div>
    ${missed.length ? `<ul class="sum-list">${missed.map((m) => `<li>
        <span class="m-hand">${shortDesc(m.rec.desc)}</span>
        <span class="muted">${m.cards.map((c) => c.rank + c.suit).join(' ')}</span><br>
        should <span class="m-good">${ACTION_NAME[m.rec.action].toLowerCase()}</span></li>`).join('')}</ul>` : ''}
    ${restart}`;
}

function renderStats() {
  $('statHands').textContent = stats.hands;
  $('statAcc').textContent = stats.decisions ? `${Math.round((stats.correct / stats.decisions) * 100)}%` : '–';
  $('statStreak').textContent = stats.streak;
  $('statBest').textContent = stats.best;
  // These would give mistakes away while playing without tips
  ['statAcc', 'statStreak', 'statBest', 'catStats', 'mistakes'].forEach((id) => { $(id).parentElement.hidden = !settings.showTips; });
  $('statUnits').textContent = fmtUnits(stats.units);
  $('statWins').textContent = stats.wins;
  $('statLosses').textContent = stats.losses;
  $('statPushes').textContent = stats.pushes;
  $('chipBank').hidden = !settings.chips;
  $('statBank').textContent = fmtMoney(money.bank);

  const played = stats.wins + stats.losses + stats.pushes;
  const pct = (n) => (played ? (n / played) * 100 : 0);
  const decided = stats.wins + stats.losses;
  $('resultStats').innerHTML = played
    ? `<div class="wl-bar">
        <div class="wl-win" style="width:${pct(stats.wins)}%"></div>
        <div class="wl-push" style="width:${pct(stats.pushes)}%"></div>
        <div class="wl-lose" style="width:${pct(stats.losses)}%"></div>
      </div>
      <div class="wl-grid">
        <div><span class="dot win"></span>Won <b>${stats.wins}</b> <span class="muted">${Math.round(pct(stats.wins))}%</span></div>
        <div><span class="dot push"></span>Pushed <b>${stats.pushes}</b> <span class="muted">${Math.round(pct(stats.pushes))}%</span></div>
        <div><span class="dot lose"></span>Lost <b>${stats.losses}</b> <span class="muted">${Math.round(pct(stats.losses))}%</span></div>
        <div>Blackjacks <b>${stats.blackjacks}</b></div>
      </div>
      <div class="muted small">Win rate excluding pushes: <b>${decided ? Math.round((stats.wins / decided) * 100) : 0}%</b>. Split hands count separately.</div>`
    : '<div class="muted small">No hands finished yet.</div>';

  const shownCats = CATS.filter((c) =>
    stats.byCat[c].n > 0 || (c === 'surrender' ? settings.surrender : c === 'insurance' ? settings.insurance : true));
  $('catStats').innerHTML = shownCats.map((c) => {
    const { n, c: k } = stats.byCat[c];
    const pct = n ? Math.round((k / n) * 100) : 0;
    return `<div class="cat-row"><span class="name">${CAT_NAME[c]}</span>
      <div class="bar"><div style="width:${pct}%"></div></div>
      <span class="num">${n ? `${k}/${n} · ${pct}%` : '–'}</span></div>`;
  }).join('');

  $('mistakes').innerHTML = stats.mistakes.length
    ? stats.mistakes.map((m) => `<li><span class="m-hand">${m.desc.replace(/:.*$/, '')}</span><br>
        you <span class="m-bad">${ACTION_VERB[m.chose]}</span> → should <span class="m-good">${ACTION_NAME[m.correct].toLowerCase()}</span></li>`).join('')
    : '<li class="muted">None yet. Nice.</li>';
}

let countCheckMsg = { cls: '', text: '' };

function renderCount() {
  const el = $('countPanel');
  const rc = state.rc * settings.countSign;
  const legend = settings.countSign === 1
    ? '2–6 = +1 · 7–9 = 0 · 10–A = −1'
    : '2–6 = −1 · 7–9 = 0 · 10–A = +1';
  if (settings.showCount) {
    const tc = trueCount();
    const cls = (v) => (v > 0 ? 'pos' : v < 0 ? 'neg' : '');
    el.innerHTML = `
      <div class="panel-title">Hi-Lo count</div>
      <div class="count-grid">
        <div class="count-box"><div class="lbl">Running</div><div class="val ${cls(rc)}">${fmtCount(rc)}</div></div>
        <div class="count-box"><div class="lbl">True</div><div class="val ${cls(tc)}">${fmtCount(Math.round(tc * 10) / 10)}</div></div>
        <div class="count-box small-val"><div class="lbl">Decks left</div><div class="val">${decksRemaining().toFixed(1)}</div></div>
        <div class="count-box small-val"><div class="lbl">Cards left</div><div class="val">${state.shoe.length}</div></div>
      </div>
      <div class="count-legend">${legend}${state.holeHidden && state.dealer.length ? ' · hole card not counted until shown' : ''}</div>`;
  } else {
    el.innerHTML = `
      <div class="panel-title">Hi-Lo count (hidden)</div>
      <div class="muted small">Keep the count in your head, then check yourself. Press <kbd>C</kbd> to show it.</div>
      <form class="check-row" id="checkForm">
        <input id="countGuess" type="number" inputmode="numeric" placeholder="Running count…" autocomplete="off" />
        <button type="submit">Check</button>
      </form>
      <div class="check-msg ${countCheckMsg.cls}">${countCheckMsg.text}</div>
      <div class="count-legend">${legend}</div>`;
    $('checkForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const raw = $('countGuess').value.trim();
      if (raw === '') return;
      const g = Number(raw);
      countCheckMsg = g === rc
        ? { cls: 'ok', text: `✓ Correct — running count is ${fmtCount(rc)}.` }
        : { cls: 'bad', text: `✗ It's ${fmtCount(rc)} (you said ${fmtCount(g)}).` };
      renderCount();
    });
  }
}

function renderShoe() {
  const total = state.shoeTotal || settings.decks * 52;
  const left = state.shoe.length;
  $('shoeFill').style.width = `${(left / total) * 100}%`;
  $('shoeCut').style.left = `${100 - settings.penetration}%`;
  $('printRules').textContent = `DEALER ${settings.h17 ? 'MUST HIT SOFT 17' : 'MUST STAND ON ALL 17s'}${settings.insurance ? '  ·  INSURANCE PAYS 2 TO 1' : ''}`;
  const reviewing = state.phase === 'review'
    ? ` · reviewing mistake ${state.review.i + 1} of ${state.review.items.length}` : '';
  $('shoeText').textContent = END_PHASES.includes(state.phase)
    ? `Shoe finished — cut card reached${reviewing}`
    : `${settings.decks} deck${settings.decks > 1 ? 's' : ''} · ${left}/${total} cards left · reshuffle at ${settings.penetration}%`;
}

function setFeedback(kind, html) {
  const el = $('feedback');
  el.className = `feedback ${kind}`;
  el.innerHTML = `<div>${html}</div>`; // one flex child, so spaces between inline tags survive
  void el.offsetWidth;
  el.classList.add('pop');
}

let toastTimer;
function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

/* ---------- Strategy chart ---------- */
// The chart's answer to the decision in front of you, or null when there's nothing to decide
function currentAdvice() {
  switch (state.phase) {
    case 'player': return correctAction(cur(), state.dealer[0], available(cur()));
    case 'insurance': return insuranceAdvice(isBlackjack(state.hands[0]));
    case 'review': return state.review.answered === null ? state.review.items[state.review.i].rec : null;
    default: return null;
  }
}

let chartSpot = ''; // which best move the chart last scrolled to

// Marks the best move for the current decision, or else outlines the last decision
function renderChart(opened = false) {
  const advice = currentAdvice();
  const cells = advice ? advice.cells : state.lastCells;
  // The last cell looked up decides, except for a pair you can't afford to split
  const last = advice && advice.cells.at(-1);
  const best = last && !(last.t === 'pairs' && advice.action !== 'P') ? last : null;
  const at = (x, t, r) => !!x && x.t === t && String(x.r) === String(r);

  const chartTable = (t, title, order, data, rowLabel, cellText, cellClass) => {
    const head = `<tr><th class="rowh"></th>${COL_LABELS.map((l, c) => `<th class="${best && best.t === t && best.c === c ? 'on' : ''}">${l}</th>`).join('')}</tr>`;
    const body = order.map((r) => {
      const tds = data[r].map((v, c) => {
        const mark = at(best, t, r) && best.c === c ? ' best' : cells.some((x) => at(x, t, r) && x.c === c) ? ' hl' : '';
        return `<td class="${cellClass(v)}${mark}">${cellText(v)}</td>`;
      }).join('');
      return `<tr><th class="rowh${at(best, t, r) ? ' on' : ''}">${rowLabel(r)}</th>${tds}</tr>`;
    }).join('');
    return `<div class="chart-title">${title}</div><table class="chart">${head}${body}</table>`;
  };

  const pairs = chartTable('pairs', 'Pair splitting', PAIR_ORDER, PAIRS,
    (r) => `${r},${r}`, (v) => (v === 'YN' ? 'Y/N' : v), (v) => ({ Y: 'c-y', YN: 'c-yn', N: 'c-n' }[v]));
  const soft = chartTable('soft', 'Soft totals', SOFT_ORDER, SOFT,
    (r) => `A,${r - 11}`, (v) => v, (v) => ({ H: 'c-h', S: 'c-s', D: 'c-d', Ds: 'c-ds' }[v]));
  const hard = chartTable('hard', 'Hard totals', HARD_ORDER, HARD,
    (r) => (r === 17 ? '17+' : r === 8 ? '≤8' : r), (v) => v, (v) => ({ H: 'c-h', S: 'c-s', D: 'c-d' }[v]));
  const surr = chartTable('surr', 'Late surrender', SURR_ORDER, SURR,
    (r) => r, (v) => (v === 'R' ? 'SUR' : ''), (v) => (v === 'R' ? 'c-sur' : 'c-blank'));
  $('chartBody').innerHTML = `
    ${pairs}<div class="chart-key">Y = split · Y/N = split only if DAS allowed · N = don't split</div>
    ${soft}<div class="chart-key">D = double if allowed, otherwise hit · Ds = double if allowed, otherwise stand</div>
    ${hard}
    ${surr}
    <div class="chart-title ${advice && advice.cat === 'insurance' ? 'best-line' : ''}">Insurance or even money: don't take</div>`;

  $('bestMove').hidden = !advice;
  if (advice) {
    const color = settings.buttons[advice.action]?.color || '#c3cad3';
    $('bestMove').innerHTML = `
      <div>Best move: <span class="move" style="background:${color};color:${inkOn(color)}">${ACTION_NAME[advice.action]}</span></div>
      <div class="small">${advice.desc}${advice.note ? ` ${advice.desc.endsWith('.') ? '' : '· '}${advice.note}` : ''}</div>`;
  }
  $('chartHint').textContent = `${advice ? 'The best move for your hand is highlighted.' : 'Your last decision is outlined.'} Rows are your hand, columns are the dealer's upcard.`;

  const spot = advice ? JSON.stringify([advice.action, advice.cells]) : '';
  const target = $('chartBody').querySelector('.best, .best-line');
  if (opened && !target) $('chartOverlay').firstElementChild.scrollTop = 0;
  else if (target && (opened || spot !== chartSpot)) target.scrollIntoView({ block: 'center' });
  chartSpot = spot;
}

/* =========================================================================
   Settings UI
   ========================================================================= */
function syncSettingsUI() {
  $('setDecks').value = settings.decks;
  $('decksLabel').textContent = settings.decks;
  $('cardsLabel').textContent = `(${settings.decks * 52} cards)`;
  $('setPen').value = settings.penetration;
  $('penLabel').textContent = `${settings.penetration}%`;
  $('setShowCount').checked = settings.showCount;
  $('setShowTags').checked = settings.showTags;
  $('setCountSign').value = String(settings.countSign);
  $('setDAS').checked = settings.das;
  $('setSurrender').checked = settings.surrender;
  $('setH17').checked = settings.h17;
  $('setInsurance').checked = settings.insurance;
  $('setStop').checked = settings.stopOnMistake;
  $('setShowTips').checked = settings.showTips;
  $('btnTips').classList.toggle('on', settings.showTips);
  $('setFast').checked = settings.fast;
  $('setSound').checked = settings.sound;
  $('btnCount').classList.toggle('on', settings.showCount);

  const set = chipSet();
  const sel = $('setChipSet');
  if (!sel.options.length) {
    sel.innerHTML = CHIP_SETS.map((s) => `<option value="${s.id}">${s.name} · ${fmtMoney(s.min)}–${fmtMoney(s.max)}</option>`).join('');
  }
  $('setChips').checked = settings.chips;
  $('chipSettings').hidden = !settings.chips;
  sel.value = set.id;
  $('setBank').value = startBank() / 100;
  $('bankHint').textContent = `(suggested ${fmtMoney(set.bank)})`;
  $('chipPreview').innerHTML = `
    <div class="cp-chips">${set.chips.map((c) => chipHTML(c, { cls: 'xs' })).join('')}</div>
    <div class="small">${set.where} · ${fmtMoney(set.min)} min, ${fmtMoney(set.max)} max</div>`;

  syncButtons();

  // At a multiplayer table the rules are fixed and only the host's shoe counts
  $('mpRulesNote').hidden = !mp;
  ['setDecks', 'setPen', 'setDAS', 'setSurrender', 'setH17', 'setInsurance', 'setChips', 'setChipSet', 'setBank',
    'btnResetBank', 'btnRestart', 'btnRestart2'].forEach((id) => { $(id).disabled = !!mp; });
}

let keyFor = null; // the play button waiting for its new key

function syncButtons() {
  const rows = $('buttonRows');
  if (!rows.children.length) {
    rows.innerHTML = CUSTOM_BUTTONS.map((a) => `<div class="btn-row" data-for="${a}">
      <span>${ACTION_NAME[a]}</span>
      <input type="text" maxlength="12" data-set="label" aria-label="${ACTION_NAME[a]} button text" />
      <input type="color" data-set="color" aria-label="${ACTION_NAME[a]} button color" />
      <button class="small-btn" data-set="key" title="Click, then press the new key"></button>
    </div>`).join('');
  }
  for (const row of rows.children) {
    const a = row.dataset.for;
    const b = settings.buttons[a];
    const [label, color, key] = ['label', 'color', 'key'].map((f) => row.querySelector(`[data-set="${f}"]`));
    if (document.activeElement !== label) label.value = b.label;
    color.value = b.color;
    key.textContent = keyFor === a ? 'Press a key…' : `Key: ${keyName(b.key)}`;
    key.classList.toggle('waiting', keyFor === a);
  }
  $('buttonPreview').innerHTML = playButtons({ H: true, S: true, D: true, P: true }, false);
}

function setButtons(buttons) {
  settings.buttons = readButtons(buttons);
  save();
  syncButtons();
  render();
}

function pickKey(k) {
  if (['shift', 'control', 'alt', 'meta', 'capslock'].includes(k)) return;
  const a = keyFor;
  keyFor = null;
  if (k === 'escape') { syncButtons(); return; }
  if (!usableKey(k)) {
    toast(Object.hasOwn(TAKEN_KEYS, k) ? `${keyName(k)} is already used for ${TAKEN_KEYS[k]}` : 'Pick a letter, number, symbol or arrow key');
    syncButtons();
    return;
  }
  const next = { ...settings.buttons };
  const other = CUSTOM_BUTTONS.find((x) => x !== a && next[x].key === k);
  if (other) {
    next[other] = { ...next[other], key: next[a].key };
    toast(`${ACTION_NAME[a]} and ${ACTION_NAME[other]} swapped keys`);
  }
  next[a] = { ...next[a], key: k };
  setButtons(next);
}

function bindButtonSettings() {
  const rows = $('buttonRows');
  const which = (e) => [e.target.closest('.btn-row')?.dataset.for, e.target.dataset.set];
  rows.addEventListener('input', (e) => {
    const [a, field] = which(e);
    setButtons({ ...settings.buttons, [a]: { ...settings.buttons[a], [field]: e.target.value } });
  });
  // An emptied or padded name shows what is really used
  rows.addEventListener('focusout', (e) => {
    const [a, field] = which(e);
    if (field === 'label') e.target.value = settings.buttons[a].label;
  });
  document.addEventListener('click', (e) => {
    const [a, field] = which(e);
    const next = field === 'key' ? a : null;
    if (next === keyFor) return;
    keyFor = next;
    syncButtons();
  });
  $('btnResetButtons').addEventListener('click', () => { setButtons(DEFAULT_BUTTONS); toast('Buttons reset'); });
}

function shoeChanged() {
  // At the end of a shoe, keep it (and its mistakes) around; the next shoe picks up the new deck count
  if (END_PHASES.includes(state.phase) || (state.phase === 'done' && shoeOver())) {
    toast(`Next shoe will use ${plural(settings.decks, 'deck')}`);
  } else if (['idle', 'done'].includes(state.phase)) startShoe('New shoe — shuffled, count reset to 0');
  else { state.pendingReshuffle = true; toast('New shoe will be used from the next hand'); }
}

function bindSettings() {
  const bindCheck = (id, key, after) => $(id).addEventListener('change', (e) => {
    settings[key] = e.target.checked; save(); syncSettingsUI(); if (after) after(); render();
  });
  $('setDecks').addEventListener('input', (e) => {
    settings.decks = Number(e.target.value); syncSettingsUI(); renderShoe();
  });
  $('setDecks').addEventListener('change', () => { save(); shoeChanged(); render(); });
  $('setPen').addEventListener('input', (e) => {
    settings.penetration = Number(e.target.value); syncSettingsUI(); renderShoe();
  });
  $('setPen').addEventListener('change', () => { save(); render(); });
  $('setCountSign').addEventListener('change', (e) => {
    settings.countSign = Number(e.target.value); countCheckMsg = { cls: '', text: '' }; save(); render();
  });
  bindCheck('setShowCount', 'showCount');
  bindCheck('setShowTags', 'showTags');
  bindCheck('setDAS', 'das');
  bindCheck('setSurrender', 'surrender');
  bindCheck('setH17', 'h17');
  bindCheck('setInsurance', 'insurance');
  bindCheck('setStop', 'stopOnMistake');
  bindCheck('setShowTips', 'showTips');
  bindCheck('setFast', 'fast');
  bindCheck('setSound', 'sound');

  bindCheck('setChips', 'chips', () => {
    if (settings.chips && !money.bet.length) { money.bet = minStack(); save(); }
  });
  $('setChipSet').addEventListener('change', (e) => {
    settings.chipSet = e.target.value;
    settings.chipBank = null; // each table starts with its own suggested bankroll
    resetBankroll();
    syncSettingsUI(); render();
    toast(`${chipSet().name}: ${fmtMoney(startBank())} bankroll, ${fmtMoney(chipSet().min)} minimum bet`);
  });
  $('setBank').addEventListener('change', (e) => {
    const cents = Math.round(Number(e.target.value) * 100);
    const set = chipSet();
    if (!Number.isFinite(cents) || cents < set.min || cents > 1e9) {
      toast(`Bankroll must be between the ${fmtMoney(set.min)} table minimum and $10,000,000`);
      syncSettingsUI();
      return;
    }
    settings.chipBank = cents === set.bank ? null : cents;
    resetBankroll();
    syncSettingsUI(); render();
    toast(`Bankroll reset to ${fmtMoney(cents)}`);
  });
  $('btnResetBank').addEventListener('click', () => {
    if (!confirm(`Reset your bankroll to ${fmtMoney(startBank())}?`)) return;
    resetBankroll();
    render();
    toast(`Bankroll reset to ${fmtMoney(startBank())}`);
  });
}

/* =========================================================================
   Wiring
   ========================================================================= */
function toggleCount() {
  settings.showCount = !settings.showCount;
  countCheckMsg = { cls: '', text: '' };
  save(); syncSettingsUI(); render();
}
function toggleTips() {
  settings.showTips = !settings.showTips;
  save(); syncSettingsUI(); render();
  toast(settings.showTips ? 'Tips on' : `Tips off — mistakes are still tracked ${mp ? 'in your stats' : 'for the shoe review'}`);
}
function openOverlay(id) { $(id).classList.add('open'); }
function closeOverlays() { document.querySelectorAll('.overlay').forEach((o) => o.classList.remove('open')); }
function toggleChart() {
  const o = $('chartOverlay');
  if (o.classList.contains('open')) closeOverlays();
  else { openOverlay('chartOverlay'); renderChart(true); }
}

function init() {
  load();
  Object.entries(MOTION).forEach(([k, ms]) => document.documentElement.style.setProperty(`--${k}`, `${ms}ms`));
  startShoe();
  syncSettingsUI();
  bindSettings();
  bindButtonSettings();
  loadSounds();
  renderChart();
  render();

  const chipIndex = (btn) => (btn && /^chip\d+$/.test(btn.dataset.act) ? Number(btn.dataset.act.slice(4)) : -1);
  $('table').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-act]');
    if (!btn || btn.disabled) return;
    if (e.shiftKey && chipIndex(btn) >= 0) { removeChip(chipIndex(btn)); return; }
    command(btn.dataset.act);
  });
  // Right-click a chip in the tray to take one of those back off the bet
  $('table').addEventListener('contextmenu', (e) => {
    const i = chipIndex(e.target.closest('button[data-act]'));
    if (i < 0) return;
    e.preventDefault();
    removeChip(i);
  });
  $('btnCount').addEventListener('click', toggleCount);
  $('btnChart').addEventListener('click', toggleChart);
  $('btnTips').addEventListener('click', toggleTips);
  $('btnSettings').addEventListener('click', () => openOverlay('settingsOverlay'));
  $('btnRestart').addEventListener('click', restartGame);
  $('btnRestart2').addEventListener('click', restartGame);
  document.querySelectorAll('.overlay').forEach((o) => o.addEventListener('click', (e) => {
    if (e.target === o || e.target.closest('[data-close]')) closeOverlays();
  }));
  $('btnResetStats').addEventListener('click', () => {
    if (!confirm('Reset all stats?')) return;
    stats = freshStats(); save(); render();
  });

  document.addEventListener('keydown', (e) => {
    if (keyFor) { e.preventDefault(); pickKey(e.key.toLowerCase()); return; }
    if (e.target.matches('input, select, textarea') || e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 'escape') {
      if (document.querySelector('.overlay.open')) closeOverlays();
      else if (state.phase === 'review' || state.phase === 'reviewDone') showShoeEnd();
      return;
    }
    if (k === 'k' || k === '?') { toggleChart(); return; }
    if (document.querySelector('.overlay.open')) return;
    if (k === 'c') { toggleCount(); return; }
    if (k === 't') { toggleTips(); return; }
    if (k === 'm') { e.preventDefault(); openLobby(); return; }
    if (canBet()) {
      if (/^[1-9]$/.test(k)) { addChip(Number(k) - 1); return; }
      if (k === 'backspace') { e.preventDefault(); betUndo(); return; }
    }
    if (k === ' ' || k === 'enter') { e.preventDefault(); primaryAction(); return; }
    if (k === 'r' && state.phase === 'shoeEnd') { command('review'); return; }
    if (k === 'r' && state.phase === 'reviewDone') { command('retry'); return; }
    const play = CUSTOM_BUTTONS.find((a) => settings.buttons[a].key === k);
    if (play) { e.preventDefault(); act(play); return; }
    const map = { r: 'R', y: 'Y', n: 'N' };
    if (map[k]) act(map[k]);
  });
}

init();
