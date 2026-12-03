import type { Move, TypeChart } from "../types";
import type { Rng } from "../rng";
import { type BattleState, type BCard } from "./model";
import { stageMult } from "./stats";
import { typeEffectiveness } from "./typechart";
import { abilityImmunity, attackStatMod, defenderMod, ignoresBurnPenalty, powerMod, stabMult } from "./abilities";

export const ARENA_TERRAIN = ["electric", "grass", "psychic"]; // official terrains: x1.3 for grounded attackers
export const ARENA_HOUSE_RULE = ["dragon", "dark", "fairy"]; // no official equivalent: x1.3 house rule
export const CRIT_CHANCE = [1 / 24, 1 / 8, 1 / 2, 1]; // Gen 7+ crit stages

export interface DamageResult { dmg: number; mult: number; crit: boolean; notes: string[] }

/** Pokémon rounding: round half down. */
const pokeRound = (x: number) => (x % 1 > 0.5 ? Math.ceil(x) : Math.floor(x));
const grounded = (c: BCard) => !c.types.includes("flying") && c.ability !== "levitate";

/**
 * Gen 5+ damage formula:
 *   base = floor(floor(floor(2L/5 + 2) * Power * A / D) / 50) + 2
 *   then x weather x crit(1.5) x random(0.85-1.00) x STAB x type x burn x other
 * `roll` lets the AI evaluate fixed rolls; `forceCrit` lets tests pin crits.
 */
export function calcDamage(st: Pick<BattleState, "weather" | "arena">, atk: BCard, def: BCard, move: Move, chart: TypeChart, rng: Rng,
  opts: { roll?: number; crit?: boolean } = {}): DamageResult {
  const notes: string[] = [];
  const mult = typeEffectiveness(chart, move.type, def.types);
  if (mult === 0 || abilityImmunity(def, move).immune) return { dmg: 0, mult: 0, crit: false, notes: ["immune"] };
  const critStage = Math.min(3, move.crit ?? 0);
  const crit = opts.crit ?? rng() < CRIT_CHANCE[critStage];
  const physical = move.category === "physical";
  const aStage = physical ? atk.stages.atk : atk.stages.spa, dStage = physical ? def.stages.def : def.stages.spd;
  let A = (physical ? atk.stats.atk : atk.stats.spa) * stageMult(crit ? Math.max(0, aStage) : aStage);
  let D = (physical ? def.stats.def : def.stats.spd) * stageMult(crit ? Math.min(0, dStage) : dStage);
  A = Math.floor(A * attackStatMod(atk, move) * defenderMod(def, move));
  if (st.weather === "snow" && physical && def.types.includes("ice")) D *= 1.5;
  if (st.weather === "sand" && !physical && def.types.includes("rock")) D *= 1.5;
  D = Math.max(1, Math.floor(D));
  const power = Math.floor(move.power * powerMod(atk, move));
  let d = Math.floor(Math.floor((Math.floor((2 * atk.level) / 5 + 2) * power * A) / D) / 50) + 2;
  if (st.weather === "rain") { if (move.type === "water") { d = pokeRound(d * 1.5); notes.push("rain"); } if (move.type === "fire") d = pokeRound(d * 0.5); }
  if (st.weather === "sun") { if (move.type === "fire") { d = pokeRound(d * 1.5); notes.push("sun"); } if (move.type === "water") d = pokeRound(d * 0.5); }
  if (crit) { d = Math.floor(d * 1.5); notes.push("critical hit"); }
  const roll = opts.roll ?? (85 + Math.floor(rng() * 16)) / 100;
  d = Math.floor(d * roll);
  if (atk.types.includes(move.type)) { d = pokeRound(d * stabMult(atk)); notes.push("STAB"); }
  d = Math.floor(d * mult);
  if (atk.status === "brn" && physical && !ignoresBurnPenalty(atk)) { d = pokeRound(d * 0.5); notes.push("burn halves it"); }
  let other = 1;
  if ((ARENA_TERRAIN.includes(st.arena) && grounded(atk) || ARENA_HOUSE_RULE.includes(st.arena)) && move.type === st.arena) { other *= 1.3; notes.push(`${st.arena} arena`); }
  if (atk.heldItem === "attack_charm") other *= 1.1;
  d = pokeRound(d * other);
  return { dmg: Math.max(1, d), mult, crit, notes };
}

/** Expected damage used by the AI: average roll, crit chance blended in, no randomness. */
export function expectedDamage(st: Pick<BattleState, "weather" | "arena">, atk: BCard, def: BCard, move: Move, chart: TypeChart) {
  if (move.category === "status" || !move.power) return { avg: 0, min: 0, mult: 1 };
  const zero = () => 0;
  const pc = CRIT_CHANCE[Math.min(3, move.crit ?? 0)];
  const n = calcDamage(st, atk, def, move, chart, zero, { roll: 0.925, crit: false });
  const c = calcDamage(st, atk, def, move, chart, zero, { roll: 0.925, crit: true });
  const lo = calcDamage(st, atk, def, move, chart, zero, { roll: 0.85, crit: false });
  const hits = move.minHits ? (move.minHits === move.maxHits ? move.minHits : 3.1) : 1;
  return { avg: (n.dmg * (1 - pc) + c.dmg * pc) * hits, min: lo.dmg * (move.minHits ?? 1), mult: n.mult };
}
