import { Room, type Client } from "colyseus";
import {
  type Action, type BEvent, type BattleState, type CardDef, type ItemId, type MatchRecord, type Phase, type Rng, type Settings,
  ALL_TYPES, TIERS, ARENAS, DEFAULT_SETTINGS, ITEMS, MIN_SQUAD, autoPick, buildPool, canBuy, canStillBid, champion, createBattle, makeRng, minBid,
  needsPick, nextPair, pickActive, resolveTurn, standings, startTurn, toBattleCard, totalMatches, unsoldPrice, chooseAction, choosePick, defaultAction,
  validateAction, validateBid, fmtBerries, increment, battlePrize, sellPrice,
} from "@pab/shared";
import { CARDS, EVOLUTIONS, TYPE_CHART } from "@pab/shared/src/data";

const FAST_SKIP_MS = 4000;
const LOT_PAUSE_MS = 1500;
const SHOP_MS = 45000;
const TURN_MS = 30000;
const ANIM_MS = 1800;
const PICK_MS = 20000;
const INTRO_MS = 4000;
const MIN_PLAYERS = 2;
const COUNTDOWN_MS = 5000;
const ONLINE_WAIT_MS = 20000; // public match: wait this long for more players once 2 are in
const BOT_NAMES = ["CPU Blaze", "CPU Tide", "CPU Leaf", "CPU Volt", "CPU Frost", "CPU Shade", "CPU Rocky"];

interface Player {
  id: string; name: string; ready: boolean; connected: boolean; purse: number; bot: boolean;
  squad: CardDef[]; bought: Record<string, number>; items: Partial<Record<ItemId, number>>;
  charms: number[]; shopDone: boolean; action?: Action; bidTimes: number[];
  botValue: number; botNextAt: number;
}

interface Lot { passed: Set<string>; card: CardDef; price: number; currentBid: number | null; leaderId: string | null; endsAt: number; soldAt?: number; result?: string }

const clamp = (v: unknown, lo: number, hi: number, d: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d);
const code = () => Array.from({ length: 6 }, () => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[Math.floor(Math.random() * 32)]).join("");

export class MatchRoom extends Room {
  maxClients = DEFAULT_SETTINGS.maxPlayers;
  phase: Phase = "lobby";
  settings: Settings = { ...DEFAULT_SETTINGS };
  players = new Map<string, Player>();
  hostId = "";
  seed = Math.floor(Math.random() * 2 ** 31);
  rng: Rng = makeRng(this.seed);
  botCount = 0;
  // auction
  pool: CardDef[] = [];
  poolIdx = 0;
  unsold: CardDef[] = [];
  unsoldRound = false;
  lotNo = 0;
  lot: Lot | null = null;
  shopEndsAt = 0;
  startsAt = 0; // lobby countdown
  pausedAt = 0; // auction pause
  // battles
  order: string[] = [];
  records: MatchRecord[] = [];
  battle: BattleState | null = null;
  introUntil = 0;
  turnEndsAt = 0;
  acceptActions = false;
  picking = false;
  pickEndsAt = 0;
  picks = new Map<string, number>();
  lastEvents: BEvent[] = [];
  aiNotes: BEvent[] = [];
  log: BEvent[] = [];
  online = false;
  chat: { id: number; from: string; name: string; text: string }[] = [];
  chatNo = 0;
  lastChat = new Map<string, number>();

