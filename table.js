'use strict';

/* =========================================================================
   Multiplayer table
   One shared shoe and dealer, several seats. Only the host's browser runs
   this; everyone (the host included) sees it through view(). It never touches
   the page or the solo game's `state`, and uses just the pure card helpers
   from app.js.
   ========================================================================= */
const MAX_SEATS = 5;
const TABLE_RULES = ['decks', 'penetration', 'das', 'surrender', 'h17', 'insurance', 'chips', 'chipSet', 'chipBank'];
const TABLE_TIMES = {
  turn: 45000, // to play a hand or answer insurance
  bet: 30000, // for the others once somebody has bet
  away: 5000, // replaces the above while the player is disconnected
  seat: 120000, // a disconnected player's seat and chips are kept this long
  ...MOTION, // how long everybody's cards need to move
  lag: 150, // extra, for messages on their way to the players
};
// Steps that run by themselves: there is nobody to wait for, and the timer is in use
const MOVING_PHASES = ['dealing', 'checking', 'dealer'];

class Table {
  constructor(rules, onChange, times = {}) {
    this.rules = rules;
    this.onChange = onChange;
    this.times = { ...TABLE_TIMES, ...times };
    this.seats = [];
    this.lastNum = 0;
    this.phase = 'betting'; // betting | dealing | insurance | checking | player | dealer
    this.round = 0;
    this.settled = 0; // last round that was paid out
    this.turn = null; // { seat, hand } while phase is 'player'
    this.turnId = 0; // changes with every decision, so a late click can't hit the next hand
    this.dealer = [];
    this.holeHidden = true;
    this.notice = { id: 0, text: '' };
    this.timer = null;
    this.deadline = 0;
    this.newShoe();
  }

  /* ---------- Shoe ---------- */
  newShoe(msg) {
    this.shoe = shuffledCards(this.rules.decks);
    this.shoeTotal = this.shoe.length;
    this.rc = 0;
    if (msg) this.say(msg);
  }
  cutReached() {
    return this.shoeTotal - this.shoe.length >= this.shoeTotal * (this.rules.penetration / 100);
  }
  draw(visible = true) {
    if (!this.shoe.length) this.newShoe('Shoe ran out mid-hand — reshuffled, count reset');
    const c = this.shoe.pop();
    if (visible) this.rc += hiLo(c);
    return c;
  }
  revealHole() {
    if (!this.holeHidden) return;
    this.holeHidden = false;
    this.rc += hiLo(this.dealer[1]);
  }

  /* ---------- Chips ---------- */
  get limits() { return CHIP_SETS.find((s) => s.id === this.rules.chipSet); }
  get stake() { return this.rules.chipBank ?? this.limits.bank; }

  // units = multiples of the seat's bet this round
  pay(seat, units) {
    seat.units += units;
    const cents = Math.round(units * seat.bet);
    seat.bank += cents;
    seat.won += cents;
  }
  canAfford(seat, units) {
    if (!this.rules.chips) return true;
    const out = Math.round((sum(seat.hands.map((h) => h.bet)) + seat.insurance) * seat.bet);
    return seat.bank - out >= Math.round(units * seat.bet);
  }

  /* ---------- Seats ---------- */
  seat(id) { return this.seats.find((s) => s.id === id); }
  get full() { return this.seats.length >= MAX_SEATS; }
  get online() { return this.seats.filter((s) => s.online); }
  get players() { return this.seats.filter((s) => s.playing); } // dealt into the current round

  // Sits down, or takes back a seat after a lost connection
  join(id, name) {
    let seat = this.seat(id);
    if (seat) {
      clearTimeout(seat.goneTimer);
      seat.online = true;
    } else {
      if (this.full) return false;
      const taken = (n) => this.seats.some((s) => s.name === n);
      let label = name;
      for (let i = 2; taken(label); i++) label = `${name} ${i}`;
      const bank = this.rules.chips ? this.stake : 0;
      seat = {
        id, num: ++this.lastNum, name: label, online: true, leaving: false,
        bank, buyIn: bank, ready: false, nextBet: 0,
        playing: false, bet: 0, hands: [], insured: null, insurance: 0, units: 0, won: 0,
      };
      this.seats.push(seat);
    }
    this.arm(); // somebody may be waiting now, or no longer be disconnected
    this.emit();
    return true;
  }

  // Connection lost: the seat stays for a while so they can come back
  away(id) {
    const seat = this.seat(id);
    if (!seat || !seat.online) return;
    seat.online = false;
    seat.ready = false;
    clearTimeout(seat.goneTimer);
    seat.goneTimer = setTimeout(() => this.leave(id), this.times.seat);
    if (this.phase === 'betting' && this.maybeDeal()) return;
    this.arm();
    this.emit();
  }

