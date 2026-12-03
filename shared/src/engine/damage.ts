import type { Move, TypeChart } from "../types";
import type { Rng } from "../rng";
import { type BattleState, type BCard } from "./model";
import { CRIT_ODDS, boosted, chain, modify, randomizer, trunc } from "./showdown";
import { typeEffectiveness } from "./typechart";
import { abilityImmunity, attackStatMods, ignoresBurnPenalty, stabMult } from "./abilities";

export const ARENA_TERRAIN = ["electric", "grass", "psychic"]; // official terrains: x1.3 for grounded attackers
export const ARENA_HOUSE_RULE = ["dragon", "dark", "fairy"]; // no official equivalent: x1.3 house rule
export const CRIT_CHANCE = CRIT_ODDS.map((n) => 1 / n); // Gen 7+ crit stages

export interface DamageResult { dmg: number; mult: number; crit: boolean; notes: string[] }

const grounded = (c: BCard) => !c.types.includes("flying") && c.ability !== "levitate";

/**
 * Damage calculation ported step for step from Pokémon Showdown (sim/battle-actions.ts getDamage + modifyDamage):
 *   base power chain -> boosted stats + stat modifiers -> floor(floor(floor(2L/5+2) * BP * A / D) / 50) + 2
 *   -> weather -> crit x1.5 -> random 85-100% -> STAB -> type (x2 / halve per step) -> burn -> final modifiers.
 * Every multiplier uses Showdown's 4096-based rounding. `roll` (85-100) and `crit` let the AI and tests pin results.
 */
export function calcDamage(st: Pick<BattleState, "weather" | "arena">, atk: BCard, def: BCard, move: Move, chart: TypeChart, rng: Rng,
  opts: { roll?: number; crit?: boolean } = {}): DamageResult {
  const notes: string[] = [];
  const mult = typeEffectiveness(chart, move.type, def.types);
  if (mult === 0 || abilityImmunity(def, move).immune) return { dmg: 0, mult: 0, crit: false, notes: ["immune"] };
  const crit = opts.crit ?? rng() < CRIT_CHANCE[Math.min(3, move.crit ?? 0)];
  const physical = move.category === "physical";

  // Base power (BasePower event): Technician, terrain-style arena boost
  const bpMods: (number | [number, number])[] = [];
  if (atk.ability === "technician" && move.power <= 60) bpMods.push(1.5);
  if ((ARENA_TERRAIN.includes(st.arena) && grounded(atk) || ARENA_HOUSE_RULE.includes(st.arena)) && move.type === st.arena) { bpMods.push([5325, 4096]); notes.push(`${st.arena} arena`); }
  const power = Math.max(1, modify(move.power, chain(bpMods)));

  // Stats with boosts; a crit ignores the attacker's drops and the defender's raises
  let aB = physical ? atk.stages.atk : atk.stages.spa, dB = physical ? def.stages.def : def.stages.spd;
  if (crit) { aB = Math.max(0, aB); dB = Math.min(0, dB); }
  const A = modify(boosted(physical ? atk.stats.atk : atk.stats.spa, aB), chain(attackStatMods(atk, def, move)));
  const dMods: number[] = [];
  if (st.weather === "snow" && physical && def.types.includes("ice")) dMods.push(1.5);
  if (st.weather === "sand" && !physical && def.types.includes("rock")) dMods.push(1.5);
  const D = Math.max(1, modify(boosted(physical ? def.stats.def : def.stats.spd, dB), chain(dMods)));

  let d = trunc(trunc(trunc(trunc((2 * atk.level) / 5 + 2) * power * A) / D) / 50) + 2;
  // Weather
  if (st.weather === "rain" && (move.type === "water" || move.type === "fire")) { d = modify(d, move.type === "water" ? 1.5 : 0.5); if (move.type === "water") notes.push("rain"); }
  if (st.weather === "sun" && (move.type === "fire" || move.type === "water")) { d = modify(d, move.type === "fire" ? 1.5 : 0.5); if (move.type === "fire") notes.push("sun"); }
  if (crit) { d = trunc(d * 1.5); notes.push("critical hit"); }
  d = randomizer(d, rng, opts.roll != null && opts.roll <= 1 ? Math.round(opts.roll * 100) : opts.roll); // roll: 85-100 or 0.85-1
  if (atk.types.includes(move.type)) { d = modify(d, stabMult(atk)); notes.push("STAB"); }
  // Type effectiveness: doubled or halved once per step, exactly like Showdown
  const steps = Math.round(Math.log2(mult));
  for (let i = 0; i < steps; i++) d *= 2;
  for (let i = 0; i > steps; i--) d = trunc(d / 2);
  if (atk.status === "brn" && physical && !ignoresBurnPenalty(atk)) { d = modify(d, 0.5); notes.push("burn halves it"); }
  if (atk.heldItem === "attack_charm") d = modify(d, chain([[4505, 4096]])); // x1.1 house item, applied like Life Orb
  return { dmg: Math.max(1, d), mult, crit, notes };
}

/** Expected damage used by the AI: average roll, crit chance blended in, no randomness. */
export function expectedDamage(st: Pick<BattleState, "weather" | "arena">, atk: BCard, def: BCard, move: Move, chart: TypeChart) {
  if (move.category === "status" || !move.power) return { avg: 0, min: 0, mult: 1 };
  const zero = () => 0;
  const pc = CRIT_CHANCE[Math.min(3, move.crit ?? 0)];
  const n = calcDamage(st, atk, def, move, chart, zero, { roll: 92, crit: false });
  const c = calcDamage(st, atk, def, move, chart, zero, { roll: 92, crit: true });
  const lo = calcDamage(st, atk, def, move, chart, zero, { roll: 85, crit: false });
  const hits = move.minHits ? (move.minHits === move.maxHits ? move.minHits : 3.1) : 1;
  return { avg: (n.dmg * (1 - pc) + c.dmg * pc) * hits, min: lo.dmg * (move.minHits ?? 1), mult: n.mult };
}