  onCreate(opts: { bot?: boolean; online?: boolean }) {
    this.roomId = code();
    this.online = !!opts?.online && !opts?.bot;
    if (!this.online) this.setPrivate(true); // friends/computer rooms only via code, never in matchmaking
    if (opts?.bot) this.addBot();
    this.clock.setInterval(() => this.tick(), 200);

    this.onMessage("settings", (c, m: Partial<Settings>) => {
      if (this.phase !== "lobby" || c.sessionId !== this.hostId || typeof m !== "object" || !m) return;
      this.settings = {
        purse: clamp(m.purse, 500, 2000, this.settings.purse),
        squadMax: clamp(m.squadMax, MIN_SQUAD, 10, this.settings.squadMax),
        bidSeconds: clamp(m.bidSeconds, 5, 30, this.settings.bidSeconds),
        poolSize: clamp(m.poolSize, 8, CARDS.length, this.settings.poolSize),
        maxPlayers: clamp(m.maxPlayers, Math.max(2, this.players.size), 8, this.settings.maxPlayers),
        mode: m.mode === "league" ? "league" : "tournament",
        arena: (ARENAS as readonly string[]).includes(String(m.arena)) ? String(m.arena) : this.settings.arena,
        types: Array.isArray(m.types) ? m.types.filter((t) => ALL_TYPES.includes(t)) : this.settings.types,
        tiers: Array.isArray(m.tiers) ? TIERS.filter((t) => m.tiers!.includes(t)) : this.settings.tiers,
        aiLevel: m.aiLevel === "easy" || m.aiLevel === "hard" || m.aiLevel === "normal" ? m.aiLevel : this.settings.aiLevel,
      };
      if (!this.settings.tiers.length) this.settings.tiers = [...TIERS];
      for (const p of this.players.values()) p.ready = p.bot;
      this.updateCap();
      this.sync();
    });

    this.onMessage("addBot", (c) => {
      if (this.phase === "lobby" && c.sessionId === this.hostId && this.players.size < this.settings.maxPlayers) { this.addBot(); this.sync(); }
    });
    this.onMessage("kick", (c, m: { id: string }) => {
      const p = this.players.get(String(m?.id));
      if (this.phase === "lobby" && c.sessionId === this.hostId && p?.bot) { this.players.delete(p.id); this.updateCap(); this.sync(); }
    });

    this.onMessage("ready", (c) => {
      const p = this.players.get(c.sessionId);
      if (this.phase !== "lobby" || !p) return;
      p.ready = !p.ready;
      if (this.players.size >= MIN_PLAYERS && [...this.players.values()].every((x) => x.ready)) this.startAuction();
      this.sync();
    });

    this.onMessage("chat", (c, text: unknown) => {
      const p = this.players.get(c.sessionId), now = Date.now();
      const t = String(text ?? "").replace(/\s+/g, " ").trim().slice(0, 140);
      if (!p || !t || now - (this.lastChat.get(c.sessionId) ?? 0) < 300) return;
      this.lastChat.set(c.sessionId, now);
      this.chat.push({ id: ++this.chatNo, from: p.id, name: p.name, text: t });
      if (this.chat.length > 60) this.chat.shift();
      this.sync();
    });

    this.onMessage("start", (c) => {
      if (this.phase !== "lobby" || c.sessionId !== this.hostId || this.players.size < MIN_PLAYERS || this.startsAt) return;
      for (const p of this.players.values()) p.ready = true;
      this.startsAt = Date.now() + COUNTDOWN_MS;
      this.lock();
      this.sync();
    });

    this.onMessage("pause", (c) => {
      if (this.phase !== "auction" || c.sessionId !== this.hostId || !this.lot) return;
      const now = Date.now();
      if (!this.pausedAt) this.pausedAt = now;
      else {
        const d = now - this.pausedAt;
        this.lot.endsAt += d;
        if (this.lot.soldAt) this.lot.soldAt += d;
        for (const b of this.players.values()) b.botNextAt += d;
        this.pausedAt = 0;
      }
      this.sync();
    });

    this.onMessage("bid", (c, m: { amount: number }) => this.bid(c.sessionId, Number(m?.amount), c));
    this.onMessage("pass", (c) => this.pass(c.sessionId));

    this.onMessage("buyItem", (c, m: { itemId: string; cardIndex?: number }) => {
      const p = this.players.get(c.sessionId);
      if (this.phase !== "shop" || !p || p.shopDone) return;
      const err = canBuy(m?.itemId, p.purse, p.items, p.bought, p.squad.length);
      if (err) return this.err(c, err);
      const id = m.itemId as ItemId;
      if (id === "attack_charm") {
        const i = Number(m.cardIndex);
        if (!p.squad[i] || p.charms.includes(i)) return this.err(c, "Pick a card without a charm");
        p.charms.push(i);
      } else if (id === "evo_stone") {
        const i = Number(m.cardIndex), evo = p.squad[i] && EVOLUTIONS[p.squad[i].id];
        if (!evo) return this.err(c, "That Pokémon can't evolve");
        p.squad[i] = evo;
      } else p.items[id] = (p.items[id] ?? 0) + 1;
      p.purse -= ITEMS[id].price;
      p.bought[id] = (p.bought[id] ?? 0) + 1;
      this.sync();
    });

    this.onMessage("sellItem", (c, m: { itemId: string }) => {
      const p = this.players.get(c.sessionId), id = m?.itemId as ItemId;
      if (this.phase !== "shop" || !p || p.shopDone || !ITEMS[id] || !p.items[id]) return this.err(c, "Nothing to sell");
      p.items[id]!--;
      p.bought[id] = Math.max(0, (p.bought[id] ?? 1) - 1);
      p.purse += sellPrice(ITEMS[id].price);
      this.sync();
    });

    this.onMessage("shopDone", (c) => {
      const p = this.players.get(c.sessionId);
      if (this.phase !== "shop" || !p) return;
      p.shopDone = true;
      if ([...this.players.values()].every((x) => x.shopDone || !x.connected)) this.startBattles();
      this.sync();
    });

    this.onMessage("pick", (c, m: { index: number }) => {
      const side = this.battle?.sides.find((s) => s.id === c.sessionId);
      if (!this.picking || !side?.mustPick || this.picks.has(c.sessionId)) return;
      const card = side.cards[Number(m?.index)];
      if (!card || card.hp <= 0) return this.err(c, "That Pokémon can't battle");
      this.picks.set(c.sessionId, Number(m.index));
      this.afterPick();
    });

    this.onMessage("chooseAction", (c, a: Action) => {
      const p = this.players.get(c.sessionId);
      if (this.phase !== "battle" || !p || !this.acceptActions || !this.battle || p.action || !this.inBattle(p.id)) return;
      const err = validateAction(this.battle, c.sessionId, a);
      if (err) return this.err(c, err);
      p.action = a;
      this.maybeResolve();
    });
  }

