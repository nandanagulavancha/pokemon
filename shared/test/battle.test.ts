import { describe, expect, it } from "vitest";
import {
  autoPick, calcDamage, calcStats, chooseAction, createBattle, effectiveSpeed, makeRng, needsPick, pickActive, resolveTurn, startTurn,
  toBattleCard, typeEffectiveness, validateAction, TURN_CAP, type BCard, type CardDef, type Move,
} from "../src";
import { CARDS, TYPE_CHART } from "../src/data";

const mv = (o: Partial<Move>): Move => ({ id: "tackle", name: "Tackle", type: "normal", category: "physical", power: 40, accuracy: 100, pp: 35, priority: 0, ...o });
const def = (o: Partial<CardDef>): CardDef => ({ id: 1, name: "X", types: ["normal"], rarity: "common", basePrice: 2, hp: 80, attack: 80, defense: 80, spAttack: 80, spDefense: 80, speed: 80, ability: "", abilities: [], moves: [mv({})], ...o });
const fixed = (v: number) => () => v;
const field = { weather: null, arena: "basic" } as const;

function duel(a: CardDef[], b: CardDef[], arena = "basic") {
  const st = createBattle([
    { id: "A", cards: a.map((d, i) => toBattleCard(d, `A${i}`)), items: { small_potion: 1 } },
    { id: "B", cards: b.map((d, i) => toBattleCard(d, `B${i}`)), items: {} },
  ], arena);
  pickActive(st, "A", 0, TYPE_CHART); pickActive(st, "B", 0, TYPE_CHART);
  return st;
}

describe("type effectiveness (official chart)", () => {
  it("handles super/not-very effective, immunities and dual types", () => {
    expect(typeEffectiveness(TYPE_CHART, "fire", ["grass"])).toBe(2);
    expect(typeEffectiveness(TYPE_CHART, "fire", ["water"])).toBe(0.5);
    expect(typeEffectiveness(TYPE_CHART, "ground", ["flying"])).toBe(0);
    expect(typeEffectiveness(TYPE_CHART, "fire", ["grass", "bug"])).toBe(4);
    expect(typeEffectiveness(TYPE_CHART, "ice", ["dragon", "ground"])).toBe(4);
  });
});

describe("stats", () => {
  it("uses the official formula (Garchomp, L50, IV31, 84 EVs, neutral)", () => {
    const s = calcStats({ hp: 108, attack: 130, defense: 95, spAttack: 80, spDefense: 85, speed: 102 });
    expect(s.hp).toBe(194);
    expect(s.atk).toBe(161);
    expect(calcStats({ hp: 108, attack: 130, defense: 95, spAttack: 80, spDefense: 85, speed: 102 }, 50, "adamant").atk).toBe(177);
  });
});

describe("damage formula", () => {
  // Known example: L75 Glaceon (123 Atk) Ice Fang vs Garchomp (163 Def) -> 168-196
  const glaceon = { ...toBattleCard(def({ types: ["ice"] }), "g"), level: 75 } as BCard;
  glaceon.stats = { ...glaceon.stats, atk: 123 };
  const chomp = toBattleCard(def({ types: ["dragon", "ground"] }), "c");
  chomp.stats = { ...chomp.stats, def: 163 };
  const fang = mv({ id: "ice-fang", type: "ice", power: 65 });
  it("matches the known 168-196 range", () => {
    expect(calcDamage(field, glaceon, chomp, fang, TYPE_CHART, fixed(0), { roll: 0.85, crit: false }).dmg).toBe(168);
    expect(calcDamage(field, glaceon, chomp, fang, TYPE_CHART, fixed(0), { roll: 1, crit: false }).dmg).toBe(196);
  });
  it("crit is 1.5x and ignores the defender's boosts; burn halves physical damage", () => {
    const a = toBattleCard(def({}), "a"), d = toBattleCard(def({}), "d");
    const base = calcDamage(field, a, d, mv({}), TYPE_CHART, fixed(0), { roll: 1, crit: false }).dmg;
    d.stages.def = 2;
    expect(calcDamage(field, a, d, mv({}), TYPE_CHART, fixed(0), { roll: 1, crit: true }).dmg).toBe(Math.floor(base * 1.5) || base);
    d.stages.def = 0; a.status = "brn";
    expect(calcDamage(field, a, d, mv({}), TYPE_CHART, fixed(0), { roll: 1, crit: false }).dmg).toBeLessThan(base * 0.6);
  });
  it("STAB and weather apply; immunities deal 0", () => {
    const fire = toBattleCard(def({ types: ["fire"] }), "f"), n = toBattleCard(def({}), "n");
    const ember = mv({ type: "fire", category: "special", power: 40 });
    const plain = calcDamage(field, n, n, ember, TYPE_CHART, fixed(0), { roll: 1, crit: false }).dmg;
    const stab = calcDamage(field, fire, n, ember, TYPE_CHART, fixed(0), { roll: 1, crit: false }).dmg;
    const sun = calcDamage({ weather: "sun", arena: "fire" }, fire, n, ember, TYPE_CHART, fixed(0), { roll: 1, crit: false }).dmg;
    expect(stab).toBeGreaterThan(plain); expect(sun).toBeGreaterThan(stab);
    const flyer = toBattleCard(def({ types: ["flying"] }), "x");
    expect(calcDamage(field, n, flyer, mv({ type: "ground" }), TYPE_CHART, fixed(0)).dmg).toBe(0);
  });
});

