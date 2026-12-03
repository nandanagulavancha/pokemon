import type { Action, Move, TypeChart } from "../types";
import { type BattleState, type BCard, type BSide, active, foeOf } from "./model";
import { expectedDamage } from "./damage";
import { typeEffectiveness } from "./typechart";
import { canStatus } from "./status";
import { abilityImmunity } from "./abilities";
import { effectiveSpeed, validateAction, defaultAction } from "./turn";

export type AiLevel = "easy" | "normal" | "hard";
export interface Decision { action: Action; reason: string; score: number }

/**
 * Score-based battle AI. Every legal action gets a score from transparent heuristics; the best one wins.
 * Hidden information is respected: for the opponent it only uses species, types, visible stats/HP/status and
 * moves it has already revealed. Unrevealed moves are assumed to be an 80-power STAB attack in the
 * foe's stronger attacking category (documented assumption). The scorer is a pure function of the
 * state, so it can later be swapped for minimax / MCTS / RL behind the same interface.
 */
function threatMoves(foe: BCard): Move[] {
  const seen = foe.moves.filter((m) => foe.revealed.includes(m.id) && m.category !== "status");
  const cat = foe.stats.atk >= foe.stats.spa ? "physical" : "special";
  const guess = foe.types.map((t): Move => ({ id: `guess-${t}`, name: `${t} attack`, type: t, category: cat, power: 80, accuracy: 100, pp: 1, priority: 0 }));
  return [...seen, ...guess];
}

/** Expected fraction of `def`'s current HP that `atk`'s best (known) move removes. */
function bestHit(st: BattleState, atk: BCard, def: BCard, moves: Move[], chart: TypeChart) {
  let best = { frac: 0, move: null as Move | null, mult: 1 };
  for (const m of moves) {
    const e = expectedDamage(st, atk, def, m, chart);
    const frac = (e.avg * ((m.accuracy ?? 100) / 100)) / Math.max(1, def.hp);
    if (frac > best.frac) best = { frac, move: m, mult: e.mult };
  }
  return best;
}

const pct = (x: number) => `${Math.round(Math.min(1, x) * 100)}%`;

