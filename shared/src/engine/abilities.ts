import type { Move, Weather } from "../types";
import type { BCard } from "./model";

/**
 * Supported abilities. Anything not listed here has no battle effect (documented in ENGINE.md).
 * Hooks are pure functions so the damage calculator and turn manager stay ability-agnostic.
 */
const PINCH: Record<string, string> = { blaze: "fire", torrent: "water", overgrow: "grass", swarm: "bug" };
const WEATHER_SPEED: Record<string, Weather> = { "swift-swim": "rain", chlorophyll: "sun", "sand-rush": "sand", "slush-rush": "snow" };
const ABSORB: Record<string, string> = { "water-absorb": "water", "volt-absorb": "electric", "flash-fire": "fire", "sap-sipper": "grass" };
const CONTACT_STATUS: Record<string, "par" | "brn" | "psn"> = { static: "par", "flame-body": "brn", "poison-point": "psn" };

export const SUPPORTED_ABILITIES = [...Object.keys(PINCH), ...Object.keys(WEATHER_SPEED), ...Object.keys(ABSORB), ...Object.keys(CONTACT_STATUS),
  "levitate", "intimidate", "thick-fat", "guts", "adaptability", "technician", "sturdy", "inner-focus", "huge-power", "pure-power", "limber", "insomnia", "vital-spirit", "immunity", "water-veil", "keen-eye", "clear-body", "sand-veil", "snow-cloak"];

/** Full immunity to a move type. Absorb abilities also heal 25%. */
export function abilityImmunity(def: BCard, move: Move): { immune: boolean; heal?: boolean } {
  if (def.ability === "levitate" && move.type === "ground" && move.category !== "status") return { immune: true };
  if (ABSORB[def.ability] === move.type) return { immune: true, heal: def.ability !== "flash-fire" };
  return { immune: false };
}

/** Multiplier on the attacking stat. */
export function attackStatMod(atk: BCard, move: Move): number {
  let m = 1;
  if (PINCH[atk.ability] === move.type && atk.hp <= atk.maxHp / 3) m *= 1.5;
  if (atk.ability === "guts" && atk.status && move.category === "physical") m *= 1.5;
  if ((atk.ability === "huge-power" || atk.ability === "pure-power") && move.category === "physical") m *= 2;
  return m;
}

export const powerMod = (atk: BCard, move: Move) => (atk.ability === "technician" && move.power <= 60 ? 1.5 : 1);
export const stabMult = (atk: BCard) => (atk.ability === "adaptability" ? 2 : 1.5);
export const defenderMod = (def: BCard, move: Move) => (def.ability === "thick-fat" && (move.type === "fire" || move.type === "ice") ? 0.5 : 1);
export const speedAbilityMod = (c: BCard, weather: Weather | null) => (weather && WEATHER_SPEED[c.ability] === weather ? 2 : 1);
export const ignoresBurnPenalty = (c: BCard) => c.ability === "guts";
export const preventsFlinch = (c: BCard) => c.ability === "inner-focus";
export const preventsStatDrop = (c: BCard) => c.ability === "clear-body";
export const contactStatus = (def: BCard) => CONTACT_STATUS[def.ability];

/** Abilities that block a status condition outright. */
export function abilityBlocksStatus(c: BCard, s: string): boolean {
  return (c.ability === "limber" && s === "par") || ((c.ability === "insomnia" || c.ability === "vital-spirit") && s === "slp")
    || (c.ability === "immunity" && (s === "psn" || s === "tox")) || (c.ability === "water-veil" && s === "brn");
}
