import { describe, expect, it } from "vitest";
import { champion, leaguePairs, nextPair, standings, totalMatches, type MatchRecord } from "../src";

const rec = (a: string, b: string, winner: string): MatchRecord => ({ a, b, winner, dmg: { [a]: 10, [b]: 5 } });

describe("tournament formats", () => {
  it("league pairs everyone exactly once", () => {
    const p = leaguePairs(["A", "B", "C", "D"]);
    expect(p.length).toBe(totalMatches("league", 4));
    expect(new Set(p.map((x) => [...x].sort().join())).size).toBe(6);
    expect(leaguePairs(["A", "B", "C"]).length).toBe(3);
  });
  it("winner stays on: 1 vs 2, winner vs 3", () => {
    const order = ["A", "B", "C"], r: MatchRecord[] = [];
    expect(nextPair("tournament", order, r)).toEqual(["A", "B"]);
    r.push(rec("A", "B", "B"));
    expect(nextPair("tournament", order, r)).toEqual(["B", "C"]);
    r.push(rec("B", "C", "C"));
    expect(nextPair("tournament", order, r)).toBeNull();
    expect(champion("tournament", order, r)).toBe("C");
  });
  it("league standings: 3 for a win, 1 for a draw, damage breaks ties", () => {
    const r = [rec("A", "B", "A"), rec("B", "C", "draw"), rec("A", "C", "C")];
    const s = standings(["A", "B", "C"], r);
    expect(s.map((x) => [x.id, x.pts])).toEqual([["A", 3], ["C", 4], ["B", 1]].sort((x, y) => (y[1] as number) - (x[1] as number)));
    expect(champion("league", ["A", "B", "C"], r)).toBe("C");
  });
});
