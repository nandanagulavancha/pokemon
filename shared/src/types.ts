export type Rarity = "common" | "rare" | "epic" | "legendary";
export type Category = "physical" | "special" | "status";
export type StatKey = "atk" | "def" | "spa" | "spd" | "spe" | "acc" | "eva";
export type Status = "brn" | "par" | "slp" | "frz" | "psn" | "tox";
export type Weather = "rain" | "sun" | "sand" | "snow";

export interface Move {
  id: string;
  name: string;
  type: string;
  category: Category;
  power: number;
  accuracy: number | null; // null = never misses
  pp: number;
  priority: number;
  crit?: number; // extra crit stages
  ailment?: Status | "confusion";
  ailmentChance?: number; // % (100 for status moves)
  drain?: number; // % of damage healed
  recoil?: number; // % of damage taken back
  heal?: number; // % of max HP healed
  flinch?: number; // %
  stats?: { stat: StatKey; change: number }[];
  statChance?: number;
  statTarget?: "self" | "foe";
  minHits?: number;
  maxHits?: number;
  weather?: Weather;
  protect?: boolean;
  hazard?: "stealth-rock";
}

export interface CardDef {
  id: number;
  name: string;
  types: string[];
  rarity: Rarity;
  basePrice: number;
  /** Base stats */
  hp: number;
  attack: number;
  defense: number;
  spAttack: number;
  spDefense: number;
  speed: number;
  ability: string;
  abilities: string[];
  moves: Move[];
}

/** attacker type -> defender type -> multiplier (missing = 1) */
export type TypeChart = Record<string, Record<string, number>>;

export interface Settings {
  purse: number; // lakh Berries, 500-2000 (5 Cr - 20 Cr)
  squadMax: number; // 3-10
  bidSeconds: number;
  poolSize: number;
  maxPlayers: number; // 2-8
  mode: Mode;
  arena: string; // "basic" or a type name; that type's moves hit harder
  types: string[]; // Pokémon types allowed in the auction; empty = all
  tiers: Rarity[]; // rarity tiers allowed in the auction
  aiLevel: "easy" | "normal" | "hard"; // computer player difficulty
}

export type Mode = "tournament" | "league";
export const ARENAS = ["basic", "fire", "water", "grass", "electric", "ice", "psychic", "dragon", "dark", "fairy"] as const;
export const ARENA_BOOST = 1.3;
export const DEFAULT_SETTINGS: Settings = { purse: 1000, squadMax: 10, bidSeconds: 10, poolSize: 24, maxPlayers: 4, mode: "tournament", arena: "basic", types: [], tiers: ["legendary", "epic", "rare", "common"], aiLevel: "normal" };
export const ALL_TYPES = ["normal", "fire", "water", "grass", "electric", "ice", "fighting", "poison", "ground", "flying", "psychic", "bug", "rock", "ghost", "dragon", "dark", "steel", "fairy"];
export const TIERS: Rarity[] = ["legendary", "epic", "rare", "common"];
export const MIN_SQUAD = 3;

export type ItemId = "small_potion" | "big_potion" | "revive" | "energy" | "cleanse" | "attack_charm" | "evo_stone";

export type Action =
  | { type: "move"; moveId: string }
  | { type: "switch"; to: number }
  | { type: "item"; itemId: ItemId };

export type Phase = "lobby" | "auction" | "shop" | "battle" | "results";
