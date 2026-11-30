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
  fast: false,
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

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
    settings = { ...DEFAULT_SETTINGS, ...(saved.settings || {}) };
    // v2: surrender became off by default — apply that once to older saved settings
    if ((settings.version || 1) < SETTINGS_VERSION) settings.surrender = false;
    settings.version = SETTINGS_VERSION;
    if (saved.stats) {
      stats = { ...freshStats(), ...saved.stats };
      CATS.forEach((c) => (stats.byCat[c] = stats.byCat[c] || { n: 0, c: 0 }));
    }
  } catch { /* ignore corrupt storage */ }
}
function save() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify({ settings, stats })); } catch { /* ignore */ }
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
};

function freshShoeLog() {
  return { hands: 0, decisions: 0, correct: 0, units: 0, mistakes: [] };
}

function buildShoe(msg) {
  const cards = [];
  for (let d = 0; d < settings.decks; d++)
    for (const s of SUITS)
      for (const r of RANKS) cards.push({ rank: r, suit: s, id: ++cardId });
  for (let i = cards.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
  state.shoe = cards;
  state.shoeTotal = cards.length;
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
  state.dealer[1]._flip = true;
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
  return {
    H: true,
    S: true,
    D: twoCards && !hand.splitAces && (!hand.isSplit || settings.das),
    P: twoCards && pairKey(hand.cards[0]) === pairKey(hand.cards[1]) && state.hands.length < 4,
    R: twoCards && settings.surrender && state.hands.length === 1 && !hand.isSplit,
  };
}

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
    if (v === 'D') { action = avail.D ? 'D' : 'H'; if (!avail.D) note = 'Chart says Double, but you can’t double here → Hit.'; }
    if (v === 'Ds') { action = avail.D ? 'D' : 'S'; if (!avail.D) note = 'Chart says Ds, but you can’t double here → Stand.'; }
    return { action, cat: cat || 'soft', desc: prefix ? prefix.trim() : `Soft ${total} ${vs}`, cells, note, prefixed: !!prefix };
  }

  // 4. Hard totals
  const r = total >= 17 ? 17 : total <= 8 ? 8 : total;
  const v = HARD[r][col];
  cells.push({ t: 'hard', r, c: col });
  let action = v, note = '';
  if (v === 'D') { action = avail.D ? 'D' : 'H'; if (!avail.D) note = 'Chart says Double, but you can’t double here → Hit.'; }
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

  const retry = !ok && settings.stopOnMistake ? ' <i>Try again.</i>' : '';
  setFeedback(ok ? 'ok' : 'bad', verdictHTML(rec, chosen, ok, retry));
  renderChart();
  return ok;
}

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
const sleep = (ms) => new Promise((r) => setTimeout(r, settings.fast ? 0 : ms));
const cur = () => state.hands[state.active];
const isBlackjack = (h) => h.cards.length === 2 && !h.isSplit && evaluate(h.cards).total === 21;

function deal() {
  if (!['idle', 'done'].includes(state.phase)) return;
  if (state.pendingReshuffle) startShoe('New shoe — shuffled, count reset to 0');
  else if (shoeFinished()) { showShoeEnd(); return; }

  state.dealer = [];
  state.hands = [newHand()];
  state.active = 0;
  state.holeHidden = true;
  state.insuranceBet = 0;
  state.retrying = false;
  countCheckMsg = { cls: '', text: '' };
  stats.hands++;
  state.shoeLog.hands++;

  const h = state.hands[0];
  h.cards.push(draw());
  state.dealer.push(draw());
  h.cards.push(draw());
  state.dealer.push(draw(false)); // hole card isn't counted until revealed

  setFeedback('info', '<span class="muted">Your move.</span>');

  if (state.dealer[0].rank === 'A' && settings.insurance) {
    state.phase = 'insurance';
    const even = isBlackjack(h);
    setFeedback('info', even ? 'Dealer shows an Ace. <b>Even money?</b>' : 'Dealer shows an Ace. <b>Insurance?</b>');
    render();
    return;
  }
  afterInsurance();
}

function decideInsurance(take) {
  if (state.phase !== 'insurance') return;
  const even = isBlackjack(state.hands[0]);
  const rec = {
    action: 'N', cat: 'insurance', cells: [],
    desc: even ? 'Even money vs dealer Ace' : 'Insurance vs dealer Ace',
    note: 'Never take insurance or even money with basic strategy.',
  };
  const chosen = take ? 'Y' : 'N';
  const ok = grade(rec, chosen, snapshot(state.hands[0], { Y: true, N: true }, { kind: 'insurance', even }));
  if (!ok && settings.stopOnMistake) { state.retrying = true; render(); return; }
  state.retrying = false;
  if (take) state.insuranceBet = 0.5;
  afterInsurance(true);
}