  onJoin(c: Client, opts: { name?: string }) {
    if (this.phase !== "lobby" || (this.startsAt && this.startsAt - Date.now() < 3000)) throw new Error("Match already started");
    if (this.players.size >= this.settings.maxPlayers) throw new Error("Room is full");
    const name = String(opts?.name ?? "").trim().slice(0, 16) || `Trainer ${this.players.size + 1}`;
    if (!this.hostId) this.hostId = c.sessionId;
    this.players.set(c.sessionId, this.newPlayer(c.sessionId, name, false));
    if (this.online) this.onlineCountdown();
    this.sync();
  }

  /** Public matches start themselves: 20s after the 2nd player joins, or 5s once the room is full. */
  onlineCountdown() {
    const n = [...this.players.values()].filter((p) => p.connected).length, now = Date.now();
    if (n < MIN_PLAYERS) { this.startsAt = 0; return; }
    for (const p of this.players.values()) p.ready = true;
    const full = this.players.size >= this.settings.maxPlayers;
    this.startsAt = Math.min(this.startsAt || Infinity, now + (full ? COUNTDOWN_MS : ONLINE_WAIT_MS));
    if (full) this.lock();
  }

  newPlayer(id: string, name: string, bot: boolean): Player {
    return { id, name, bot, ready: bot, connected: true, purse: 0, squad: [], bought: {}, items: {}, charms: [], shopDone: false, bidTimes: [], botValue: 0, botNextAt: 0 };
  }

  addBot() {
    const id = `BOT${++this.botCount}`;
    this.players.set(id, this.newPlayer(id, BOT_NAMES[(this.botCount - 1) % BOT_NAMES.length], true));
    this.updateCap();
    if (this.online) this.onlineCountdown();
  }

  /** Human seats = max players minus computer players. */
  updateCap() {
    const bots = [...this.players.values()].filter((p) => p.bot).length;
    this.maxClients = Math.max(1, this.settings.maxPlayers - bots);
    if (this.phase === "lobby") this.clients.length < this.maxClients ? this.unlock() : this.lock();
  }

