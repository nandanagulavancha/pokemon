import type { Move, StatKey, Status, TypeChart } from "../types";
import type { Rng } from "../rng";
import { type BattleState, type BCard, type BEvent, type BSide, STRUGGLE, active, foeOf } from "./model";
import { STAT_NAMES } from "./stats";
import { MULTIHIT, boostedAccuracy } from "./showdown";
import { typeEffectiveness } from "./typechart";
import { calcDamage } from "./damage";
import { applyStatus } from "./status";
import { abilityImmunity, contactStatus, preventsFlinch, preventsStatDrop } from "./abilities";

export function changeStat(c: BCard, side: BSide, stat: StatKey, change: number, ev: BEvent[], byFoe: boolean) {
  if (byFoe && change < 0 && preventsStatDrop(c)) return;
  if (byFoe && change < 0 && stat === "acc" && c.ability === "keen-eye") return;
  const before = c.stages[stat];
  c.stages[stat] = Math.max(-6, Math.min(6, before + change));
  const d = c.stages[stat] - before;
  ev.push(d ? { t: "stat", side: side.id, card: c.name, stat, change: d } : { t: "fail", side: side.id, card: c.name, text: `${c.name}'s ${STAT_NAMES[stat]} won't go any ${change > 0 ? "higher" : "lower"}` });
}

const heal = (c: BCard, side: BSide, amount: number, source: string, ev: BEvent[]) => {
  const before = c.hp;
  c.hp = Math.min(c.maxHp, c.hp + Math.max(1, Math.round(amount))); // Gen 5+ heals and drains round (Showdown)
  if (c.hp > before) ev.push({ t: "heal", side: side.id, card: c.name, amount: c.hp - before, hp: c.hp, source });
};

function hitCount(m: Move, rng: Rng) {
  if (!m.minHits) return 1;
  if (m.minHits === m.maxHits) return m.minHits;
  if (m.minHits === 2 && m.maxHits === 5) return MULTIHIT[Math.floor(rng() * MULTIHIT.length)]; // Gen 5+ distribution (Showdown)
  return m.minHits + Math.floor(rng() * (m.maxHits! - m.minHits + 1));
}

/**
 * Unified move execution: PP -> protect -> accuracy -> immunity -> damage (multi-hit) -> drain/recoil
 * -> secondary effects (status, flinch, stats) -> status-move effects (status, stats, heal, weather, hazards).
 */
