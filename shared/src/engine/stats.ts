import type { CardDef, StatKey } from "../types";
import { EV, IV, LEVEL, type Stats } from "./model";

/** Natures: [boosted, lowered]. Neutral natures omitted (multiplier 1). */
export const NATURES: Record<string, [keyof Stats, keyof Stats] | null> = {
  hardy: null, adamant: ["atk", "spa"], modest: ["spa", "atk"], jolly: ["spe", "spa"], timid: ["spe", "atk"], bold: ["def", "atk"], calm: ["spd", "atk"],
};

/** Official Gen 3+ stat formulas. */
export function calcStats(c: Pick<CardDef, "hp" | "attack" | "defense" | "spAttack" | "spDefense" | "speed">, level = LEVEL, nature = "hardy", iv = IV, ev = EV): Stats {
  const base = { atk: c.attack, def: c.defense, spa: c.spAttack, spd: c.spDefense, spe: c.speed };
  const n = NATURES[nature] ?? null;
  const other = (k: keyof typeof base) => {
    const raw = Math.floor(((2 * base[k] + iv + Math.floor(ev / 4)) * level) / 100) + 5;
    const mult = n?.[0] === k ? 1.1 : n?.[1] === k ? 0.9 : 1;
    return Math.floor(raw * mult);
  };
  return {
    hp: Math.floor(((2 * c.hp + iv + Math.floor(ev / 4)) * level) / 100) + level + 10,
    atk: other("atk"), def: other("def"), spa: other("spa"), spd: other("spd"), spe: other("spe"),
  };
}

/** Stat stage multiplier (-6..+6). Accuracy/evasion use the 3-based table. */
export function stageMult(stage: number, accuracy = false): number {
  const b = accuracy ? 3 : 2, s = Math.max(-6, Math.min(6, stage));
  return s >= 0 ? (b + s) / b : b / (b - s);
}

export const STAT_NAMES: Record<StatKey, string> = { atk: "Attack", def: "Defense", spa: "Sp. Atk", spd: "Sp. Def", spe: "Speed", acc: "accuracy", eva: "evasiveness" };