  async onLeave(c: Client, consented: boolean) {
    const p = this.players.get(c.sessionId);
    if (!p) return;
    p.connected = false;
    this.sync();
    try {
      if (consented) throw new Error("left");
      await this.allowReconnection(c, 30);
      p.connected = true;
      this.sync();
    } catch {
      if (this.phase === "lobby") {
        this.players.delete(c.sessionId);
        if (this.hostId === c.sessionId) this.hostId = [...this.players.values()].find((x) => !x.bot)?.id ?? "";
        this.updateCap();
        if (this.online) this.onlineCountdown();
        this.sync();
      }
      // Later phases: the seat stays and plays on autopilot (basic attacks, auto picks).
    }
  }

  // ---------- Auction ----------
  startAuction() {
    this.phase = "auction";
    this.lock();
    for (const p of this.players.values()) p.purse = this.settings.purse;
    this.pool = buildPool(this.library(), this.settings.poolSize, this.rng);
    this.nextLot();
  }

  /** Cards allowed by the host's type and tier filters (falls back to all if too few). */
  library() {
    const { types, tiers } = this.settings;
    const lib = CARDS.filter((c) => tiers.includes(c.rarity) && (!types.length || c.types.some((t) => types.includes(t))));
    return lib.length >= MIN_SQUAD * this.players.size ? lib : CARDS;
  }

  cheapestRemaining() {
    const rest = [...this.pool.slice(this.poolIdx), ...this.unsold];
    return rest.length ? Math.min(...rest.map((c) => (this.unsoldRound ? unsoldPrice(c.basePrice) : c.basePrice))) : 1;
  }

  nextLot() {
    if (this.poolIdx >= this.pool.length && !this.unsoldRound && this.unsold.length) {
      this.unsoldRound = true;
      this.pool = this.unsold;
      this.unsold = [];
      this.poolIdx = 0;
    }
    const card = this.pool[this.poolIdx];
    const price = card && (this.unsoldRound ? unsoldPrice(card.basePrice) : card.basePrice);
    const reserve = this.cheapestRemaining();
    const bidders = [...this.players.values()].map((p) => ({ id: p.id, purse: p.purse, squadSize: p.squad.length }));
    if (!card || !bidders.some((b) => canStillBid(b, price, this.settings, reserve))) return this.endAuction();
    this.poolIdx++;
    this.lotNo++;
    const now = Date.now();
    this.lot = { passed: new Set(), card, price, currentBid: null, leaderId: null, endsAt: now + FAST_SKIP_MS };
    const target = Math.max(4, Math.min(6, Math.floor(this.pool.length / this.players.size)));
    for (const b of this.players.values()) {
      if (!b.bot) continue;
      // Values a card on its own price, then spreads its purse over a target squad size.
      const share = b.purse / Math.max(1, target - b.squad.length);
      const own = price * (1.3 + this.rng() * 1.2) * (card.rarity === "legendary" ? 1.5 : 1);
      b.botValue = Math.round(Math.max(own, share * (0.5 + this.rng() * 0.7)));
      b.botNextAt = now + 800 + this.rng() * 2200;
    }
    this.sync();
  }

  bid(id: string, amount: number, c?: Client) {
    const p = this.players.get(id);
    const lot = this.lot;
    if (this.phase !== "auction" || !p || !lot || lot.soldAt) return;
    if (this.pausedAt) return this.err(c, "Auction is paused");
    const now = Date.now();
    if (now > lot.endsAt) return this.err(c, "Too late");
    if (lot.passed.has(id)) return this.err(c, "You passed on this card");
    p.bidTimes = p.bidTimes.filter((t) => now - t < 1000);
    if (p.bidTimes.length >= 5) return this.err(c, "Slow down");
    p.bidTimes.push(now);
    const err = validateBid({ id: p.id, purse: p.purse, squadSize: p.squad.length }, amount, lot.price, lot.currentBid, lot.leaderId, this.settings, this.cheapestRemaining());
    if (err) return this.err(c, err);
    lot.currentBid = amount;
    lot.leaderId = p.id;
    lot.endsAt = now + this.settings.bidSeconds * 1000;
    for (const b of this.players.values()) if (b.bot) b.botNextAt = now + 1000 + this.rng() * 3500;
    this.checkAllPassed();
    this.sync();
  }

  /** Sit out the rest of this card. Once nobody else can or will bid, the card closes right away. */
  pass(id: string) {
    const lot = this.lot;
    if (this.phase !== "auction" || !lot || lot.soldAt || this.pausedAt || lot.leaderId === id || !this.players.has(id)) return;
    lot.passed.add(id);
    this.checkAllPassed();
    this.sync();
  }

