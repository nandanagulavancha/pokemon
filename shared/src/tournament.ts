import type { Mode } from "./types";

export interface MatchRecord { a: string; b: string; winner: string; dmg: Record<string, number>; prize?: Record<string, number> } // winner: id or "draw"
export interface Standing { id: string; played: number; w: number; d: number; l: number; pts: number; dmg: number; prize: number }

/** League: everyone plays everyone once (circle method, so nobody plays twice in a row when avoidable). */
export function leaguePairs(ids: string[]): [string, string][] {
  const list = ids.length % 2 ? [...ids, ""] : [...ids];
  const n = list.length, out: [string, string][] = [];
  for (let r = 0; r < n - 1; r++) {
    for (let i = 0; i < n / 2; i++) {
      const a = list[i], b = list[n - 1 - i];
      if (a && b) out.push([a, b]);
    }
    list.splice(1, 0, list.pop()!);
  }
  return out;
}

/** Tournament ("winner stays on"): 1 vs 2, winner plays 3, winner plays 4... A draw keeps the current holder. */
export function nextKingMatch(order: string[], records: MatchRecord[]): [string, string] | null {
  const k = records.length;
  if (k + 1 >= order.length) return null;
  if (k === 0) return [order[0], order[1]];
  const last = records[k - 1];
  return [last.winner === "draw" ? last.a : last.winner, order[k + 1]];
}

export function totalMatches(mode: Mode, n: number) {
  return mode === "league" ? (n * (n - 1)) / 2 : n - 1;
}

export function nextPair(mode: Mode, order: string[], records: MatchRecord[]): [string, string] | null {
  return mode === "league" ? leaguePairs(order)[records.length] ?? null : nextKingMatch(order, records);
}

export function standings(ids: string[], records: MatchRecord[]): Standing[] {
  const t = new Map(ids.map((id) => [id, { id, played: 0, w: 0, d: 0, l: 0, pts: 0, dmg: 0, prize: 0 }]));
  for (const r of records) {
    for (const id of [r.a, r.b]) {
      const s = t.get(id)!;
      s.played++; s.dmg += r.dmg[id] ?? 0; s.prize += r.prize?.[id] ?? 0;
      if (r.winner === "draw") { s.d++; s.pts += 1; } else if (r.winner === id) { s.w++; s.pts += 3; } else s.l++;
    }
  }
  return [...t.values()].sort((x, y) => y.pts - x.pts || y.dmg - x.dmg);
}

/** Champion: tournament = last winner standing; league = top of the table. */
export function champion(mode: Mode, ids: string[], records: MatchRecord[]): string | null {
  if (!records.length) return null;
  if (mode === "tournament") { const l = records[records.length - 1]; return l.winner === "draw" ? l.a : l.winner; }
  return standings(ids, records)[0].id;
}
