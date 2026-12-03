import type { Status, TypeChart } from "../types";
import type { Rng } from "../rng";
import { type BattleState, type BCard, type BEvent, type BSide, active } from "./model";
import { abilityBlocksStatus } from "./abilities";
import { stageMult } from "./stats";

/** Type / ability / existing-status immunities to a major status. */
export function canStatus(c: BCard, s: Status, st: Pick<BattleState, "weather">): boolean {
  if (c.hp <= 0 || c.status) return false;
  if (abilityBlocksStatus(c, s)) return false;
  if (s === "brn" && c.types.includes("fire")) return false;
  if (s === "par" && c.types.includes("electric")) return false;
  if ((s === "psn" || s === "tox") && (c.types.includes("poison") || c.types.includes("steel"))) return false;
  if (s === "frz" && (c.types.includes("ice") || st.weather === "sun")) return false;
  return true;
}

export function applyStatus(c: BCard, s: Status, side: BSide, st: Pick<BattleState, "weather">, rng: Rng, ev: BEvent[]): boolean {
  if (!canStatus(c, s, st)) return false;
  c.status = s;
  if (s === "slp") c.sleepTurns = 1 + Math.floor(rng() * 3); // 1-3 turns
  if (s === "tox") c.toxicCount = 0;
  ev.push({ t: "status", side: side.id, card: c.name, status: s });
  return true;
}

/** Checks before a Pokémon acts. Returns a reason string if it can't move. Confusion self-hit damage is handled here. */
export function beforeMove(c: BCard, side: BSide, rng: Rng, ev: BEvent[]): string | null {
  if (side.flinched) return "flinched";
  if (c.status === "slp") {
    if (--c.sleepTurns > 0) return "is fast asleep";
    c.status = null; ev.push({ t: "status", side: side.id, card: c.name, status: "cleansed" });
  }
  if (c.status === "frz") {
    if (rng() < 0.2) { c.status = null; ev.push({ t: "status", side: side.id, card: c.name, status: "cleansed" }); }
    else return "is frozen solid";
  }
  if (c.status === "par" && rng() < 0.25) return "is fully paralyzed";
  if (c.confusion > 0) {
    c.confusion--;
    if (c.confusion === 0) ev.push({ t: "fail", side: side.id, card: c.name, text: `${c.name} snapped out of confusion` });
    else if (rng() < 1 / 3) {
      // 40-power typeless physical hit on itself
      const A = c.stats.atk * stageMult(c.stages.atk), D = c.stats.def * stageMult(c.stages.def);
      const dmg = Math.max(1, Math.floor((Math.floor(Math.floor((Math.floor((2 * c.level) / 5 + 2) * 40 * A) / D) / 50) + 2) * (85 + Math.floor(rng() * 16)) / 100));
      c.hp = Math.max(0, c.hp - dmg);
      ev.push({ t: "residual", side: side.id, card: c.name, dmg, hp: c.hp, source: "confusion" });
      if (c.hp <= 0) ev.push({ t: "ko", side: side.id, card: c.name });
      return "hurt itself in confusion";
    }
  }
  return null;
}

/** End-of-turn residuals: weather chip, burn 1/16, poison 1/8, toxic n/16. */
export function endOfTurn(st: BattleState, chart: TypeChart, ev: BEvent[]) {
  for (const s of st.sides) {
    const c = active(s);
    if (!c || c.hp <= 0) continue;
    const hurt = (dmg: number, source: string) => {
      dmg = Math.max(1, dmg);
      c.hp = Math.max(0, c.hp - dmg);
      ev.push({ t: "residual", side: s.id, card: c.name, dmg, hp: c.hp, source });
      if (c.hp <= 0) ev.push({ t: "ko", side: s.id, card: c.name });
    };
    if (st.weather === "sand" && !c.types.some((t) => ["rock", "ground", "steel"].includes(t)) && c.ability !== "sand-veil") hurt(Math.floor(c.maxHp / 16), "sandstorm");
    if (c.hp <= 0) continue;
    if (c.status === "brn") hurt(Math.floor(c.maxHp / 16), "burn");
    else if (c.status === "psn") hurt(Math.floor(c.maxHp / 8), "poison");
    else if (c.status === "tox") hurt(Math.floor((c.maxHp * ++c.toxicCount) / 16), "toxic");
  }
  if (st.weather && st.weatherTurns > 0 && --st.weatherTurns === 0) {
    st.weather = st.arenaWeather;
    ev.push({ t: "weather", weather: st.weather });
  }
  void chart;
}