  checkAllPassed() {
    const lot = this.lot;
    if (!lot || lot.soldAt) return;
    const reserve = this.cheapestRemaining(), next = minBid(lot.price, lot.currentBid);
    const stillIn = [...this.players.values()].filter((p) => p.id !== lot.leaderId && p.connected && !lot.passed.has(p.id)
      && !validateBid({ id: p.id, purse: p.purse, squadSize: p.squad.length }, next, lot.price, lot.currentBid, lot.leaderId, this.settings, reserve));
    if (!stillIn.length && (lot.passed.size || lot.leaderId)) this.closeLot();
  }

  botBid(now: number) {
    const lot = this.lot;
    if (!lot || lot.soldAt) return;
    for (const b of this.players.values()) {
      if (!b.bot || lot.leaderId === b.id || lot.passed.has(b.id) || now < b.botNextAt) continue;
      const next = minBid(lot.price, lot.currentBid);
      b.botNextAt = now + 1000 + this.rng() * 2500;
      if (next <= b.botValue && (b.squad.length < MIN_SQUAD || this.rng() < 0.9)) {
        // Jump bids like a real auction: 1-4 steps at once, never above what it thinks the card is worth
        let amt = next;
        for (let k = Math.floor(this.rng() * 4); k > 0 && amt + increment(amt) <= b.botValue; k--) amt += increment(amt);
        this.bid(b.id, amt); return;
      }
      if (next > b.botValue) { this.pass(b.id); return; }
    }
  }

  closeLot() {
    const lot = this.lot!;
    lot.soldAt = Date.now();
    const w = lot.leaderId && this.players.get(lot.leaderId);
    if (w) {
      w.purse -= lot.currentBid!;
      w.squad.push(lot.card);
      lot.result = `${w.name} bought ${lot.card.name} for ${fmtBerries(lot.currentBid!)} Berries`;
    } else {
      if (!this.unsoldRound) this.unsold.push(lot.card);
      lot.result = `${lot.card.name} unsold`;
    }
    this.sync();
  }

  endAuction() {
    this.lot = null;
    // Anyone short of the minimum gets free leftover cards so every player can battle.
    const owned = new Set([...this.players.values()].flatMap((p) => p.squad.map((c) => c.id)));
    const spare = [...CARDS].filter((c) => !owned.has(c.id)).sort((a, b) => a.basePrice - b.basePrice);
    for (const p of this.players.values()) while (p.squad.length < MIN_SQUAD && spare.length) p.squad.push(spare.shift()!);
    this.phase = "shop";
    this.shopEndsAt = Date.now() + SHOP_MS;
    for (const b of this.players.values()) {
      if (!b.bot) continue;
      b.squad.forEach((c, i) => { if (EVOLUTIONS[c.id] && b.purse >= ITEMS.evo_stone.price + 4) { b.squad[i] = EVOLUTIONS[c.id]; b.purse -= ITEMS.evo_stone.price; } });
      for (const id of ["big_potion", "small_potion", "revive", "small_potion", "energy", "small_potion"] as ItemId[]) {
        if (!canBuy(id, b.purse, b.items, b.bought, b.squad.length)) {
          b.items[id] = (b.items[id] ?? 0) + 1; b.bought[id] = (b.bought[id] ?? 0) + 1; b.purse -= ITEMS[id].price;
        }
      }
      b.shopDone = true;
    }
    this.sync();
  }

  // ---------- Battles (tournament or league) ----------
  inBattle(id: string) {
    return !!this.battle?.sides.some((s) => s.id === id);
  }

  startBattles() {
    if (this.phase !== "shop") return;
    this.phase = "battle";
    this.order = [...this.players.keys()];
    this.nextMatch();
  }

