import type { CardDef, Rarity, Settings } from "./types";
import { MIN_SQUAD } from "./types";
import { type Rng, shuffle } from "./rng";

export function increment(current: number): number {
  if (current < 20) return 1;
  if (current <= 50) return 2;
  return 5;
}

/** Lowest valid next bid for a lot. */
export function minBid(price: number, currentBid: number | null): number {
  return currentBid == null ? price : currentBid + increment(currentBid);
}

export interface Bidder { id: string; purse: number; squadSize: number }

/**
 * Server-side bid check. `reservePerSlot` is the cheapest price a player must keep
 * for each slot still needed to reach MIN_SQUAD after winning this card.
 */
export function validateBid(
  b: Bidder, amount: number, price: number, currentBid: number | null, leaderId: string | null,
  settings: Settings, reservePerSlot: number,
): string | null {
  if (!Number.isInteger(amount) || amount <= 0) return "Invalid amount";
  if (b.squadSize >= settings.squadMax) return "Squad full";
  if (leaderId === b.id) return "You already lead";
  const min = minBid(price, currentBid);
  if (amount < min) return `Bid at least ${min}`;
  if (amount > b.purse) return "Not enough Cr";
  const stillNeeded = Math.max(0, MIN_SQUAD - (b.squadSize + 1));
  if (b.purse - amount < stillNeeded * reservePerSlot) return `Keep ${stillNeeded * reservePerSlot} Cr to fill your squad`;
  return null;
}

/** Can this player place any bid at all on a lot? */
export function canStillBid(b: Bidder, price: number, settings: Settings, reservePerSlot: number): boolean {
  return validateBid(b, price, price, null, null, settings, reservePerSlot) === null;
}

export const unsoldPrice = (basePrice: number) => Math.max(1, Math.ceil(basePrice / 2));

const MIX: [Rarity, number][] = [["legendary", 0.1], ["epic", 0.3], ["rare", 0.3], ["common", 0.3]];

/** Pool sampled across rarity tiers so every match has variety. */
export function buildPool(library: CardDef[], size: number, rng: Rng): CardDef[] {
  size = Math.min(size, library.length);
  const picked: CardDef[] = [];
  const used = new Set<number>();
  for (const [rarity, share] of MIX) {
    const bucket = shuffle(library.filter((c) => c.rarity === rarity), rng);
    for (const c of bucket.slice(0, Math.round(size * share))) { picked.push(c); used.add(c.id); }
  }
  for (const c of shuffle(library, rng)) {
    if (picked.length >= size) break;
    if (!used.has(c.id)) { picked.push(c); used.add(c.id); }
  }
  return shuffle(picked.slice(0, size), rng);
}
