/**
 * Number helpers ported from Pokémon Showdown's simulator (sim/battle.ts, sim/pokemon.ts), MIT licence,
 * https://github.com/smogon/pokemon-showdown. The game does not run Showdown; it reuses its exact arithmetic
 * so damage, stats and accuracy round the same way the official games (and Showdown) do.
 */
import type { Rng } from "../rng";

/** Truncate to an unsigned 32-bit integer (Showdown `trunc`). */
export const trunc = (n: number, bits = 0) => (bits ? (n >>> 0) % 2 ** bits : n >>> 0);

/** Apply a modifier in 4096ths with Pokémon rounding (round half down). Showdown `modify`. */
export function modify(value: number, num: number | [number, number], den = 1): number {
  if (Array.isArray(num)) { den = num[1]; num = num[0]; }
  const m = trunc((num * 4096) / den);
  return trunc((trunc(value * m) + 2048 - 1) / 4096);
}

/** Combine several modifiers the way Showdown's `chainModify` does, then apply once (`finalModify`). */
export function chain(mods: (number | [number, number])[]): number {
  let mod = 4096;
  for (const x of mods) {
    const next = Array.isArray(x) ? trunc((x[0] * 4096) / x[1]) : trunc(x * 4096);
    mod = (mod * next + 2048) >> 12;
  }
  return mod / 4096;
}

/** Damage roll: 85-100%, Showdown `randomizer`. */
export const randomizer = (d: number, rng: Rng, fixed?: number) =>
  trunc(trunc(d * (fixed ?? 100 - Math.floor(rng() * 16))) / 100);

/** Stat after boosts (-6..+6), Showdown `calculateStat`. */
const BOOST = [1, 1.5, 2, 2.5, 3, 3.5, 4];
export function boosted(stat: number, boost: number): number {
  const b = Math.max(-6, Math.min(6, boost));
  return b >= 0 ? Math.floor(stat * BOOST[b]) : Math.floor(stat / BOOST[-b]);
}

/** Final accuracy after accuracy/evasion boosts, Showdown `hitStepAccuracy`. */
export function boostedAccuracy(acc: number, boost: number): number {
  const b = Math.max(-6, Math.min(6, boost));
  return b > 0 ? trunc((acc * (3 + b)) / 3) : b < 0 ? trunc((acc * 3) / (3 - b)) : acc;
}

/** Gen 7+ critical hit odds by crit stage (Showdown critMult [0, 24, 8, 2, 1] with ratio starting at 1). */
export const CRIT_ODDS = [24, 8, 2, 1];

/** Multi-hit 2-5 distribution (Gen 5+): 35% / 35% / 15% / 15%. */
export const MULTIHIT = [2, 2, 2, 2, 2, 2, 2, 3, 3, 3, 3, 3, 3, 3, 4, 4, 4, 5, 5, 5];
