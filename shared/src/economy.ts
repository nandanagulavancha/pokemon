import type { CardDef, Rarity } from "./types";

/**
 * All money rules in one place (data-driven, like the item/price tables in the main-series games).
 * Unit: 1 = 1 lakh Berries (100 = 1 crore).
 */
export const ECONOMY = {
  /** Card price = floor(rarity base x (BST / 400)), rounded to 5 L, never below the floor. */
  rarityBase: { common: 20, rare: 35, epic: 60, legendary: 120 } as Record<Rarity, number>,
  bstRef: 400,
  minCardPrice: 10,
  roundTo: 5,
  /** Unsold cards come back at this share of their price. */
  unsoldRate: 0.5,
  /** Shop: buy prices (in lakhs) and the share refunded when you sell an unused item back. */
  itemPrices: { small_potion: 30, big_potion: 70, revive: 120, energy: 40, cleanse: 40, attack_charm: 80, evo_stone: 100 } as Record<string, number>,
  sellRate: 0.5,
  /** Battle payout = trainer base x opponent's highest level + bonus per knockout. */
  prizeBase: 2,
  prizePerKo: 10,
  drawShare: 0.5,
};

const roundTo = (n: number, step = ECONOMY.roundTo) => Math.max(step, Math.round(n / step) * step);
export const bst = (c: Pick<CardDef, "hp" | "attack" | "defense" | "spAttack" | "spDefense" | "speed">) =>
  c.hp + c.attack + c.defense + c.spAttack + c.spDefense + c.speed;

export function cardPrice(c: CardDef): number {
  return Math.max(ECONOMY.minCardPrice, roundTo(Math.floor(ECONOMY.rarityBase[c.rarity] * (bst(c) / ECONOMY.bstRef))));
}
export const unsoldPrice = (price: number) => roundTo(price * ECONOMY.unsoldRate);
export const sellPrice = (buyPrice: number) => Math.floor((buyPrice * ECONOMY.sellRate) / ECONOMY.roundTo) * ECONOMY.roundTo;

/** Prize money for one battle. */
export function battlePrize(result: "win" | "draw" | "loss", oppMaxLevel: number, kos: number): number {
  const base = ECONOMY.prizeBase * oppMaxLevel;
  return (result === "win" ? base : result === "draw" ? base * ECONOMY.drawShare : 0) + kos * ECONOMY.prizePerKo;
}