  nextMatch() {
    const pair = nextPair(this.settings.mode, this.order, this.records);
    if (!pair) {
      this.phase = "results";
      this.sync();
      this.clock.setTimeout(() => this.disconnect(), 300000);
      return;
    }
    // Fresh HP every match; items bought in the shop carry over until used.
    this.battle = createBattle(pair.map((id) => {
      const p = this.players.get(id)!;
      return { id, items: p.items, cards: p.squad.map((c, i) => toBattleCard(c, `${id}-${i}`, p.charms.includes(i))) };
    }), this.settings.arena);
    this.lastEvents = [];
    this.picking = false;
    this.acceptActions = false;
    this.introUntil = Date.now() + INTRO_MS;
    this.log.push({ t: "info", text: `Match ${this.records.length + 1}: ${pair.map((id) => this.players.get(id)!.name).join(" vs ")}` });
    this.sync();
  }

  enterPick() {
    this.picking = true;
    this.acceptActions = false;
    this.picks.clear();
    this.pickEndsAt = Date.now() + PICK_MS;
    for (const s of this.battle!.sides) if (s.mustPick && this.players.get(s.id)!.bot) this.clock.setTimeout(() => this.botPick(s.id), 900);
    this.sync();
  }

  afterPick(force = false) {
    const st = this.battle!;
    const waiting = st.sides.filter((s) => s.mustPick && !this.picks.has(s.id));
    if (waiting.length && !force && waiting.some((s) => this.players.get(s.id)!.connected)) return this.sync();
    const ev: BEvent[] = [];
    for (const s of st.sides) {
      if (!s.mustPick) continue;
      const e = this.picks.has(s.id) ? pickActive(st, s.id, this.picks.get(s.id)!, TYPE_CHART) : null;
      const r = e && typeof e !== "string" ? e : autoPick(st, s.id, TYPE_CHART);
      if (typeof r !== "string") ev.push(...r);
    }
    this.picking = false;
    this.lastEvents = ev;
    this.log.push(...ev);
    this.newTurn();
  }

  botPick(id: string) {
    const st = this.battle, me = st?.sides.find((s) => s.id === id);
    if (!this.picking || !me?.mustPick) return;
    const d = choosePick(st!, id, TYPE_CHART);
    this.log.push({ t: "ai", side: id, text: d.reason });
    this.picks.set(id, d.index);
    this.afterPick();
  }

  newTurn() {
    startTurn(this.battle!);
    for (const p of this.players.values()) p.action = undefined;
    this.turnEndsAt = Date.now() + TURN_MS;
    this.acceptActions = true;
    for (const s of this.battle!.sides) if (this.players.get(s.id)!.bot) this.clock.setTimeout(() => this.botAct(s.id), 700 + this.rng() * 1200);
    this.sync();
  }

  maybeResolve() {
    const sides = this.battle!.sides.map((s) => this.players.get(s.id)!);
    if (sides.every((p) => p.action || !p.connected)) this.resolve();
    else this.sync();
  }

  resolve() {
    if (!this.acceptActions) return;
    this.acceptActions = false;
    const st = this.battle!;
    const actions: Record<string, Action> = {};
    for (const s of st.sides) { const a = this.players.get(s.id)!.action; if (a) actions[s.id] = a; }
    this.lastEvents = resolveTurn(st, actions, TYPE_CHART, this.rng);
    this.log.push({ t: "info", text: `T${String(st.turn).padStart(2, "0")}` }, ...this.aiNotes, ...this.lastEvents);
    this.aiNotes = [];
    this.sync();
    this.clock.setTimeout(() => {
      if (st.winner) this.finishMatch();
      else if (needsPick(st)) this.enterPick();
      else this.newTurn();
    }, ANIM_MS);
  }

  finishMatch() {
    const st = this.battle!;
    for (const s of st.sides) this.players.get(s.id)!.items = { ...s.items };
    this.records.push({
      a: st.sides[0].id, b: st.sides[1].id, winner: st.winner!,
      dmg: Object.fromEntries(st.sides.map((s) => [s.id, s.cards.reduce((a, c) => a + c.dealt, 0)])),
      // Payout = trainer base x opponent's highest level + a bonus per knockout (economy.ts)
      prize: Object.fromEntries(st.sides.map((s) => {
        const foe = st.sides.find((x) => x !== s)!;
        const res = st.winner === "draw" ? "draw" : st.winner === s.id ? "win" : "loss";
        return [s.id, battlePrize(res, Math.max(...foe.cards.map((c) => c.level)), foe.cards.filter((c) => c.hp <= 0).length)];
      })),
    });
    this.nextMatch();
  }

