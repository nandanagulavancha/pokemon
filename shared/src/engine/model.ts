import type { ItemId, Move, StatKey, Status, Weather } from "../types";

/** Battle conventions (documented in ENGINE.md): Gen 9 rules, level 50, IV 31, 84 EVs in every stat, neutral nature. */
export const LEVEL = 50;
export const IV = 31;
export const EV = 84;
export const TURN_CAP = 50;

export const STRUGGLE: Move = { id: "struggle", name: "Struggle", type: "???", category: "physical", power: 50, accuracy: null, pp: 1, priority: 0 };

export type Stats = { hp: number; atk: number; def: number; spa: number; spd: number; spe: number };
export type Stages = Record<StatKey, number>;
export const ZERO_STAGES = (): Stages => ({ atk: 0, def: 0, spa: 0, spd: 0, spe: 0, acc: 0, eva: 0 });

export interface BCard {
  uid: string;
  defId: number;
  name: string;
  types: string[];
  level: number;
  nature: string;
  ability: string;
  heldItem: string | null; // "attack_charm" (x1.1 damage) or null
  stats: Stats; // calculated battle stats (stats.hp = max HP)
  maxHp: number;
  hp: number;
  moves: Move[];
  pp: Record<string, number>;
  status: Status | null;
  sleepTurns: number;
  toxicCount: number;
  confusion: number; // turns left
  stages: Stages;
  revealed: string[]; // move ids the opponent has seen
  dealt: number;
  // legacy field names used by the UI
  attack: number;
  defense: number;
  speed: number;
}

export interface BSide {
  id: string;
  cards: BCard[];
  active: number;
  items: Partial<Record<ItemId, number>>;
  mustPick: boolean;
  hazards: { stealthRock: boolean };
  protectCount: number; // consecutive successful protects
  protecting: boolean;
  flinched: boolean;
}

export interface BattleState {
  sides: BSide[];
  turn: number;
  winner: string | null;
  arena: string;
  weather: Weather | null;
  weatherTurns: number; // 0 = permanent (arena weather)
  arenaWeather: Weather | null;
}

export type BEvent =
  | { t: "move"; side: string; card: string; move: string; moveType: string }
  | { t: "miss"; side: string; card: string }
  | { t: "hit"; side: string; target: string; dmg: number; mult: number; hp: number; crit?: boolean; hits?: number; notes?: string[] }
  | { t: "immune"; side: string; card: string }
  | { t: "status"; side: string; card: string; status: Status | "confusion" | "cleansed" }
  | { t: "cant"; side: string; card: string; reason: string }
  | { t: "residual"; side: string; card: string; dmg: number; hp: number; source: string }
  | { t: "heal"; side: string; card: string; amount: number; hp: number; source: string }
  | { t: "stat"; side: string; card: string; stat: StatKey; change: number }
  | { t: "weather"; weather: Weather | null }
  | { t: "protect"; side: string; card: string }
  | { t: "fail"; side: string; card: string; text: string }
  | { t: "ko"; side: string; card: string }
  | { t: "switch"; side: string; card: string }
  | { t: "item"; side: string; item: ItemId; card: string; hp: number }
  | { t: "ai"; side: string; text: string }
  | { t: "info"; text: string }
  | { t: "end"; winner: string };

export const active = (s: BSide) => s.cards[s.active];
export const foeOf = (st: BattleState, s: BSide) => st.sides.find((x) => x !== s)!;