  leave(id) {
    const seat = this.seat(id);
    if (!seat || seat.leaving) return;
    clearTimeout(seat.goneTimer);
    if (this.phase === 'betting' || !seat.playing) {
      this.seats.splice(this.seats.indexOf(seat), 1);
      if (this.phase === 'betting' && this.maybeDeal()) return;
      this.arm();
      this.emit();
      return;
    }
    // Mid-round: stand on everything and free the seat once the round is paid
    seat.online = false;
    seat.leaving = true;
    if (seat.insured === null) seat.insured = false;
    if (this.phase === 'insurance' && this.insuranceDone()) return;
    if (this.phase === 'player') {
      seat.hands.forEach((h) => { h.done = true; });
      if (this.turn.seat === seat) { this.advance(); return; }
    }
    this.emit();
  }

  /* ---------- Betting ---------- */
  ready(id, cents) {
    const seat = this.seat(id);
    if (!seat || this.phase !== 'betting') return false;
    if (this.rules.chips) {
      const { min, max } = this.limits;
      if (!Number.isInteger(cents) || cents < min || cents > Math.min(max, seat.bank)) return false;
      seat.nextBet = cents;
    }
    seat.ready = true;
    if (!this.maybeDeal()) { this.arm(); this.emit(); }
    return true;
  }
  unready(id) {
    const seat = this.seat(id);
    if (!seat || this.phase !== 'betting') return false;
    seat.ready = false;
    this.arm();
    this.emit();
    return true;
  }
  rebuy(id) {
    const seat = this.seat(id);
    if (!seat || this.phase !== 'betting' || !this.rules.chips || seat.bank >= this.limits.min) return false;
    seat.bank += this.stake;
    seat.buyIn += this.stake;
    this.emit();
    return true;
  }
  maybeDeal() {
    const on = this.online;
    if (!on.length || on.some((s) => !s.ready)) return false;
    this.startRound();
    return true;
  }

  /* ---------- Clock ---------- */
  waitingOn() {
    switch (this.phase) {
      case 'betting': return this.online.some((s) => s.ready) ? this.online.filter((s) => !s.ready) : [];
      case 'insurance': return this.players.filter((s) => s.insured === null);
      case 'player': return [this.turn.seat];
      default: return [];
    }
  }
  stopClock() {
    clearTimeout(this.timer);
    this.timer = null;
    this.deadline = 0;
  }
  // Starts the clock if somebody is holding up the others. `fresh` restarts it for a new decision.
  arm(fresh = false) {
    if (MOVING_PHASES.includes(this.phase)) return;
    const late = this.waitingOn();
    const gone = late.length > 0 && late.every((s) => !s.online);
    if (!late.length || (!gone && this.online.length < 2)) { this.stopClock(); return; }
    const ms = gone ? this.times.away : this.phase === 'betting' ? this.times.bet : this.times.turn;
    if (!fresh && this.timer && this.clockGone === gone) return;
    this.stopClock();
    this.clockGone = gone;
    this.deadline = Date.now() + ms;
    this.timer = setTimeout(() => this.timeUp(), ms);
  }
  timeUp() {
    this.stopClock();
    if (this.phase === 'betting') {
      if (this.online.some((s) => s.ready)) this.startRound();
    } else if (this.phase === 'insurance') {
      this.players.forEach((s) => { if (s.insured === null) s.insured = false; });
      this.insuranceDone();
    } else if (this.phase === 'player') {
      const { seat, hand } = this.turn;
      if (seat.online) seat.hands[hand].done = true;
      else seat.hands.forEach((h) => { h.done = true; });
      this.say(`${seat.name} ran out of time and stands`);
      this.advance();
    }
  }
  // Shows the table as it is now, and goes on when everybody's cards have moved
  later(fn, ms) {
    this.stopClock();
    this.timer = setTimeout(fn, ms + this.times.lag);
    this.emit();
  }