export function chooseAction(st: BattleState, sideId: string, chart: TypeChart, level: AiLevel = "normal"): Decision {
  const side = st.sides.find((s) => s.id === sideId)!, foeSide = foeOf(st, side);
  const me = active(side), foe = active(foeSide);
  const usable = me.moves.filter((m) => me.pp[m.id] > 0);
  if (!usable.length) return { action: { type: "move", moveId: "struggle" }, reason: `${me.name} has no PP left, so it must Struggle.`, score: 0 };

  const threat = bestHit(st, foe, me, threatMoves(foe), chart); // how hard the foe can hit us
  const meFaster = effectiveSpeed(me, st) > effectiveSpeed(foe, st);
  const hpFrac = me.hp / me.maxHp, foeFrac = foe.hp / foe.maxHp;
  const willDie = threat.frac >= 1;
  const opts: Decision[] = [];

  for (const m of usable) {
    let score = 0, reason = "";
    if (m.category !== "status") {
      const e = expectedDamage(st, me, foe, m, chart);
      if (e.mult === 0 || abilityImmunity(foe, m).immune) { opts.push({ action: { type: "move", moveId: m.id }, score: -100, reason: `${m.name} would have no effect.` }); continue; }
      const acc = (m.accuracy ?? 100) / 100;
      const frac = Math.min(1, e.avg / Math.max(1, foe.hp));
      score = frac * 100 * acc;
      const effTxt = e.mult > 1 ? `${foe.name} is weak to ${m.type}` : e.mult < 1 ? `it's resisted but still the best option` : `it's the strongest hit available`;
      reason = `${m.name}: expected ~${pct(e.avg / foe.maxHp)} damage because ${effTxt}${me.types.includes(m.type) ? " (+STAB)" : ""}.`;
      const ko = e.min >= foe.hp;
      if (ko) {
        const first = m.priority > 0 || meFaster || !willDie;
        score += first ? 80 * acc : 20;
        reason = `${m.name} should knock out ${foe.name}${m.priority > 0 && !meFaster ? " and its priority lets it strike first" : ""}.`;
      } else if (m.priority > 0 && willDie && !meFaster) { score += 15; reason = `${m.name} gets a hit in first before ${me.name} is likely knocked out.`; }
      if (m.recoil) score -= m.recoil * 0.3;
      if (m.drain && hpFrac < 0.6) score += 10;
      if (m.ailment && m.ailment !== "confusion" && canStatus(foe, m.ailment, st)) score += (m.ailmentChance ?? 0) * 0.15;
    } else if (level !== "easy") {
      const safe = !willDie && threat.frac < 0.4;
      if (m.ailment && m.ailment !== "confusion") {
        const blocked = !canStatus(foe, m.ailment, st) || (m.type === "electric" && typeEffectiveness(chart, "electric", foe.types) === 0);
        if (blocked) score = -50;
        else {
          const v = m.ailment === "slp" ? 55 : m.ailment === "par" ? (meFaster ? 25 : 45) : m.ailment === "brn" ? (foe.stats.atk > foe.stats.spa ? 50 : 20) : m.ailment === "tox" ? 35 + 20 * foeFrac : 25;
          score = v * ((m.accuracy ?? 100) / 100) * foeFrac * (willDie ? 0.4 : 1);
          reason = `${m.name} to ${m.ailment === "par" ? "paralyze" : m.ailment === "brn" ? "burn" : m.ailment === "slp" ? "put to sleep" : "poison"} ${foe.name}: ${m.ailment === "brn" ? "it relies on physical attacks" : m.ailment === "par" ? "it's faster" : "long-term damage"} while ${me.name} is safe.`;
        }
      } else if (m.stats && m.statTarget === "self") {
        const useful = m.stats.filter((x) => (x.stat === (me.stats.atk >= me.stats.spa ? "atk" : "spa") || x.stat === "spe" && !meFaster || x.stat === "def" || x.stat === "spd") && me.stages[x.stat] < 4);
        score = safe && hpFrac > 0.55 ? useful.reduce((a, x) => a + x.change * 18, 0) - me.stages.atk * 5 - me.stages.spa * 5 : -20;
        reason = `${m.name} to set up while ${foe.name} can only do ~${pct(threat.frac)} to ${me.name}.`;
      } else if (m.heal) {
        score = hpFrac < 0.5 && threat.frac < m.heal / 100 + 0.1 ? (1 - hpFrac) * 90 : -20;
        reason = `${m.name} to recover HP: ${me.name} is at ${pct(hpFrac)} and heals more than ${foe.name} can deal.`;
      } else if (m.protect) {
        const residual = foe.status === "brn" || foe.status === "psn" || foe.status === "tox" || st.weather === "sand";
        score = side.protectCount > 0 ? -50 : residual ? 30 : willDie ? 15 : -10;
        reason = residual ? `Protect to stall while ${foe.name} takes residual damage.` : `Protect to block an attack that could knock ${me.name} out.`;
      } else if (m.weather) {
        const helps = usable.some((x) => (m.weather === "rain" && x.type === "water") || (m.weather === "sun" && x.type === "fire"));
        score = st.weather !== m.weather && helps && safe ? 30 : -30;
        reason = `${m.name} to power up ${me.name}'s ${m.weather === "rain" ? "Water" : "Fire"} attacks.`;
      } else if (m.hazard) {
        score = !foeSide.hazards.stealthRock && foeSide.cards.filter((c) => c.hp > 0).length > 2 && safe ? 28 : -30;
        reason = `Stealth Rock to chip every Pokémon ${foeSide.id === sideId ? "" : "the opponent"} switches in.`;
      } else if (m.stats && m.statTarget === "foe") {
        score = safe ? 12 : -10; reason = `${m.name} to weaken ${foe.name}.`;
      }
    } else score = -100;
    opts.push({ action: { type: "move", moveId: m.id }, score, reason });
  }

  // Switching (normal: only when doomed; hard: whenever a much better matchup exists)
  if (level !== "easy") {
    side.cards.forEach((c, i) => {
      if (i === side.active || c.hp <= 0) return;
      const incoming = bestHit(st, foe, c, threatMoves(foe), chart);
      const offense = bestHit(st, c, foe, c.moves.filter((m) => c.pp[m.id] > 0), chart);
      const gain = threat.frac - incoming.frac;
      let score = gain * 70 + Math.min(1, offense.frac) * 30 - 25; // -25: the switch costs our attack this turn
      if (level === "normal" && !willDie) score -= 40;
      if (incoming.frac >= 0.9) score -= 50;
      opts.push({ action: { type: "switch", to: i }, score,
        reason: `Switched to ${c.name}: ${me.name} would take ~${pct(threat.frac)} from ${foe.name}, ${c.name} only ~${pct(incoming.frac)}${offense.mult > 1 ? ` and it hits back super-effectively` : ""}.` });
    });
    // Bag items
    if (hpFrac < 0.35 && threat.frac < 0.8) {
      const pot = side.items.big_potion ? "big_potion" : side.items.small_potion ? "small_potion" : null;
      if (pot) opts.push({ action: { type: "item", itemId: pot }, score: 45 * (1 - hpFrac), reason: `Used a potion: ${me.name} is low (${pct(hpFrac)}) and can survive another hit.` });
    }
    if (side.items.cleanse && (me.status === "slp" || me.status === "frz" || me.status === "tox")) opts.push({ action: { type: "item", itemId: "cleanse" }, score: 35, reason: `Cleansed ${me.name}'s status.` });
    if (side.items.revive && side.cards.filter((c) => c.hp <= 0).length && !willDie && hpFrac > 0.6) opts.push({ action: { type: "item", itemId: "revive" }, score: 30, reason: "Revived a fainted teammate while it was safe to do so." });
  }

  const legal = opts.filter((o) => !validateAction(st, sideId, o.action)).sort((a, b) => b.score - a.score);
  if (!legal.length) return { action: defaultAction(side), reason: "No better option.", score: 0 };
  // Easy AI sometimes takes its second-best option (a deliberate, documented handicap, not random play)
  const pick = level === "easy" && legal[1] && legal[1].score > 0 && st.turn % 3 === 0 ? legal[1] : legal[0];
  return pick;
}

/** Lead / replacement choice: best matchup = our damage to the foe minus its expected damage to us. */
export function choosePick(st: BattleState, sideId: string, chart: TypeChart): { index: number; reason: string } {
  const side = st.sides.find((s) => s.id === sideId)!, foeSide = foeOf(st, side);
  const foe = foeSide.mustPick && foeSide.cards[foeSide.active]?.hp <= 0 ? foeSide.cards.find((c) => c.hp > 0)! : active(foeSide) ?? foeSide.cards[0];
  let best = { index: side.cards.findIndex((c) => c.hp > 0), score: -Infinity, reason: "" };
  side.cards.forEach((c, i) => {
    if (c.hp <= 0) return;
    const off = bestHit(st, c, foe, c.moves, chart), def = bestHit(st, foe, c, threatMoves(foe), chart);
    const score = Math.min(1.2, off.frac) - Math.min(1.2, def.frac) + (c.hp / c.maxHp) * 0.3;
    if (score > best.score) best = { index: i, score, reason: `Sent out ${c.name}: it deals ~${pct(off.frac)} to ${foe.name} and takes ~${pct(def.frac)}.` };
  });
  return best;
}
