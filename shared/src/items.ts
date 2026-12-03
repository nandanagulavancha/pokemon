import { ECONOMY } from "./economy";
import type { ItemId } from "./types";

export interface ItemDef { id: ItemId; name: string; price: number; limit: number; desc: string }

export const ITEMS: Record<ItemId, ItemDef> = {
  small_potion: { id: "small_potion", name: "Small Potion", price: ECONOMY.itemPrices.small_potion, limit: 5, desc: "Heal active card 30 HP" },
  big_potion: { id: "big_potion", name: "Big Potion", price: ECONOMY.itemPrices.big_potion, limit: 2, desc: "Heal active card 70 HP" },
  revive: { id: "revive", name: "Revive Charm", price: ECONOMY.itemPrices.revive, limit: 1, desc: "Revive your first fainted Pokémon at 50% HP" },
  energy: { id: "energy", name: "Ether", price: ECONOMY.itemPrices.energy, limit: 3, desc: "Restore 10 PP to every move of the active Pokémon" },
  cleanse: { id: "cleanse", name: "Cleanse Scroll", price: ECONOMY.itemPrices.cleanse, limit: 3, desc: "Remove status from active card" },
  attack_charm: { id: "attack_charm", name: "Attack Charm", price: ECONOMY.itemPrices.attack_charm, limit: 10, desc: "One card +10% attack (1 per card)" },
  evo_stone: { id: "evo_stone", name: "Evolution Stone", price: ECONOMY.itemPrices.evo_stone, limit: 10, desc: "Evolve one of your Pokémon right now" },
};

/** Validate a shop purchase. Returns an error string or null. */
export function canBuy(itemId: string, purse: number, inventory: Record<string, number>, bought: Record<string, number>, squadSize: number): string | null {
  const item = ITEMS[itemId as ItemId];
  if (!item) return "Unknown item";
  if (purse < item.price) return "Not enough Berries";
  const limit = itemId === "attack_charm" || itemId === "evo_stone" ? squadSize : item.limit;
  if ((bought[itemId] ?? 0) >= limit) return "Item limit reached";
  return null;
}