  /* ---------- A round ---------- */
  startRound() {
    this.stopClock();
    const dealt = this.online.filter((s) => s.ready);
    if (this.cutReached() || this.shoe.length < (dealt.length + 1) * 3) this.newShoe('New shoe — shuffled, count reset to 0');
    this.round++;
    this.turnId++;
    this.dealer = [];
    this.holeHidden = true;
    for (const s of this.seats) {
      const playing = dealt.includes(s);
      Object.assign(s, {
        playing, ready: false, bet: playing && this.rules.chips ? s.nextBet : 0,
        hands: playing ? [newHand()] : [], insured: null, insurance: 0, units: 0, won: 0,
      });
    }
    for (const s of dealt) s.hands[0].cards.push(this.draw());
    this.dealer.push(this.draw());
    for (const s of dealt) s.hands[0].cards.push(this.draw());
    this.dealer.push(this.draw(false)); // hole card isn't counted until revealed

    this.phase = 'dealing';
    this.later(() => this.dealt(), (dealt.length + 1) * 2 * this.times.gap + this.times.fly);
  }
  dealt() {
    if (this.dealer[0].rank !== 'A' || !this.rules.insurance) { this.checkHole(); return; }
    this.phase = 'insurance';
    this.turnId++;
    if (this.insuranceDone()) return; // everybody left already
    this.arm(true);
    this.emit();
  }

  insure(id, take, turnId) {
    const seat = this.seat(id);
    if (this.phase !== 'insurance' || turnId !== this.turnId || !seat || !seat.playing || seat.insured !== null) return false;
    if (take && !this.canAfford(seat, 0.5)) return false;
    seat.insured = take;
    seat.insurance = take ? 0.5 : 0;
    if (!this.insuranceDone()) { this.arm(); this.emit(); }
    return true;
  }
  insuranceDone() {
    if (this.players.some((s) => s.insured === null)) return false;
    this.checkHole();
    return true;
  }

  // With an Ace or a ten up, the dealer looks at the hole card before anyone plays
  checkHole() {
    if (!mayHaveBlackjack(this.dealer[0])) { this.afterInsurance(); return; }
    this.phase = 'checking';
    this.later(() => {
      if (evaluate(this.dealer).total === 21) this.showHole(() => this.afterInsurance());
      else this.afterInsurance();
    }, this.times.peek);
  }
  showHole(then) {
    this.phase = 'dealer';
    this.revealHole();
    this.later(then, this.times.flip);
  }

  afterInsurance() {
    const dealerBJ = evaluate(this.dealer).total === 21;
    for (const s of this.players) {
      const h = s.hands[0];
      const bj = isBlackjack(h);
      if (s.insurance) this.pay(s, dealerBJ ? s.insurance * 2 : -s.insurance);
      s.insurance = 0;
      if (dealerBJ) {
        this.settleHand(h, bj ? 'push' : 'lose', bj ? 'Push' : 'Dealer BJ');
        if (!bj) this.pay(s, -1);
      } else if (bj) {
        this.settleHand(h, 'win', 'Blackjack!');
        this.pay(s, 1.5);
      } else if (s.leaving) h.done = true;
    }
    if (dealerBJ) { this.finish(); return; }
    this.phase = 'player';
    this.nextSeat(0);
  }
  settleHand(h, result, text) {
    h.done = true;
    h.result = result;
    h.resultText = text;
  }

  legal(seat, hand) {
    const two = hand.cards.length === 2;
    const cash = this.canAfford(seat, hand.bet); // doubling and splitting each need another bet
    return {
      H: true,
      S: true,
      D: two && !hand.splitAces && (!hand.isSplit || this.rules.das) && cash,
      P: two && pairKey(hand.cards[0]) === pairKey(hand.cards[1]) && seat.hands.length < 4 && cash,
      R: two && this.rules.surrender && seat.hands.length === 1 && !hand.isSplit,
    };
  }

  act(id, action, turnId) {
    const seat = this.seat(id);
    if (this.phase !== 'player' || turnId !== this.turnId || !seat || this.turn.seat !== seat) return false;
    const h = seat.hands[this.turn.hand];
    if (!['H', 'S', 'D', 'P', 'R'].includes(action) || !this.legal(seat, h)[action]) return false;
    switch (action) {
      case 'H':
        h.cards.push(this.draw());
        if (evaluate(h.cards).total >= 21) h.done = true;
        break;
      case 'S':
        h.done = true;
        break;
      case 'D':
        h.bet *= 2;
        h.doubled = true;
        h.cards.push(this.draw());
        h.done = true;
        break;
      case 'P':
        this.split(seat, h);
        break;
      case 'R':
        h.surrendered = true;
        h.done = true;
        break;
    }
    this.advance();
    return true;
  }
  split(seat, h) {
    const nh = newHand([h.cards.pop()], h.bet);
    h.isSplit = nh.isSplit = true;
    seat.hands.splice(this.turn.hand + 1, 0, nh);
    h.cards.push(this.draw());
    if (h.cards[0].rank === 'A') {
      // Split aces get one card each and stand
      h.splitAces = nh.splitAces = true;
      nh.cards.push(this.draw());
      h.done = nh.done = true;
    } else if (evaluate(h.cards).total >= 21) h.done = true;
  }