  botAct(id: string) {
    const st = this.battle, bot = this.players.get(id);
    if (!st || !bot || !this.acceptActions || bot.action || !this.inBattle(id)) return;
    const d = chooseAction(st, id, TYPE_CHART, this.settings.aiLevel ?? "normal");
    let a: Action = d.action;
    if (validateAction(st, id, a)) a = defaultAction(st.sides.find((s) => s.id === id)!);
    else this.aiNotes.push({ t: "ai", side: id, text: d.reason });
    bot.action = a;
    this.maybeResolve();
  }

  // ---------- Loop & views ----------
  tick() {
    const now = Date.now();
    if (this.phase === "lobby" && this.startsAt && now >= this.startsAt) { this.startsAt = 0; this.startAuction(); }
    else if (this.phase === "auction" && this.pausedAt) return;
    else if (this.phase === "auction") {
      this.botBid(now);
      if (this.lot && !this.lot.soldAt && now >= this.lot.endsAt) this.closeLot();
      else if (this.lot?.soldAt && now - this.lot.soldAt >= LOT_PAUSE_MS) this.nextLot();
    } else if (this.phase === "shop" && now >= this.shopEndsAt) this.startBattles();
    else if (this.phase === "battle" && this.battle) {
      if (this.introUntil && now >= this.introUntil) { this.introUntil = 0; this.enterPick(); }
      else if (this.acceptActions && now >= this.turnEndsAt) this.resolve();
      else if (this.picking && now >= this.pickEndsAt) this.afterPick(true);
    }
  }

  err(c: Client | undefined, message: string) {
    c?.send("error", message);
  }

  sync() {
    const now = Date.now();
    const name = (id: string) => this.players.get(id)?.name ?? id;
    for (const c of this.clients) {
      const me = c.sessionId;
      c.send("view", {
        phase: this.phase, online: this.online, chat: this.chat, startMs: this.startsAt ? Math.max(0, this.startsAt - now) : 0, code: this.roomId, you: me, hostId: this.hostId, settings: this.settings,
        players: [...this.players.values()].map((p) => ({
          id: p.id, name: p.name, bot: p.bot, ready: p.ready, connected: p.connected, purse: p.purse, squad: p.squad,
          shopDone: p.shopDone, chosen: !!p.action,
          ...(p.id === me ? { items: p.items, bought: p.bought, charms: p.charms } : {}),
        })),
        auction: this.lot && {
          lotNo: this.lotNo, total: this.pool.length, unsoldRound: this.unsoldRound, card: this.lot.card, price: this.lot.price,
          currentBid: this.lot.currentBid, leaderId: this.lot.leaderId, msLeft: Math.max(0, this.lot.endsAt - (this.pausedAt || now)), paused: !!this.pausedAt,
          passed: [...this.lot.passed], minBid: minBid(this.lot.price, this.lot.currentBid), result: this.lot.result ?? null,
        },
        shopMsLeft: Math.max(0, this.shopEndsAt - now),
        battle: this.battle && {
          ...this.battle,
          msLeft: this.introUntil ? Math.max(0, this.introUntil - now) : this.acceptActions ? Math.max(0, this.turnEndsAt - now) : this.picking ? Math.max(0, this.pickEndsAt - now) : 0,
          intro: !!this.introUntil, accepting: this.acceptActions, events: this.lastEvents, picking: this.picking, youPicked: this.picks.has(me),
        },
        tour: this.phase === "battle" || this.phase === "results" ? {
          matchNo: this.records.length + (this.phase === "battle" ? 1 : 0), total: totalMatches(this.settings.mode, this.order.length),
          records: this.records.map((r) => ({ ...r, aName: name(r.a), bName: name(r.b) })),
          standings: standings(this.order, this.records).map((s) => ({ ...s, name: name(s.id) })),
          champion: this.phase === "results" ? champion(this.settings.mode, this.order, this.records) : null,
          queue: this.settings.mode === "tournament" ? this.order.slice(this.records.length + 2).map(name) : [],
        } : null,
        log: this.phase === "results" ? this.log : this.phase === "battle" ? this.log.slice(-80) : undefined,
      });
    }
  }
}