describe("turn order and mechanics", () => {
  it("priority beats speed; paralysis halves speed", () => {
    const st = duel([def({ speed: 10, moves: [mv({ id: "quick-attack", name: "Quick Attack", priority: 1 })] })], [def({ speed: 200 })]);
    startTurn(st);
    const ev = resolveTurn(st, { A: { type: "move", moveId: "quick-attack" }, B: { type: "move", moveId: "tackle" } }, TYPE_CHART, makeRng(1));
    expect(ev.find((e) => e.t === "move")).toMatchObject({ side: "A" });
    const c = st.sides[1].cards[0], s0 = effectiveSpeed(c, st); c.status = "par";
    expect(effectiveSpeed(c, st)).toBe(Math.floor(s0 / 2));
  });
  it("switching uses the turn and the new Pokémon takes the hit", () => {
    const st = duel([def({ name: "A1" }), def({ name: "A2" })], [def({ name: "B1" })]);
    startTurn(st);
    const ev = resolveTurn(st, { A: { type: "switch", to: 1 }, B: { type: "move", moveId: "tackle" } }, TYPE_CHART, makeRng(2));
    expect(ev[0]).toMatchObject({ t: "switch", card: "A2" });
    expect(ev.find((e) => e.t === "hit")).toMatchObject({ target: "A2" });
  });
  it("fire types can't be burned; burn deals 1/16 each turn", () => {
    const st = duel([def({ types: ["fire"] })], [def({})]);
    const [a, b] = st.sides.map((s) => s.cards[0]);
    const wisp = mv({ id: "will-o-wisp", category: "status", power: 0, type: "fire", ailment: "brn", ailmentChance: 100, accuracy: null });
    b.moves = [wisp]; b.pp = { "will-o-wisp": 15 }; a.moves = [wisp]; a.pp = { "will-o-wisp": 15 };
    startTurn(st);
    resolveTurn(st, { A: { type: "move", moveId: "will-o-wisp" }, B: { type: "move", moveId: "will-o-wisp" } }, TYPE_CHART, makeRng(3));
    expect(a.status).toBeNull(); expect(b.status).toBe("brn");
    expect(b.hp).toBe(b.maxHp - Math.floor(b.maxHp / 16));
  });
  it("KO asks for a free replacement; Stealth Rock hits on entry", () => {
    const st = duel([def({ name: "A1", hp: 1, defense: 5 }), def({ name: "A2", types: ["fire", "flying"] })], [def({ attack: 250, speed: 200 })]);
    st.sides[0].hazards.stealthRock = true;
    startTurn(st);
    resolveTurn(st, {}, TYPE_CHART, makeRng(4));
    expect(needsPick(st)).toBe(true);
    expect(validateAction(st, "B", { type: "move", moveId: "tackle" })).toBeTruthy();
    const ev = pickActive(st, "A", 1, TYPE_CHART) as { t: string; dmg?: number }[];
    const a2 = st.sides[0].cards[1];
    expect(ev.find((e) => e.t === "residual")?.dmg).toBe(Math.floor((a2.maxHp * 4) / 8)); // 4x weak to Rock
  });
  it("fire arena sets permanent sun", () => {
    expect(duel([def({})], [def({})], "fire").weather).toBe("sun");
  });
});

