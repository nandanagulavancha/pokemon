/**
 * One-time import: fetches a starter set of Pokémon from PokeAPI and saves
 * cards, the type chart and official artwork locally. The game never calls PokeAPI at runtime.
 *
 *   npm run import-data
 *
 * Uses PokeAPI's static data mirror by default (same data as pokeapi.co).
 * Set POKEAPI_BASE=https://pokeapi.co/api/v2 to use the live API instead.
 * Raw responses are cached in scripts/.cache so re-runs don't hit the network.
 */
import { mkdir, readFile, writeFile, access } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const BASE = process.env.POKEAPI_BASE ?? "https://raw.githubusercontent.com/PokeAPI/api-data/master/data/api/v2";
const STATIC = BASE.includes("api-data");
const ART = "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork";
const CACHE = join(ROOT, "scripts/.cache");

// ~70 Pokémon across generations, with a few legendaries for the top tier.
const IDS = [1, 3, 4, 6, 7, 9, 25, 26, 39, 52, 54, 59, 63, 65, 66, 68, 74, 76, 92, 94, 95, 104, 129, 130, 131, 133, 134, 135, 136, 143, 144, 145, 146, 147, 149, 150, 151,
  152, 155, 158, 181, 196, 197, 212, 214, 248, 249, 250, 252, 255, 258, 282, 302, 306, 330, 334, 359, 373, 376, 384, 393, 445, 448, 483, 487, 571, 609, 658, 700, 778, 887];

