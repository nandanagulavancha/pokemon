import type { Action, CardDef, ItemId, TypeChart, Weather } from "../types";
import { boosted, modify } from "./showdown";
import type { Rng } from "../rng";
import { type BattleState, type BCard, type BEvent, type BSide, LEVEL, TURN_CAP, ZERO_STAGES, active, foeOf } from "./model";
import { calcStats, stageMult } from "./stats";
import { typeEffectiveness } from "./typechart";
import { speedAbilityMod } from "./abilities";
import { executeMove, changeStat } from "./moves";
import { beforeMove, endOfTurn } from "./status";

const ARENA_WEATHER: Record<string, Weather> = { fire: "sun", water: "rain", ice: "snow" };

/** Build a battle-ready Pokémon from card data (level 50, IV 31, 84 EVs, neutral nature unless given). */
export function toBattleCard(def: CardDef, uid: string, charm: boolean | number = false, nature = "hardy"): BCard {
  const stats = calcStats(def, LEVEL, nature);
  return {
    uid, defId: def.id, name: def.name, types: def.types, level: LEVEL, nature, ability: def.ability ?? "", heldItem: charm ? "attack_charm" : null,
    stats, maxHp: stats.hp, hp: stats.hp, moves: def.moves, pp: Object.fromEntries(def.moves.map((m) => [m.id, m.pp])),
    status: null, sleepTurns: 0, toxicCount: 0, confusion: 0, stages: ZERO_STAGES(), revealed: [], dealt: 0,
    attack: stats.atk, defense: stats.def, speed: stats.spe,
  };
}

export function createBattle(sides: { id: string; cards: BCard[]; items: Partial<Record<ItemId, number>> }[], arena = "basic"): BattleState {
  const w = ARENA_WEATHER[arena] ?? null;
  return {
    sides: sides.map((s) => ({ ...s, active: 0, items: { ...s.items }, mustPick: true, hazards: { stealthRock: false }, protectCount: 0, protecting: false, flinched: false })),
    turn: 0, winner: null, arena, weather: w, weatherTurns: 0, arenaWeather: w,
  };
}

export function effectiveSpeed(c: BCard, st: Pick<BattleState, "weather">) {
  // Showdown order: boosted stat -> ability modifiers (chained) -> paralysis floor(x * 50 / 100)
  const spe = modify(boosted(c.stats.spe, c.stages.spe), speedAbilityMod(c, st.weather));
  return c.status === "par" ? Math.floor((spe * 50) / 100) : spe;
}

export const needsPick = (st: BattleState) => st.sides.some((s) => s.mustPick);
export function startTurn(st: BattleState) { st.turn++; }

/** Switch-in: stat stages and confusion reset on the Pokémon leaving; hazards and Intimidate trigger on entry. */
function switchIn(st: BattleState, s: BSide, idx: number, chart: TypeChart | null, ev: BEvent[]) {
  const out = active(s);
  if (out) { out.stages = ZERO_STAGES(); out.confusion = 0; if (out.status === "tox") out.toxicCount = 0; }
  s.active = idx;
  const c = active(s);
  ev.push({ t: "switch", side: s.id, card: c.name });
  if (s.hazards.stealthRock && chart) {
    const dmg = Math.max(1, Math.floor((c.maxHp * typeEffectiveness(chart, "rock", c.types)) / 8));
    c.hp = Math.max(0, c.hp - dmg);
    ev.push({ t: "residual", side: s.id, card: c.name, dmg, hp: c.hp, source: "Stealth Rock" });
    if (c.hp <= 0) { ev.push({ t: "ko", side: s.id, card: c.name }); return; }
  }
  const foe = foeOf(st, s), fc = active(foe);
  if (c.ability === "intimidate" && fc && fc.hp > 0 && !foe.mustPick) changeStat(fc, foe, "atk", -1, ev, true);
}

/** Free pick of the active card (lead, or replacement after a KO). */
export function pickActive(st: BattleState, sideId: string, idx: number, chart: TypeChart | null = null): BEvent[] | string {
  const s = st.sides.find((x) => x.id === sideId);
  if (!s || !s.mustPick) return "Nothing to pick";
  const c = s.cards[idx];
  if (!c || c.hp <= 0) return "That Pokémon can't battle";
  const ev: BEvent[] = [];
  s.mustPick = false;
  s.active = -1 as unknown as number; // nothing is "leaving" on a forced pick
  switchIn(st, s, idx, chart, ev);
  if (c.hp <= 0) s.mustPick = s.cards.some((x) => x.hp > 0);
  return ev;
}

/** Timeout fallback: healthiest Pokémon. */
export function autoPick(st: BattleState, sideId: string, chart: TypeChart | null = null) {
  const s = st.sides.find((x) => x.id === sideId)!;
  const best = s.cards.map((c, i) => [c.hp / c.maxHp, i]).filter(([hp]) => hp > 0).sort((a, b) => b[0] - a[0])[0];
  return pickActive(st, sideId, best[1], chart);
}