function afterInsurance(keepFeedback = false) {
  const up = state.dealer[0];
  const h = state.hands[0];
  const dealerBJ = evaluate(state.dealer).total === 21;
  const playerBJ = isBlackjack(h);
  let units = 0;

  if (state.insuranceBet) units += dealerBJ ? state.insuranceBet * 2 : -state.insuranceBet;

  if ((up.rank === 'A' || isTen(up)) && dealerBJ) {
    revealHole();
    h.done = true;
    h.result = playerBJ ? 'push' : 'lose';
    h.resultText = playerBJ ? 'Push' : 'Dealer BJ';
    units += playerBJ ? 0 : -1;
    finishRound(units, keepFeedback ? null : 'Dealer has blackjack. No decision this hand.');
    return;
  }
  if (playerBJ) {
    revealHole();
    h.done = true;
    h.result = 'win';
    h.resultText = 'Blackjack!';
    units += 1.5;
    finishRound(units, keepFeedback ? null : 'Blackjack! Pays 3:2. No decision this hand.');
    return;
  }
  addUnits(units);
  state.phase = 'player';
  render();
}

function addUnits(u) {
  stats.units += u;
  state.shoeLog.units += u;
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
  if (!ok && settings.stopOnMistake) { state.retrying = true; render(); return; }
  state.retrying = false;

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

async function dealerTurn() {
  const round = state.round;
  const cancelled = () => state.round !== round;
  state.phase = 'dealer';
  state.active = -1;
  render();
  await sleep(350);
  if (cancelled()) return;
  revealHole();
  render();

  const live = state.hands.some((h) => !h.surrendered && evaluate(h.cards).total <= 21);
  if (live) {
    while (true) {
      const { total, soft } = evaluate(state.dealer);
      if (total < 17 || (total === 17 && soft && settings.h17)) {
        await sleep(500);
        if (cancelled()) return;
        state.dealer.push(draw());
        render();
      } else break;
    }
  }
  await sleep(250);
  if (cancelled()) return;
  resolve();
}

function restartGame() {
  const ok = confirm('Restart the game?\n\nThis shuffles a new shoe, resets the count to 0, clears the table and resets all your stats.');
  if (!ok) return;
  state.round++;
  Object.assign(state, {
    phase: 'idle', dealer: [], hands: [], active: 0, holeHidden: true,
    insuranceBet: 0, retrying: false, lastCells: [], review: null,
  });
  stats = freshStats();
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

function finishRound(units, msg) {
  addUnits(units);
  // Each player hand counts separately (a split gives two results)
  for (const h of state.hands) {
    if (h.result === 'win') stats.wins++;
    else if (h.result === 'lose') stats.losses++;
    else if (h.result === 'push') stats.pushes++;
    if (h.resultText === 'Blackjack!') stats.blackjacks++;
  }
  state.phase = 'done';
  state.active = -1;
  save();
  if (msg) setFeedback('info', msg);
  if (shoeOver()) toast('Cut card reached — that was the last hand of this shoe');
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
  Object.assign(state, { phase: 'shoeEnd', dealer: [], hands: [], active: -1, review: null, lastCells: [] });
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
  if (state.phase === 'shoeEnd' || state.phase === 'reviewDone') newShoe();
  else if (state.phase === 'review') nextReview();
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
    default: act(a);
  }
}

/* =========================================================================
   Rendering
   ========================================================================= */
const $ = (id) => document.getElementById(id);

function cardHTML(c, hidden = false) {
  let cls = 'card';
  if (!c._seen) { cls += ' deal'; c._seen = true; }
  if (hidden) return `<div class="${cls} back"></div>`;
  if (c._flip) { cls += ' flip'; c._flip = false; }
  if (c.suit === '♥' || c.suit === '♦') cls += ' red';
  let tag = '';
  if (settings.showCount && settings.showTags) {
    const v = hiLo(c) * settings.countSign;
    tag = `<div class="tag ${v > 0 ? 'pos' : v < 0 ? 'neg' : ''}">${v > 0 ? '+1' : v < 0 ? '−1' : '0'}</div>`;
  }
  return `<div class="${cls}">${tag}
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

function render() {
  // Dealer
  $('dealerCards').innerHTML = state.dealer.map((c, i) => cardHTML(c, i === 1 && state.holeHidden)).join('');
  $('dealerTotal').textContent = state.dealer.length
    ? state.holeHidden ? totalLabel([state.dealer[0]]) : totalLabel(state.dealer)
    : '';

  // Player hands
  const multi = state.hands.length > 1;
  $('playerHands').innerHTML = state.hands.map((h, i) => {
    const active = state.phase === 'player' && i === state.active;
    const cls = ['hand', active && multi ? 'active' : '', state.phase === 'player' && multi && !active ? 'dim' : ''].join(' ');
    const tags = [h.doubled ? '2× bet' : '', h.label || ''].filter(Boolean).map((t) => `<span>${t}</span>`).join('');
    const res = h.result ? `<span class="result ${h.result}">${h.resultText}</span>` : '';
    return `<div class="${cls}">
      <div class="cards">${h.cards.map((c) => cardHTML(c)).join('')}</div>
      <div class="hand-meta"><span class="total">${totalLabel(h.cards)}</span>${tags}${res}</div>
    </div>`;
  }).join('');

  renderSummary();
  renderActions();
  renderStats();
  renderCount();
  renderShoe();
}

const INSURANCE_BUTTONS = `
  <button class="btn no" data-act="N">No thanks <kbd>N</kbd></button>
  <button class="btn yes" data-act="Y">Take it <kbd>Y</kbd></button>`;

function playButtons(a, showR) {
  const b = (k, cls, label, key) =>
    `<button class="btn ${cls}" data-act="${k}" ${a[k] ? '' : 'disabled'}>${label} <kbd>${key}</kbd></button>`;
  return b('H', 'hit', 'Hit', 'H') +
    b('S', 'stand', 'Stand', 'S') +
    b('D', 'double', 'Double', 'D') +
    b('P', 'split', 'Split', 'P') +
    (showR ? b('R', 'surrender', 'Surrender', 'R') : '');
}

function renderActions() {
  const el = $('actions');
  const btn = (act, cls, label, key) => `<button class="btn ${cls}" data-act="${act}">${label} <kbd>${key}</kbd></button>`;
  switch (state.phase) {
    case 'insurance': el.innerHTML = INSURANCE_BUTTONS; return;
    case 'player': el.innerHTML = playButtons(available(cur()), settings.surrender); return;
    case 'dealer': el.innerHTML = ''; return;
    case 'review': {
      const r = state.review;
      const m = r.items[r.i];
      const last = r.i === r.items.length - 1;
      el.innerHTML = (r.answered === null
        ? (m.kind === 'insurance' ? INSURANCE_BUTTONS : playButtons(m.avail, m.showR))
        : btn('next', 'deal', last ? 'Finish review' : 'Next mistake', 'Space'))
        + btn('exit', 'ghost', 'Exit review', 'Esc');
      return;
    }
    case 'shoeEnd': {
      const n = state.shoeLog.mistakes.length;
      el.innerHTML = (n ? btn('review', 'review', `Review ${plural(n, 'mistake')}`, 'R') : '')
        + btn('newshoe', 'deal', 'New shoe', 'Space');
      return;
    }
    case 'reviewDone': {
      const n = missedInReview().length;
      el.innerHTML = (n ? btn('retry', 'review', `Retry ${plural(n, 'missed hand')}`, 'R') : '')
        + btn('newshoe', 'deal', 'New shoe', 'Space');
      return;
    }
    default: {
      const label = state.phase === 'done' && shoeOver() ? 'Shoe finished — see results'
        : state.phase === 'idle' ? 'Deal' : 'Deal next hand';
      el.innerHTML = btn('deal', 'deal', label, 'Space');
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
        ${tile(fmtUnits(L.units), 'Net units', L.units > 0 ? 'pos' : L.units < 0 ? 'neg' : '')}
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
  $('statUnits').textContent = fmtUnits(stats.units);
  $('statWins').textContent = stats.wins;
  $('statLosses').textContent = stats.losses;
  $('statPushes').textContent = stats.pushes;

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
function chartTable(t, title, order, data, rowLabel, cellText, cellClass) {
  const head = `<tr><th class="rowh"></th>${COL_LABELS.map((l) => `<th>${l}</th>`).join('')}</tr>`;
  const body = order.map((r) => {
    const tds = data[r].map((v, c) => {
      const hl = state.lastCells.some((x) => x.t === t && String(x.r) === String(r) && x.c === c) ? ' hl' : '';
      return `<td class="${cellClass(v)}${hl}">${cellText(v)}</td>`;
    }).join('');
    return `<tr><th class="rowh">${rowLabel(r)}</th>${tds}</tr>`;
  }).join('');
  return `<div class="chart-title">${title}</div><table class="chart">${head}${body}</table>`;
}

function renderChart() {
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
    <div class="chart-title">Insurance or even money: don't take</div>`;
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
  $('setFast').checked = settings.fast;
  $('btnCount').classList.toggle('on', settings.showCount);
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
  bindCheck('setFast', 'fast');
}

/* =========================================================================
   Wiring
   ========================================================================= */
function toggleCount() {
  settings.showCount = !settings.showCount;
  countCheckMsg = { cls: '', text: '' };
  save(); syncSettingsUI(); render();
}
function openOverlay(id) { $(id).classList.add('open'); }
function closeOverlays() { document.querySelectorAll('.overlay').forEach((o) => o.classList.remove('open')); }
function toggleChart() {
  const o = $('chartOverlay');
  if (o.classList.contains('open')) closeOverlays();
  else { renderChart(); openOverlay('chartOverlay'); }
}

function init() {
  load();
  startShoe();
  syncSettingsUI();
  bindSettings();
  renderChart();
  render();

  $('table').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-act]');
    if (!btn || btn.disabled) return;
    command(btn.dataset.act);
  });
  $('btnCount').addEventListener('click', toggleCount);
  $('btnChart').addEventListener('click', toggleChart);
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
    if (k === ' ' || k === 'enter') { e.preventDefault(); primaryAction(); return; }
    if (k === 'r' && state.phase === 'shoeEnd') { command('review'); return; }
    if (k === 'r' && state.phase === 'reviewDone') { command('retry'); return; }
    const map = { h: 'H', s: 'S', d: 'D', p: 'P', r: 'R', y: 'Y', n: 'N' };
    if (map[k]) act(map[k]);
  });
}

init();
