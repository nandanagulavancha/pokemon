import { describe, expect, it } from "vitest";
import { buildPool, increment, minBid, validateBid, unsoldPrice, DEFAULT_SETTINGS as S, makeRng } from "../src";
import { CARDS } from "../src/data";

describe("auction rules", () => {
  it("uses IPL-style increments", () => {
    expect([increment(5), increment(19), increment(20), increment(50), increment(51)]).toEqual([1, 1, 2, 2, 5]);
    expect(minBid(8, null)).toBe(8);
    expect(minBid(8, 25)).toBe(27);
  });
  const p = { id: "a", purse: 100, squadSize: 0 };
  it("accepts a valid first bid and rejects low, over-purse, or self-raise bids", () => {
    expect(validateBid(p, 8, 8, null, null, S, 2)).toBeNull();
    expect(validateBid(p, 7, 8, null, null, S, 2)).toMatch(/at least 8/);
    expect(validateBid(p, 20, 8, 19, "b", S, 2)).toBeNull();
    expect(validateBid(p, 101, 8, null, null, S, 2)).toMatch(/Not enough/);
    expect(validateBid(p, 30, 8, 20, "a", S, 2)).toMatch(/already lead/);
  });
  it("enforces the reserve rule and squad cap", () => {
    // 0 cards: after winning still needs 2 more at 5 Cr each -> must keep 10
    expect(validateBid(p, 91, 8, null, null, S, 5)).toMatch(/Keep 10/);
    expect(validateBid(p, 90, 8, null, null, S, 5)).toBeNull();
    expect(validateBid({ ...p, squadSize: 10 }, 8, 8, null, null, S, 2)).toMatch(/full/);
  });
  it("halves unsold prices and builds a varied, seeded pool", () => {
    expect(unsoldPrice(7)).toBe(4);
    const a = buildPool(CARDS, 24, makeRng(1)), b = buildPool(CARDS, 24, makeRng(1));
    expect(a.map((c) => c.id)).toEqual(b.map((c) => c.id));
    expect(new Set(a.map((c) => c.id)).size).toBe(24);
    expect(a.some((c) => c.rarity === "legendary")).toBe(true);
  });
});