export function validateAction(st: BattleState, sideId: string, a: Action): string | null {
  const s = st.sides.find((x) => x.id === sideId);
  if (!s || st.winner || needsPick(st)) return "Battle not running";
  const c = active(s);
  if (a.type === "move") {
    if (a.moveId === "struggle") return c.moves.some((m) => c.pp[m.id] > 0) ? "You still have PP" : null;
    const mv = c.moves.find((m) => m.id === a.moveId);
    if (!mv) return "Unknown move";
    if ((c.pp[mv.id] ?? 0) <= 0) return "No PP left for that move";
  } else if (a.type === "switch") {
    const t = s.cards[a.to];
    if (!t || t.hp <= 0 || a.to === s.active) return "Can't switch there";
  } else if (a.type === "item") {
    if (!s.items[a.itemId]) return "You don't have that item";
    if (a.itemId === "revive" && !s.cards.some((x) => x.hp <= 0)) return "Nobody to revive";
    if (a.itemId === "attack_charm" || a.itemId === "evo_stone") return "That item is used in the shop";
  } else return "Bad action";
  return null;
}

/** Default when a player times out: first move with PP left (or Struggle). */
export const defaultAction = (s: BSide): Action => ({ type: "move", moveId: active(s).moves.find((m) => active(s).pp[m.id] > 0)?.id ?? "struggle" });

function useItem(s: BSide, id: ItemId, ev: BEvent[]) {
  s.items[id] = (s.items[id] ?? 0) - 1;
  let c = active(s);
  if (id === "small_potion") c.hp = Math.min(c.maxHp, c.hp + 30);
  if (id === "big_potion") c.hp = Math.min(c.maxHp, c.hp + 70);
  if (id === "energy") for (const m of c.moves) c.pp[m.id] = Math.min(m.pp, c.pp[m.id] + 10);
  if (id === "cleanse") { c.status = null; c.confusion = 0; }
  if (id === "revive") { c = s.cards.find((x) => x.hp <= 0)!; c.hp = Math.floor(c.maxHp / 2); c.status = null; }
  ev.push({ t: "item", side: s.id, item: id, card: c.name, hp: c.hp });
}

function checkEnd(st: BattleState, ev: BEvent[]): boolean {
  const left = st.sides.filter((s) => s.cards.some((c) => c.hp > 0));
  if (left.length <= 1) st.winner = left[0]?.id ?? "draw";
  else if (st.turn >= TURN_CAP) {
    const pct = (s: BSide) => s.cards.reduce((a, c) => a + c.hp / c.maxHp, 0) / s.cards.length;
    const [a, b] = st.sides;
    st.winner = pct(a) === pct(b) ? "draw" : pct(a) > pct(b) ? a.id : b.id;
    ev.push({ t: "info", text: `Turn ${TURN_CAP} reached: the team with more HP left wins` });
  } else return false;
  ev.push({ t: "end", winner: st.winner });
  return true;
}

/**
 * Turn sequence: switches (fastest first) -> items -> moves (priority bracket, then Speed, ties random)
 * -> end-of-turn residuals and weather -> faint check (fainted actives must be replaced, for free).
 */
export function resolveTurn(st: BattleState, actions: Record<string, Action>, chart: TypeChart, rng: Rng): BEvent[] {
  const ev: BEvent[] = [];
  for (const s of st.sides) { s.flinched = false; s.protecting = false; }
  const chosen = new Map(st.sides.map((s) => {
    const a = actions[s.id];
    return [s.id, a && !validateAction(st, s.id, a) ? a : defaultAction(s)] as const;
  }));
  const bySpeed = [...st.sides].sort((a, b) => effectiveSpeed(active(b), st) - effectiveSpeed(active(a), st) || (rng() < 0.5 ? -1 : 1));

  for (const s of bySpeed) { const a = chosen.get(s.id)!; if (a.type === "switch") switchIn(st, s, a.to, chart, ev); }
  for (const s of bySpeed) { const a = chosen.get(s.id)!; if (a.type === "item") useItem(s, a.itemId, ev); }

  const prio = (s: BSide) => { const a = chosen.get(s.id) as { moveId: string }; return active(s).moves.find((m) => m.id === a.moveId)?.priority ?? 0; };
  const movers = st.sides.filter((s) => chosen.get(s.id)!.type === "move")
    .map((s) => ({ s, p: prio(s), spe: effectiveSpeed(active(s), st), r: rng() }))
    .sort((x, y) => y.p - x.p || y.spe - x.spe || x.r - y.r).map((x) => x.s);

  let acted = 0;
  for (const s of movers) {
    const c = active(s);
    if (c.hp <= 0) continue;
    const foe = active(foeOf(st, s));
    if (foe.hp <= 0 && acted > 0) continue;
    const why = beforeMove(c, s, rng, ev);
    if (why) { if (why !== "hurt itself in confusion") ev.push({ t: "cant", side: s.id, card: c.name, reason: why }); acted++; continue; }
    executeMove(st, s, (chosen.get(s.id) as { moveId: string }).moveId, acted === 0, chart, rng, ev);
    acted++;
  }

  endOfTurn(st, chart, ev);
  if (!checkEnd(st, ev)) for (const s of st.sides) if (active(s).hp <= 0) s.mustPick = true;
  return ev;
}