export function executeMove(st: BattleState, side: BSide, moveId: string, movedFirst: boolean, chart: TypeChart, rng: Rng, ev: BEvent[]) {
  const user = active(side), foeSide = foeOf(st, side), target = active(foeSide);
  let move = user.moves.find((m) => m.id === moveId) ?? STRUGGLE;
  if (move !== STRUGGLE) {
    if ((user.pp[move.id] ?? 0) <= 0) move = STRUGGLE;
    else user.pp[move.id]--;
  }
  if (!user.revealed.includes(move.id)) user.revealed.push(move.id);
  ev.push({ t: "move", side: side.id, card: user.name, move: move.name, moveType: move.type });

  if (move.protect) {
    const ok = rng() < 1 / 3 ** side.protectCount;
    if (ok) { side.protecting = true; side.protectCount++; ev.push({ t: "protect", side: side.id, card: user.name }); }
    else { side.protectCount = 0; ev.push({ t: "fail", side: side.id, card: user.name, text: "But it failed!" }); }
    return;
  }
  side.protectCount = 0;

  const targetsFoe = move.category !== "status" || move.ailment || (move.stats && move.statTarget === "foe");
  if (targetsFoe && foeSide.protecting) { ev.push({ t: "fail", side: side.id, card: user.name, text: `${target.name} protected itself!` }); return; }
  if (targetsFoe && target.hp <= 0) { ev.push({ t: "fail", side: side.id, card: user.name, text: "But there was no target..." }); return; }

  if (targetsFoe && move.accuracy != null) {
    const acc = boostedAccuracy(move.accuracy, user.stages.acc - target.stages.eva);
    if (Math.floor(rng() * 100) >= acc) { ev.push({ t: "miss", side: side.id, card: user.name }); return; }
  }

  if (move.category !== "status") {
    const imm = abilityImmunity(target, move);
    if (imm.immune || typeEffectiveness(chart, move.type, target.types) === 0) {
      ev.push({ t: "immune", side: foeSide.id, card: target.name });
      if (imm.heal) heal(target, foeSide, target.maxHp / 4, target.ability, ev);
      return;
    }
    const hits = hitCount(move, rng);
    let total = 0, crit = false, mult = 1, notes: string[] = [];
    for (let i = 0; i < hits && target.hp > 0; i++) {
      const r = calcDamage(st, user, target, move, chart, rng);
      let dmg = r.dmg;
      if (target.ability === "sturdy" && target.hp === target.maxHp && dmg >= target.hp) { dmg = target.hp - 1; notes.push("Sturdy"); }
      target.hp = Math.max(0, target.hp - dmg);
      total += dmg; crit ||= r.crit; mult = r.mult; notes = [...new Set([...notes, ...r.notes])];
    }
    user.dealt += total;
    ev.push({ t: "hit", side: foeSide.id, target: target.name, dmg: total, mult, hp: target.hp, crit, hits: hits > 1 ? hits : undefined, notes });
    if (move.drain) heal(user, side, (total * move.drain) / 100, "drain", ev);
    const recoil = move === STRUGGLE ? user.maxHp / 4 : move.recoil ? (total * move.recoil) / 100 : 0;
    if (recoil) {
      const r = Math.max(1, Math.round(recoil)); // Showdown: round, at least 1
      user.hp = Math.max(0, user.hp - r);
      ev.push({ t: "residual", side: side.id, card: user.name, dmg: r, hp: user.hp, source: "recoil" });
    }
    // contact abilities (physical moves are treated as contact: documented simplification)
    const cs = contactStatus(target);
    if (cs && move.category === "physical" && user.hp > 0 && rng() < 0.3) applyStatus(user, cs, side, st, rng, ev);
    if (target.hp <= 0) ev.push({ t: "ko", side: foeSide.id, card: target.name });
    if (user.hp <= 0) ev.push({ t: "ko", side: side.id, card: user.name });
    if (target.hp > 0) {
      if (move.ailment && rng() * 100 < (move.ailmentChance ?? 0)) secondaryStatus(target, foeSide, move.ailment, st, rng, ev);
      if (move.flinch && movedFirst && !preventsFlinch(target) && rng() * 100 < move.flinch) foeSide.flinched = true;
    }
    if (move.stats && rng() * 100 < (move.statChance ?? 100)) {
      const [c, s] = move.statTarget === "foe" ? [target, foeSide] : [user, side];
      if (c.hp > 0) for (const x of move.stats) changeStat(c, s, x.stat, x.change, ev, move.statTarget === "foe");
    }
    return;
  }

  // Status moves
  let did = false;
  if (move.ailment) {
    if (move.type === "electric" && typeEffectiveness(chart, "electric", target.types) === 0) { ev.push({ t: "immune", side: foeSide.id, card: target.name }); return; }
    did = secondaryStatus(target, foeSide, move.ailment, st, rng, ev) || did;
    if (!did) ev.push({ t: "fail", side: side.id, card: user.name, text: "But it failed!" });
  }
  if (move.stats) {
    const [c, s] = move.statTarget === "foe" ? [target, foeSide] : [user, side];
    for (const x of move.stats) changeStat(c, s, x.stat, x.change, ev, move.statTarget === "foe");
    did = true;
  }
  if (move.heal) {
    let pct = move.heal;
    if (["synthesis", "moonlight", "morning-sun"].includes(move.id)) pct = st.weather === "sun" ? 66.7 : st.weather ? 25 : 50;
    if (user.hp >= user.maxHp) ev.push({ t: "fail", side: side.id, card: user.name, text: `${user.name}'s HP is full` });
    else heal(user, side, (user.maxHp * pct) / 100, move.name, ev);
    did = true;
  }
  if (move.weather) {
    st.weather = move.weather; st.weatherTurns = 5; ev.push({ t: "weather", weather: move.weather }); did = true;
  }
  if (move.hazard) {
    if (foeSide.hazards.stealthRock) ev.push({ t: "fail", side: side.id, card: user.name, text: "But it failed!" });
    else { foeSide.hazards.stealthRock = true; ev.push({ t: "info", text: "Pointed stones float around the opposing team!" }); }
    did = true;
  }
  if (!did && !move.ailment) ev.push({ t: "fail", side: side.id, card: user.name, text: "But nothing happened" });
}

function secondaryStatus(c: BCard, side: BSide, a: Status | "confusion", st: BattleState, rng: Rng, ev: BEvent[]): boolean {
  if (a === "confusion") {
    if (c.confusion > 0) return false;
    c.confusion = 2 + Math.floor(rng() * 4); // 1-4 turns of effect
    ev.push({ t: "status", side: side.id, card: c.name, status: "confusion" });
    return true;
  }
  return applyStatus(c, a, side, st, rng, ev);
}
