import type { TypeChart } from "../types";

/** Official type effectiveness, product over the defender's types (0, 0.25, 0.5, 1, 2, 4). "???" (Struggle) is neutral. */
export function typeEffectiveness(chart: TypeChart, moveType: string, defTypes: string[]): number {
  if (moveType === "???") return 1;
  return defTypes.reduce((m, t) => m * (chart[moveType]?.[t] ?? 1), 1);
}