describe("AI", () => {
  it("picks the super-effective knockout and explains it", () => {
    const st = duel([def({ types: ["electric"], spAttack: 150, moves: [mv({}), mv({ id: "thunderbolt", name: "Thunderbolt", type: "electric", category: "special", power: 90 })] })],
      [def({ types: ["water"], hp: 40 })]);
    startTurn(st);
    const d = chooseAction(st, "A", TYPE_CHART, "normal");
    expect(d.action).toEqual({ type: "move", moveId: "thunderbolt" });
    expect(d.reason).toMatch(/Thunderbolt/);
  });
  it("never uses a move the target is immune to", () => {
    const st = duel([def({ moves: [mv({ id: "earthquake", name: "Earthquake", type: "ground", power: 100 }), mv({})] })], [def({ types: ["flying"] })]);
    startTurn(st);
    expect(chooseAction(st, "A", TYPE_CHART, "hard").action).toEqual({ type: "move", moveId: "tackle" });
  });
  it("hard AI switches out of a losing matchup into a resistant teammate", () => {
    const st = duel([def({ name: "Weak", types: ["grass"], hp: 40, speed: 10 }), def({ name: "Wall", types: ["fire"], defense: 150, spDefense: 150 })],
      [def({ types: ["fire"], spAttack: 160, speed: 150, moves: [mv({ id: "flamethrower", name: "Flamethrower", type: "fire", category: "special", power: 90 })] })]);
    st.sides[1].cards[0].revealed.push("flamethrower");
    startTurn(st);
    const d = chooseAction(st, "A", TYPE_CHART, "hard");
    expect(d.action).toEqual({ type: "switch", to: 1 });
    expect(d.reason).toMatch(/Switched to Wall/);
  });
  it("AI vs AI battles with real cards always finish", () => {
    const rng = makeRng(42);
    for (let g = 0; g < 40; g++) {
      const pick = () => Array.from({ length: 3 }, () => CARDS[Math.floor(rng() * CARDS.length)]);
      const st = duel(pick(), pick(), ["basic", "fire", "water", "electric"][g % 4]);
      while (!st.winner) {
        for (const s of st.sides) if (s.mustPick) autoPick(st, s.id, TYPE_CHART);
        startTurn(st);
        resolveTurn(st, { A: chooseAction(st, "A", TYPE_CHART, "hard").action, B: chooseAction(st, "B", TYPE_CHART, "normal").action }, TYPE_CHART, rng);
      }
      expect(st.turn).toBeLessThanOrEqual(TURN_CAP);
    }
  });
});

import { modify, chain, boosted, boostedAccuracy, randomizer } from "../src/engine/showdown";
describe("Showdown arithmetic", () => {
  it("rounds modifiers half down in 4096ths", () => {
    expect(modify(100, 1.5)).toBe(150);
    expect(modify(5, 0.5)).toBe(2); // 2.5 rounds down
    expect(modify(7, 1.5)).toBe(10); // 10.5 rounds down
    expect(modify(100, [5325, 4096])).toBe(130); // terrain 1.3x
    expect(chain([1.5, 1.5])).toBe(2.25);
  });
  it("applies stat boosts, accuracy and the damage roll like the games", () => {
    expect(boosted(100, 1)).toBe(150); expect(boosted(100, -1)).toBe(66); expect(boosted(100, 6)).toBe(400);
    expect(boostedAccuracy(100, -1)).toBe(75); expect(boostedAccuracy(90, 1)).toBe(120);
    expect(randomizer(100, () => 0, 85)).toBe(85); expect(randomizer(37, () => 0.999)).toBe(31);
  });
});