async function get(path: string): Promise<any> {
  const file = join(CACHE, path.replace(/\//g, "_") + ".json");
  try { return JSON.parse(await readFile(file, "utf8")); } catch {}
  const url = STATIC ? `${BASE}/${path}/index.json` : `${BASE}/${path}/`;
  for (let i = 0; i < 3; i++) {
    const r = await fetch(url);
    if (r.ok) { const j = await r.json(); await writeFile(file, JSON.stringify(j)); return j; }
    await new Promise((res) => setTimeout(res, 1000 * (i + 1)));
  }
  throw new Error(`Failed ${url}`);
}

async function pool<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = []; let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}

const idOf = (url: string) => url.split("/").filter(Boolean).pop()!;
const title = (s: string) => s.split("-").map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
const AILMENT: Record<string, string> = { burn: "brn", paralysis: "par", sleep: "slp", freeze: "frz", poison: "psn", confusion: "confusion" };
const STAT: Record<string, string> = { attack: "atk", defense: "def", "special-attack": "spa", "special-defense": "spd", speed: "spe", accuracy: "acc", evasion: "eva" };
const WEATHER: Record<string, string> = { "rain-dance": "rain", "sunny-day": "sun", sandstorm: "sand", hail: "snow", snowscape: "snow" };
const OK_CATS = ["damage", "ailment", "net-good-stats", "heal", "damage+ailment", "damage+lower", "damage+raise", "damage+heal", "whole-field-effect", "field-effect", "unique"];
const UNIQUE_OK = ["protect", "detect"];

/** PokeAPI move -> game move. Returns null for mechanics the engine does not support (documented in ENGINE.md). */
function toMove(m: any) {
  const BLOCK = ["focus-punch", "misty-explosion", "explosion", "self-destruct", "fake-out", "sucker-punch", "first-impression", "dream-eater", "steel-beam", "mind-blown", "belch", "last-resort", "synchronoise", "burn-up", "double-shock", "hyperspace-fury", "upper-hand", "thunderclap", "poltergeist"];
  if (BLOCK.includes(m.name)) return null;
  const meta = m.meta, cat = meta?.category?.name;
  if (!meta || !OK_CATS.includes(cat)) return null;
  if (cat === "unique" && !UNIQUE_OK.includes(m.name)) return null;
  if (cat === "whole-field-effect" && !WEATHER[m.name]) return null;
  if (cat === "field-effect" && m.name !== "stealth-rock") return null;
  if (m.damage_class.name !== "status" && !m.power) return null; // variable-power moves not supported
  const fx = m.effect_entries?.find((e: any) => e.language.name === "en")?.short_effect ?? "";
  // Two-turn, recharge, self-KO, delayed or conditional moves need mechanics the engine doesn't model: skip them.
  if (/charge|recharge|turn to|vanish|faints|first turn|only works|fails|two turns|next turn|three turns|delay|only be used|sleeping|consecutive|switch|trap|random/i.test(fx)) return null;
  const charge = false;
  const target = m.target.name;
  const stats = (m.stat_changes ?? []).map((s: any) => ({ stat: STAT[s.stat.name], change: s.change })).filter((s: any) => s.stat);
  const selfStats = ["user", "users-field", "user-and-allies"].includes(target) || cat === "damage+raise";
  return {
    id: m.name, name: title(m.name), type: m.type.name, category: m.damage_class.name, power: m.power ?? 0, accuracy: m.accuracy, pp: m.pp,
    priority: m.priority, crit: meta.crit_rate || 0, charge,
    ...(AILMENT[meta.ailment?.name] ? { ailment: m.name === "toxic" ? "tox" : AILMENT[meta.ailment.name], ailmentChance: meta.ailment_chance || 100 } : {}),
    ...(meta.drain > 0 ? { drain: meta.drain } : meta.drain < 0 ? { recoil: -meta.drain } : {}),
    ...(meta.healing ? { heal: meta.healing } : {}),
    ...(meta.flinch_chance ? { flinch: meta.flinch_chance } : {}),
    ...(stats.length ? { stats, statChance: meta.stat_chance || 100, statTarget: selfStats ? "self" : "foe" } : {}),
    ...(meta.min_hits ? { minHits: meta.min_hits, maxHits: meta.max_hits } : {}),
    ...(WEATHER[m.name] ? { weather: WEATHER[m.name] } : {}),
    ...(UNIQUE_OK.includes(m.name) ? { protect: true } : {}),
    ...(m.name === "stealth-rock" ? { hazard: "stealth-rock" } : {}),
  };
}

async function main() {
  await mkdir(CACHE, { recursive: true });
  await mkdir(join(ROOT, "client/public/art"), { recursive: true });

  // Type chart (18 types)
  const types = await pool(Array.from({ length: 18 }, (_, i) => i + 1), 6, (i) => get(`type/${i}`));
  const chart: Record<string, Record<string, number>> = {};
  for (const t of types) {
    const r = t.damage_relations, row: Record<string, number> = {};
    for (const x of r.double_damage_to) row[x.name] = 2;
    for (const x of r.half_damage_to) row[x.name] = 0.5;
    for (const x of r.no_damage_to) row[x.name] = 0;
    chart[t.name] = row;
  }

  const buildCard = async (id: number) => {
    const [p, sp] = await Promise.all([get(`pokemon/${id}`), get(`pokemon-species/${id}`)]);
    const stat = (n: string) => p.stats.find((s: any) => s.stat.name === n).base_stat;
    const ptypes: string[] = p.types.map((t: any) => t.type.name);
    const bst = p.stats.reduce((a: number, s: any) => a + s.base_stat, 0);
    const legendary = sp.is_legendary || sp.is_mythical;
    const atk = stat("attack"), spa = stat("special-attack");
    const physical = atk >= spa;

    // Learnable moves (level-up + TM), converted to our move model. Unsupported mechanics are skipped.
    const learn = p.moves.filter((m: any) => m.version_group_details.some((v: any) => ["level-up", "machine"].includes(v.move_learn_method.name)));
    const all = (await pool(learn, 6, (m: any) => get(`move/${idOf(m.move.url)}`))).map(toMove).filter(Boolean) as any[];
    const dmg = all.filter((m) => m.category !== "status" && m.power && !m.charge);
    const score = (m: any) => m.power * (m.accuracy ?? 100) / 100 * (ptypes.includes(m.type) ? 1.5 : 1) * ((m.category === "physical") === physical ? 1 : 0.6) * (m.minHits ? (m.minHits + m.maxHits) / 2 : 1) * (m.recoil ? 0.9 : 1);
    const picked: any[] = [];
    const add = (m: any) => m && !picked.some((x) => x.id === m.id) && picked.length < 4 && picked.push(m);
    const byScore = (xs: any[]) => [...xs].sort((a, b) => score(b) - score(a));
    // 1-2 STAB attacks, 1 coverage attack, 1 priority or utility move, fill with best remaining
    for (const t of ptypes) add(byScore(dmg.filter((m) => m.type === t))[0]);
    add(byScore(dmg.filter((m) => !ptypes.includes(m.type) && m.type !== "normal"))[0]);
    const UTIL = ["swords-dance", "dragon-dance", "nasty-plot", "calm-mind", "bulk-up", "recover", "roost", "soft-boiled", "slack-off", "protect", "toxic", "thunder-wave", "will-o-wisp", "sleep-powder", "spore", "stealth-rock", "rain-dance", "sunny-day", "quiver-dance", "agility", "rest", "synthesis", "moonlight"];
    const util = all.filter((m) => UTIL.includes(m.id)).sort((a, b) => UTIL.indexOf(a.id) - UTIL.indexOf(b.id));
    add(dmg.filter((m) => m.priority > 0).sort((a, b) => b.power - a.power)[0] ?? util[0]);
    for (const m of byScore(dmg)) add(m);
    for (const m of util) add(m);

    // Artwork, downloaded once
    const artFile = join(ROOT, `client/public/art/${id}.png`);
    try { await access(artFile); } catch {
      const r = await fetch(`${ART}/${id}.png`);
      if (r.ok) await writeFile(artFile, Buffer.from(await r.arrayBuffer()));
    }

    const abilities = p.abilities.filter((a: any) => !a.is_hidden).map((a: any) => a.ability.name);
    return {
      id, name: title(sp.name), types: ptypes,
      rarity: legendary ? "legendary" : bst >= 500 ? "epic" : bst >= 400 ? "rare" : "common",
      basePrice: Math.max(2, Math.round((bst - 200) / 40)) + (legendary ? 6 : 0),
      hp: stat("hp"), attack: atk, defense: stat("defense"), spAttack: spa, spDefense: stat("special-defense"), speed: stat("speed"),
      ability: abilities[0], abilities,
      moves: picked,
    };
  };
  const cards = await pool(IDS, 6, buildCard);

  // Evolutions: the next stage of each card, saved locally for Evolution Stones in the shop.
  const evolutions: Record<number, unknown> = {};
  await pool(IDS, 6, async (id) => {
    const sp = await get(`pokemon-species/${id}`);
    const chain = await get(`evolution-chain/${idOf(sp.evolution_chain.url)}`);
    const find = (n: any): any => (n.species.name === sp.name ? n : n.evolves_to.map(find).find(Boolean));
    const next = find(chain.chain)?.evolves_to[0];
    if (next) evolutions[id] = await buildCard(Number(idOf(next.species.url)));
  });
  await writeFile(join(ROOT, "shared/data/evolutions.json"), JSON.stringify(evolutions, null, 1));
  console.log(`Saved ${Object.keys(evolutions).length} evolutions`);

  await writeFile(join(ROOT, "shared/data/cards.json"), JSON.stringify(cards, null, 1));
  await writeFile(join(ROOT, "shared/data/typechart.json"), JSON.stringify(chart, null, 1));
  console.log(`Saved ${cards.length} cards, ${Object.keys(chart).length} types, artwork in client/public/art`);
}

main().catch((e) => { console.error(e); process.exit(1); });