  // Next decision: the same hand, this player's next split hand, or the next player
  advance() {
    const { seat } = this.turn;
    while (this.turn.hand < seat.hands.length && seat.hands[this.turn.hand].done) {
      this.turn.hand++;
      const h = seat.hands[this.turn.hand];
      if (h && h.cards.length === 1) {
        h.cards.push(this.draw());
        if (evaluate(h.cards).total >= 21) h.done = true;
      }
    }
    if (this.turn.hand >= seat.hands.length) { this.nextSeat(this.seats.indexOf(seat) + 1); return; }
    this.newTurn();
  }
  nextSeat(from) {
    const seat = this.seats.slice(from).find((s) => s.playing && !s.hands[0].done);
    if (!seat) { this.dealerTurn(); return; }
    this.turn = { seat, hand: 0 };
    this.newTurn();
  }
  newTurn() {
    this.turnId++;
    this.arm(true);
    this.emit();
  }

  dealerTurn() {
    this.phase = 'dealer';
    this.turn = null;
    this.turnId++;
    const { fly, rest } = this.times;
    const live = this.players.some((s) => s.hands.some((h) => !h.result && !h.surrendered && evaluate(h.cards).total <= 21));
    const step = () => {
      const { total, soft } = evaluate(this.dealer);
      if (live && (total < 17 || (total === 17 && soft && this.rules.h17))) {
        this.dealer.push(this.draw());
        this.later(step, fly + rest);
      } else this.resolve();
    };
    this.later(() => this.showHole(step), fly + rest); // the last player's card may still be on its way
  }

  resolve() {
    const d = evaluate(this.dealer).total;
    for (const s of this.players) {
      let units = 0;
      for (const h of s.hands) {
        if (h.result) continue; // blackjacks are already paid
        const p = evaluate(h.cards).total;
        if (h.surrendered) { this.settleHand(h, 'lose', 'Surrendered'); units -= h.bet / 2; }
        else if (p > 21) { this.settleHand(h, 'lose', 'Bust'); units -= h.bet; }
        else if (d > 21 || p > d) { this.settleHand(h, 'win', 'Win'); units += h.bet; }
        else if (p < d) { this.settleHand(h, 'lose', 'Lose'); units -= h.bet; }
        else this.settleHand(h, 'push', 'Push');
      }
      this.pay(s, units);
    }
    this.finish();
  }
  finish() {
    this.stopClock();
    this.phase = 'betting';
    this.turn = null;
    this.settled = this.round;
    this.seats = this.seats.filter((s) => !s.leaving);
    if (this.cutReached()) this.say('Cut card reached — new shoe next hand');
    this.emit();
  }

  /* ---------- Out to the players ---------- */
  say(text) { this.notice = { id: this.notice.id + 1, text }; }
  emit() { this.onChange(); }

  // What one player may know: never the shoe, the hole card or anybody's seat token
  view(id) {
    const card = (c) => ({ rank: c.rank, suit: c.suit, id: c.id });
    return {
      type: 'state',
      you: this.seat(id)?.num ?? 0,
      phase: this.phase,
      round: this.round,
      settled: this.settled,
      turnId: this.turnId,
      turn: this.turn && { num: this.turn.seat.num, hand: this.turn.hand },
      msLeft: this.deadline ? Math.max(0, this.deadline - Date.now()) : null,
      cardsLeft: this.shoe.length,
      shoeTotal: this.shoeTotal,
      rc: this.rc,
      holeHidden: this.holeHidden,
      dealer: this.dealer.map((c, i) => (i === 1 && this.holeHidden ? { rank: '?', suit: '', id: -1 } : card(c))),
      notice: this.notice,
      seats: this.seats.filter((s) => !s.leaving || s.playing).map((s) => ({
        num: s.num, name: s.name, online: s.online, ready: s.ready, bank: s.bank, buyIn: s.buyIn,
        playing: s.playing, bet: s.bet, insured: s.insured, insurance: s.insurance, units: s.units, won: s.won,
        hands: s.hands.map((h) => ({ ...h, cards: h.cards.map(card) })),
      })),
    };
  }

  close() {
    this.stopClock();
    this.seats.forEach((s) => clearTimeout(s.goneTimer));
    this.onChange = () => {};
  }
}
