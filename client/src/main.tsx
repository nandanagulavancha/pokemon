import { createRoot } from "react-dom/client";
import { Fragment, useEffect, useState } from "react";
import { Client, type Room } from "colyseus.js";
import type { Action, BattleState, BEvent, CardDef, ItemId, MatchRecord, Move, Settings, Standing } from "@pab/shared";
import { ALL_TYPES, ARENAS, ITEMS, TIERS, effectiveSpeed, fmtBerries, sellPrice } from "@pab/shared";
const B = (n: number) => `🫐 ${fmtBerries(n)}`;
import CARDS_DATA from "@pab/shared/data/cards.json";
import TYPE_CHART from "@pab/shared/data/typechart.json";
import EVOS from "@pab/shared/data/evolutions.json";
import "./styles.css";

const SERVER = import.meta.env.VITE_SERVER_URL ?? (location.port === "5173" ? `ws://${location.hostname}:2567` : `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}`);
const client = new Client(SERVER);

interface PView {
  id: string; name: string; bot: boolean; ready: boolean; connected: boolean; purse: number; squad: CardDef[]; shopDone: boolean; chosen: boolean;
  items?: Partial<Record<ItemId, number>>; bought?: Record<string, number>; charms?: number[];
}
type BView = BattleState & { msLeft: number; intro: boolean; accepting: boolean; events: BEvent[]; picking: boolean; youPicked: boolean };
interface Tour {
  matchNo: number; total: number; records: (MatchRecord & { aName: string; bName: string })[];
  standings: (Standing & { name: string })[]; champion: string | null; queue: string[];
}
interface View {
  phase: "lobby" | "auction" | "shop" | "battle" | "results"; startMs: number; code: string; you: string; hostId: string; settings: Settings; players: PView[];
  auction: null | { lotNo: number; total: number; unsoldRound: boolean; card: CardDef; price: number; currentBid: number | null; leaderId: string | null; msLeft: number; minBid: number; result: string | null; paused: boolean; passed?: string[] };
  shopMsLeft: number; battle: BView | null; tour: Tour | null; log?: BEvent[];
  online?: boolean; chat?: { id: number; from: string; name: string; text: string }[];
}

const ICONS: Record<ItemId, string> = { small_potion: "🧪", big_potion: "⚗️", revive: "💖", energy: "⚡", cleanse: "📜", attack_charm: "⚔️", evo_stone: "💎" };
const ARENA_ICON: Record<string, string> = { basic: "🏟️", fire: "🔥", water: "🌊", grass: "🌿", electric: "⚡", ice: "❄️", psychic: "🔮", dragon: "🐉", dark: "🌑", fairy: "✨" };
const PHASES = ["lobby", "auction", "shop", "battle", "results"] as const;
const art = (id: number) => `/art/${id}.png`;
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
const ARENA_RULE: Record<string, string> = { fire: "permanent harsh sun (Fire ×1.5, Water ×0.5)", water: "permanent rain (Water ×1.5, Fire ×0.5)", ice: "permanent snow (Ice types +50% Defense)" };
const arenaLabel = (a: string) => (a === "basic" ? "Basic arena · no boosts" : `${cap(a)} arena · ${ARENA_RULE[a] ?? `${cap(a)} moves +30%`}`);

function useNow() {
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((x) => x + 1), 100); return () => clearInterval(t); }, []);
  return Date.now();
}
const useCountdown = (ms: number, stamp: number) => Math.max(0, ms - (useNow() - stamp));

function Ring({ ms, total, size = 120 }: { ms: number; total: number; size?: number }) {
  const r = size / 2 - 8, c = 2 * Math.PI * r, f = Math.min(1, ms / total);
  return (
    <div className={`ring ${ms < 3500 ? "hot" : ""}`} style={{ width: size, height: size, fontSize: size / 4 }}>
      <svg width={size} height={size}><circle cx={size / 2} cy={size / 2} r={r} className="track" /><circle cx={size / 2} cy={size / 2} r={r} className="bar" strokeDasharray={c} strokeDashoffset={c * (1 - f)} /></svg>
      <span>{Math.ceil(ms / 1000)}</span>
    </div>
  );
}

const Types = ({ types }: { types: string[] }) => <span className="types">{types.map((t) => <span key={t} className={`type t-${t}`}>{t}</span>)}</span>;
const Stat = ({ label, v, max }: { label: string; v: number; max: number }) => <div className="stat"><span>{label}</span><div className="sbar"><div style={{ width: `${Math.min(100, (100 * v) / max)}%` }} /></div><b>{v}</b></div>;
const Avatar = ({ p, xl }: { p: PView; xl?: boolean }) => <div className={`avatar ${xl ? "xl" : ""} ${p.bot ? "bot" : ""}`}>{p.bot ? "🤖" : p.name[0]?.toUpperCase()}</div>;

function Card({ c, price }: { c: CardDef; price?: number }) {
  return (
    <div className={`card r-${c.rarity} bg-${c.types[0]}`}>
      <div className="card-top"><span className="cname">{c.name}</span><span className="hp">HP {c.hp}</span></div>
      <div className="card-art"><img src={art(c.id)} alt={c.name} /></div>
      <Types types={c.types} />
      <div className="stats six"><Stat label="ATK" v={c.attack} max={180} /><Stat label="DEF" v={c.defense} max={180} /><Stat label="SPA" v={c.spAttack} max={180} /><Stat label="SPD" v={c.spDefense} max={180} /><Stat label="SPE" v={c.speed} max={160} /></div>
      {c.ability && <div className="ability">✦ {cap(c.ability.replace(/-/g, " "))}</div>}
      <div className="moves">{c.moves.map((m) => (
        <div key={m.id} className="mv"><span className={`dot t-${m.type}`} />{m.name}<em>{moveTag(m)}</em><b>{m.category === "status" ? "—" : m.power}</b><small>{m.pp}pp</small></div>))}
      </div>
      <div className="card-foot"><span className={`rar rar-${c.rarity}`}>{c.rarity}</span>{price != null && <span>Base {B(price)}</span>}</div>
      <div className="shine" />
    </div>
  );
}

const Mini = ({ c, badge }: { c: CardDef; badge?: string }) => (
  <div className={`mini r-${c.rarity}`} title={c.name}><img src={art(c.id)} alt={c.name} /><span>{c.name}</span>{badge && <i>{badge}</i>}</div>
);

function ThemeToggle() {
  const [t, setT] = useState(() => document.documentElement.dataset.theme ?? "light");
  const flip = () => { const n = t === "dark" ? "light" : "dark"; document.documentElement.dataset.theme = n; try { localStorage.setItem("theme", n); } catch {} setT(n); };
  return <button className="theme-btn" onClick={flip} title="Switch light / dark">{t === "dark" ? "☀️" : "🌙"}</button>;
}

function App() {
  const [room, setRoom] = useState<Room | null>(null);
  const [view, setView] = useState<View | null>(null);
  const [stamp, setStamp] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState(() => localStorage.getItem("name") ?? "");
  const [joinCode, setJoinCode] = useState(() => new URLSearchParams(location.search).get("room") ?? "");

  const flash = (e: string) => { setError(e); setTimeout(() => setError(""), 2500); };
  const attach = (r: Room) => {
    sessionStorage.setItem("reconnect", r.reconnectionToken);
    r.onMessage("view", (v: View) => { setView(v); setStamp(Date.now()); });
    r.onMessage("error", flash);
    r.onLeave(() => { setRoom(null); setView(null); });
    setRoom(r);
  };
  useEffect(() => {
    const token = sessionStorage.getItem("reconnect");
    if (token) client.reconnect(token).then(attach).catch(() => sessionStorage.removeItem("reconnect"));
  }, []);
  useEffect(() => { document.body.dataset.phase = view?.phase ?? "home"; }, [view?.phase]);

  const go = async (mode: "create" | "join" | "bot" | "online") => {
    localStorage.setItem("name", name);
    setBusy(true);
    try { attach(mode === "join" ? await client.joinById(joinCode.trim().toUpperCase(), { name })
      : mode === "online" ? await client.joinOrCreate("match", { name, online: true })
      : await client.create("match", { name, bot: mode === "bot" })); }
    catch (e) { flash(String((e as Error).message ?? e)); }
    setBusy(false);
  };
  const leave = () => {
    if (view && view.phase !== "lobby" && view.phase !== "results" && !confirm("Leave this match? You can't rejoin once you leave.")) return;
    sessionStorage.removeItem("reconnect");
    room?.leave(true);
    setRoom(null); setView(null);
    history.replaceState(null, "", location.pathname);
  };
  const send = (type: string, msg?: unknown) => room?.send(type, msg);

  if (!room || !view) return <Home {...{ name, setName, joinCode, setJoinCode, go, busy, error }} />;
  const me = view.players.find((p) => p.id === view.you)!;
  return (
    <div className="app">
      <header className="topbar glass">
        <button className="back" onClick={leave}>← <span>Leave</span></button>
        <div className="logo small">Poké<span>Battle</span></div>
        <ThemeToggle />
        <div className="steps">{PHASES.map((p, i) => <span key={p} className={p === view.phase ? "on" : PHASES.indexOf(view.phase) > i ? "done" : ""}>{p}</span>)}</div>
        <div className="code-pill">#{view.code}</div>
      </header>
      {(view.phase === "auction" || view.phase === "shop") && (
        <div className="purses">{view.players.map((p) => (
          <div key={p.id} className={`purse glass ${p.id === view.you ? "me" : ""} ${view.auction?.leaderId === p.id ? "leading" : ""}`}>
            <Avatar p={p} />
            <div className="pname"><b>{p.name}{p.id === view.you ? " (you)" : ""}</b><span>{p.connected ? `${p.squad.length} cards` : "offline"}</span></div>
            <div className="coins">{fmtBerries(p.purse).split(" ")[0]}<small>{fmtBerries(p.purse).split(" ")[1]} 🫐</small></div>
          </div>))}
        </div>
      )}
      {error && <div className="toast">{error}</div>}
      <main key={view.phase} className="phase">
        {view.phase === "lobby" && <Lobby view={view} me={me} send={send} stamp={stamp} />}
        {view.phase === "auction" && <Auction view={view} me={me} send={send} stamp={stamp} />}
        {view.phase === "shop" && <Shop view={view} me={me} send={send} stamp={stamp} />}
        {view.phase === "battle" && <Battle view={view} me={me} send={send} stamp={stamp} />}
        {view.phase === "results" && <Results view={view} onHome={leave} />}
      </main>
      <Chat view={view} send={send} />
    </div>
  );
}

const QUICK = ["Good luck! 🍀", "GG 👏", "Nice move! 🔥", "Oh no 😱", "Rematch? ⚔️"];
function Chat({ view, send }: { view: View; send: (t: string, m?: unknown) => void }) {
  const msgs = view.chat ?? [];
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState(0);
  const [text, setText] = useState("");
  const last = msgs.length ? msgs[msgs.length - 1].id : 0;
  useEffect(() => { if (open) setSeen(last); }, [open, last]);
  const unread = msgs.filter((m) => m.id > seen && m.from !== view.you).length;
  const say = (t: string) => { if (t.trim()) send("chat", t); setText(""); };
  return (
    <div className={`chat ${open ? "open" : ""}`}>
      {open && (
        <div className="chat-box glass">
          <div className="chat-head"><b>💬 Chat</b><button className="btn ghost sm" onClick={() => setOpen(false)}>✕</button></div>
          <ol className="chat-list">{msgs.length ? msgs.slice(-40).map((m) => <li key={m.id} className={m.from === view.you ? "me" : ""}><b>{m.from === view.you ? "You" : m.name}</b>{m.text}</li>)
            : <li className="dimtext">No messages yet. Say hi!</li>}</ol>
          <div className="chat-quick">{QUICK.map((q) => <button key={q} onClick={() => say(q)}>{q}</button>)}</div>
          <form className="chat-in" onSubmit={(e) => { e.preventDefault(); say(text); }}>
            <input value={text} maxLength={140} placeholder="Type a message…" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
            <button className="btn primary sm" type="submit">Send</button>
          </form>
        </div>)}
      <button className="chat-fab btn primary" onClick={() => setOpen(!open)}>💬{unread > 0 && <i>{unread}</i>}</button>
    </div>
  );
}

function Home({ name, setName, joinCode, setJoinCode, go, busy, error }: {
  name: string; setName: (s: string) => void; joinCode: string; setJoinCode: (s: string) => void; go: (m: "create" | "join" | "bot" | "online") => void; busy: boolean; error: string;
}) {
  return (
    <div className="home">
      <div className="floaters">{[6, 25, 150, 445, 384, 658].map((id, i) => <img key={id} src={art(id)} style={{ ["--i" as string]: i }} alt="" />)}</div>
      <div className="home-top"><ThemeToggle /></div>
      <div className="logo">Poké<span>Battle</span><small>Arena</small></div>
      <p className="tag">Bid for your squad. Stock up. Battle your friends.</p>
      <div className="panel glass home-panel">
        <label>Trainer name<input placeholder="Ash" value={name} onChange={(e) => setName(e.target.value)} maxLength={16} /></label>
        <button className="btn primary big" disabled={busy} onClick={() => go("bot")}>🤖 Play vs computer</button>
        <button className="btn primary big online" disabled={busy} onClick={() => go("online")}>🌍 Play online</button>
        <button className="btn big" disabled={busy} onClick={() => go("create")}>✨ Create room for friends</button>
        <div className="or"><span>or join a friend</span></div>
        <div className="row"><input className="codein" placeholder="ROOM CODE" value={joinCode} onChange={(e) => setJoinCode(e.target.value.toUpperCase())} maxLength={6} />
          <button className="btn" disabled={busy || joinCode.length < 6} onClick={() => go("join")}>Join</button></div>
        {error && <div className="err">{error}</div>}
      </div>
      <div className="features">
        <div><b>💰</b>Live auction</div><div><b>🛒</b>Item shop</div><div><b>⚔️</b>Turn battles</div><div><b>🏆</b>Tournaments</div>
      </div>
    </div>
  );
}

type P = { view: View; me: PView; send: (t: string, m?: unknown) => void; stamp?: number };

function Countdown({ ms, stamp }: { ms: number; stamp: number }) {
  const left = useCountdown(ms, stamp);
  return <div className="countdown"><span>Auction starts in</span><b key={Math.ceil(left / 1000)}>{Math.ceil(left / 1000)}</b></div>;
}

function Lobby({ view, send, stamp }: P) {
  const host = view.hostId === view.you;
  const s = view.settings;
  const set = (patch: Partial<Settings>) => host && send("settings", { ...s, ...patch });
  const [copied, setCopied] = useState(false);
  const link = `${location.origin}?room=${view.code}`;
  const n = view.players.length;
  const field = (k: "purse" | "squadMax" | "bidSeconds" | "poolSize" | "maxPlayers", label: string, min: number, max: number, step: number) => (
    <div className="stepper"><span>{label}</span><div>
      <button disabled={!host || s[k] <= min} onClick={() => set({ [k]: s[k] - step })}>−</button><b>{s[k]}</b>
      <button disabled={!host || s[k] >= max} onClick={() => set({ [k]: s[k] + step })}>+</button></div></div>
  );
  const matches = s.mode === "league" ? (n * (n - 1)) / 2 : n - 1;
  return (
    <div className="lobby">
      <section className="glass panel">
        <div className="lobby-head">
          <div><h2>{view.online ? "🌍 Online match" : "Waiting room"}</h2><span className="dimtext">{n}/{s.maxPlayers} trainers · {view.online ? (n < 2 ? "searching for other players…" : "starts automatically, more can still join") : "need at least 2"}</span></div>
          <div className="share"><div className="bigcode">{view.code}</div>
            <button className="btn ghost sm" onClick={() => { navigator.clipboard?.writeText(link); setCopied(true); }}>{copied ? "✓ Copied" : "🔗 Copy invite link"}</button></div>
        </div>
        <div className="trainers">
          {view.players.map((p) => (
            <div key={p.id} className={`trainer ${p.ready ? "ready" : ""}`}>
              {host && p.bot && <button className="kick" title="Remove" onClick={() => send("kick", { id: p.id })}>✕</button>}
              <Avatar p={p} xl /><b>{p.name}{p.id === view.hostId ? " 👑" : ""}</b><span>{p.ready ? "Ready" : "Joined"}</span>
            </div>))}
          {host && n < s.maxPlayers && <button className="trainer add" onClick={() => send("addBot")}><div className="avatar xl">＋</div><b>Add computer</b><span>fills an empty seat</span></button>}
          {!host && n < s.maxPlayers && <div className="trainer empty"><div className="avatar xl">?</div><b>Open seat</b><span>{view.online ? "searching…" : "share the code"}</span></div>}
        </div>
        {view.startMs > 0 ? <Countdown ms={view.startMs} stamp={stamp!} />
          : host ? <button className="btn big primary" disabled={n < 2} onClick={() => send("start")}>{n < 2 ? "Waiting for another trainer…" : "▶ Start game"}</button>
          : <div className="wait-host">⏳ Waiting for the host to start…</div>}
        {view.online && n < 2 && <div className="dimtext center">Looking for a random trainer online. No one around? The host can add a computer player.</div>}
      </section>
      <section className="glass panel">
        <h3>Battle format {!host && <small className="dimtext">(host decides)</small>}</h3>
        <div className="modes">
          <button className={s.mode === "tournament" ? "on" : ""} disabled={!host} onClick={() => set({ mode: "tournament" })}><b>🏆 Tournament</b><small>Winner stays on: 1 vs 2, the winner faces 3, and so on.</small></button>
          <button className={s.mode === "league" ? "on" : ""} disabled={!host} onClick={() => set({ mode: "league" })}><b>📊 League</b><small>Everyone battles everyone. Most points wins.</small></button>
        </div>
        <div className="dimtext">{matches > 0 ? `${matches} battle${matches > 1 ? "s" : ""} with ${n} trainers` : ""}</div>
        <h3>Arena</h3>
        <div className="arenas">{ARENAS.map((a) => (
          <button key={a} className={`arena-chip ac-${a} ${s.arena === a ? "on" : ""}`} disabled={!host} onClick={() => set({ arena: a })}><span>{ARENA_ICON[a]}</span>{cap(a)}</button>))}
        </div>
        <div className="dimtext">{arenaLabel(s.arena)}</div>
        <h3>Pokémon in this match</h3>
        <div className="chips">{TIERS.map((t) => (
          <button key={t} className={`chip rar-${t} ${s.tiers.includes(t) ? "on" : ""}`} disabled={!host}
            onClick={() => set({ tiers: s.tiers.includes(t) ? s.tiers.filter((x) => x !== t) : [...s.tiers, t] })}>{t === "common" ? "Normal" : cap(t)}</button>))}
        </div>
        <div className="chips">
          <button className={`chip ${s.types.length ? "" : "on"}`} disabled={!host} onClick={() => set({ types: [] })}>All types</button>
          {ALL_TYPES.map((t) => (
            <button key={t} className={`chip type-chip t-${t} ${s.types.includes(t) ? "on" : ""}`} disabled={!host}
              onClick={() => set({ types: s.types.includes(t) ? s.types.filter((x) => x !== t) : [...s.types, t] })}>{t}</button>))}
        </div>
        <div className="dimtext">{(() => { const n = (CARDS_DATA as CardDef[]).filter((c) => s.tiers.includes(c.rarity) && (!s.types.length || c.types.some((t) => s.types.includes(t)))).length; return `${n} Pokémon match these filters${n < 3 * view.players.length ? " (too few, so all Pokémon will be used)" : ""}.`; })()}</div>
        <h3>Computer difficulty</h3>
        <div className="chips">{(["easy", "normal", "hard"] as const).map((l) => (
          <button key={l} className={`chip ${(s.aiLevel ?? "normal") === l ? "on" : ""}`} disabled={!host} onClick={() => set({ aiLevel: l })}>{l === "easy" ? "🙂 Easy" : l === "normal" ? "😎 Normal" : "🧠 Hard"}</button>))}
        </div>
        <div className="dimtext">{s.aiLevel === "easy" ? "Makes simple choices and sometimes misplays." : s.aiLevel === "hard" ? "Plays type matchups, switches smartly, sets up and uses status." : "Picks strong moves, uses items, switches when it's in trouble."}</div>
        <h3>Rules</h3>
        {field("maxPlayers", "Max trainers", 2, 8, 1)}{field("purse", "Purse (lakh 🫐)", 500, 2000, 100)}{field("squadMax", "Max squad", 3, 10, 1)}{field("bidSeconds", "Bid timer (s)", 5, 30, 1)}{field("poolSize", "Cards in auction", 8, 71, 2)}
      </section>
    </div>
  );
}

function Auction({ view, me, send, stamp }: P) {
  const a = view.auction;
  const live = useCountdown(a?.msLeft ?? 0, stamp!);
  const ms = a?.paused ? a.msLeft : live;
  const [amount, setAmount] = useState("");
  const host = view.hostId === view.you;
  if (!a) return <div className="center glass panel">Shuffling the deck…</div>;
  const leader = view.players.find((p) => p.id === a.leaderId);
  const lead = a.leaderId === view.you;
  const passed = a.passed?.includes(view.you) ?? false;
  const passers = view.players.filter((p) => a.passed?.includes(p.id));
  const total = a.currentBid == null ? 4000 : view.settings.bidSeconds * 1000;
  return (
    <div className="auction">
      <div className="lot">
        <div className="spot" />
        <div className="lot-label">{a.unsoldRound ? "🔁 Unsold round · 50% off" : `Lot #${a.lotNo} of ${a.total}`}
          {host && <button className={`btn sm ${a.paused ? "primary" : ""}`} onClick={() => send("pause")}>{a.paused ? "▶ Resume" : "⏸ Pause"}</button>}</div>
        <div key={a.lotNo} className="deal"><Card c={a.card} price={a.price} /></div>
      </div>
      <div className="bidpanel glass">
        {a.paused && <div className="paused-veil"><b>⏸ Paused</b><span>{host ? "Press Resume to continue." : "The host paused the auction."}</span></div>}
        {a.result ? <div className={`sold ${a.result.includes("unsold") ? "unsold" : ""}`}>{a.result.includes("unsold") ? "UNSOLD" : "SOLD!"}<small>{a.result}</small></div> : (<>
          <Ring ms={ms} total={total} />
          <div className="label">{a.currentBid == null ? "Opening price" : "Current bid"}</div>
          <div key={a.currentBid ?? 0} className="bigbid">{fmtBerries(a.currentBid ?? a.price).split(" ")[0]}<small>{fmtBerries(a.currentBid ?? a.price).split(" ")[1]} 🫐</small></div>
          <div className={`leader ${lead ? "me" : ""}`}>{leader ? (lead ? "🏆 You're winning" : `🔥 ${leader.name} leads`) : "No bids yet"}</div>
          {passed ? <div className="passed-note">🙅 You passed on this card</div> : (<>
          <button className="btn primary huge" disabled={lead || me.purse < a.minBid} onClick={() => send("bid", { amount: a.minBid })}>Bid {B(a.minBid)}</button>
          <div className="row quick">
            {[10, 25, 50].map((d) => <button key={d} className="btn ghost" disabled={lead} onClick={() => send("bid", { amount: a.minBid + d })}>+{d} L</button>)}
            <input type="number" inputMode="numeric" placeholder="Lakhs" value={amount} onChange={(e) => setAmount(e.target.value)} />
            <button className="btn ghost" disabled={!amount} onClick={() => { send("bid", { amount: Number(amount) }); setAmount(""); }}>Bid</button>
          </div>
          <button className="btn pass" disabled={lead} onClick={() => send("pass")}>🙅 Pass on this card</button>
          </>)}
          {passers.length > 0 && <div className="dimtext">Passed: {passers.map((p) => p.id === view.you ? "You" : p.name).join(", ")}</div>}
          <div className="dimtext">Squad {me.squad.length}/{view.settings.squadMax} · need 3 to battle</div>
        </>)}
      </div>
      <div className="squads">{view.players.map((p) => (
        <div key={p.id} className={`glass squad ${p.id === view.you ? "mine" : ""}`}><b>{p.id === view.you ? "Your squad" : `${p.name}'s squad`}</b>
          <div className="minis">{p.squad.length ? p.squad.map((c) => <Mini key={c.id} c={c} />) : <span className="dimtext">No cards yet</span>}</div></div>))}
      </div>
    </div>
  );
}

function Shop({ view, me, send, stamp }: P) {
  const ms = useCountdown(view.shopMsLeft, stamp!);
  const [charmCard, setCharmCard] = useState(0);
  const evos = EVOS as unknown as Record<string, CardDef>;
  const evolvable = me.squad.map((c, i) => [c, i] as const).filter(([c]) => evos[c.id]);
  const [evoCard, setEvoCard] = useState(-1);
  const evoIdx = evolvable.some(([, i]) => i === evoCard) ? evoCard : evolvable[0]?.[1] ?? -1;
  return (
    <div className="shop">
      <div className="shop-head glass"><div><h2>🛒 Poké Mart</h2><span className="dimtext">Leftover Berries are worth nothing after this. Unused items sell back for half.</span></div><Ring ms={ms} total={45000} size={76} /></div>
      <div className="items">
        {Object.values(ITEMS).map((it) => {
          const owned = it.id === "attack_charm" ? me.charms?.length ?? 0 : it.id === "evo_stone" ? me.bought?.evo_stone ?? 0 : me.items?.[it.id] ?? 0;
          if (it.id === "evo_stone") return (
            <div key={it.id} className="item glass evo">
              <div className="icon">{ICONS[it.id]}</div><b>{it.name}</b><div className="dimtext">{it.desc}</div>
              {evolvable.length ? (<>
                <select value={evoIdx} onChange={(e) => setEvoCard(Number(e.target.value))}>{evolvable.map(([c, i]) => <option key={i} value={i}>{c.name} → {evos[c.id].name}</option>)}</select>
                <div className="evo-preview"><img src={art(me.squad[evoIdx].id)} alt="" /><span>→</span><img src={art(evos[me.squad[evoIdx].id].id)} alt="" /></div>
                <small className="dimtext">HP {me.squad[evoIdx].hp}→{evos[me.squad[evoIdx].id].hp} · ATK {me.squad[evoIdx].attack}→{evos[me.squad[evoIdx].id].attack}</small>
              </>) : <div className="dimtext">None of your Pokémon can evolve.</div>}
              <div className="buyrow">{owned > 0 && <span className="owned">×{owned} used</span>}
                <button className="btn primary" disabled={me.shopDone || me.purse < it.price || !evolvable.length} onClick={() => send("buyItem", { itemId: it.id, cardIndex: evoIdx })}>{B(it.price)}</button></div>
            </div>);
          return (
            <div key={it.id} className="item glass">
              <div className="icon">{ICONS[it.id]}</div><b>{it.name}</b><div className="dimtext">{it.desc}</div>
              {it.id === "attack_charm" && <select value={charmCard} onChange={(e) => setCharmCard(Number(e.target.value))}>{me.squad.map((c, i) => <option key={i} value={i} disabled={me.charms?.includes(i)}>{c.name}</option>)}</select>}
              <div className="buyrow">{owned > 0 && <span className="owned">×{owned}</span>}
                {it.id !== "attack_charm" && (me.items?.[it.id] ?? 0) > 0 && <button className="btn ghost sm" disabled={me.shopDone} title="Sell back at half price" onClick={() => send("sellItem", { itemId: it.id })}>Sell {B(sellPrice(it.price))}</button>}
                <button className="btn primary" disabled={me.shopDone || me.purse < it.price} onClick={() => send("buyItem", { itemId: it.id, cardIndex: charmCard })}>{B(it.price)}</button></div>
            </div>);
        })}
      </div>
      <div className="glass panel">
        <h3>Your squad <small className="dimtext">you pick who fights during each battle</small></h3>
        <div className="minis">{me.squad.map((c, i) => <Mini key={c.id} c={c} badge={me.charms?.includes(i) ? "⚔️" : undefined} />)}</div>
        <div className="dimtext arena-note">{ARENA_ICON[view.settings.arena]} {arenaLabel(view.settings.arena)} · {view.settings.mode === "league" ? "📊 League" : "🏆 Tournament"}</div>
        <button className="btn primary big" disabled={me.shopDone} onClick={() => send("shopDone")}>{me.shopDone ? "Waiting for other trainers…" : "⚔️ To battle!"}</button>
      </div>
    </div>
  );
}

const STATUS_TXT: Record<string, string> = { brn: "burned 🔥", par: "paralyzed ⚡", psn: "poisoned ☠️", tox: "badly poisoned ☠️", slp: "fast asleep 💤", frz: "frozen solid 🧊", confusion: "confused 💫", cleansed: "cured of its status" };
const STATUS_TAG: Record<string, string> = { brn: "BRN", par: "PAR", psn: "PSN", tox: "TOX", slp: "SLP", frz: "FRZ" };
const STAT_TXT: Record<string, string> = { atk: "Attack", def: "Defense", spa: "Sp. Atk", spd: "Sp. Def", spe: "Speed", acc: "accuracy", eva: "evasiveness" };
const WEATHER_TXT: Record<string, string> = { sun: "☀️ Harsh sunlight", rain: "🌧️ Rain", sand: "🌪️ Sandstorm", snow: "❄️ Snow" };
function moveTag(m: Move) {
  const bits: string[] = [];
  if (m.ailment) bits.push(`${STATUS_TAG[m.ailment] ?? "CNF"}${m.ailmentChance && m.ailmentChance < 100 ? ` ${m.ailmentChance}%` : ""}`);
  if (m.priority > 0) bits.push(`+${m.priority} prio`);
  if (m.drain) bits.push("drain"); if (m.heal) bits.push("heal"); if (m.recoil) bits.push("recoil"); if (m.flinch) bits.push(`flinch ${m.flinch}%`);
  if (m.stats) bits.push(m.stats.map((x) => `${x.change > 0 ? "+" : ""}${x.change} ${x.stat}`).join(" "));
  if (m.weather) bits.push(m.weather); if (m.protect) bits.push("protect"); if (m.hazard) bits.push("hazard"); if (m.minHits) bits.push(`${m.minHits}-${m.maxHits} hits`);
  return bits.join(" · ");
}
function describe(e: BEvent, names: Record<string, string>): string {
  switch (e.t) {
    case "move": return `${e.card} used ${e.move}!`;
    case "miss": return `${e.card}'s attack missed!`;
    case "hit": return `${e.target} took ${e.dmg} damage${e.hits ? ` (hit ${e.hits} times)` : ""}${e.crit ? ". A critical hit!" : ""}${e.mult > 1 ? ". Super effective!" : e.mult < 1 ? ". Not very effective…" : ""}${e.notes?.length ? ` [${e.notes.join(", ")}]` : ""}`;
    case "immune": return `It doesn't affect ${e.card}…`;
    case "status": return `${e.card} is ${STATUS_TXT[e.status] ?? e.status}!`;
    case "cant": return e.reason;
    case "residual": return `${e.card} lost ${e.dmg} HP (${e.source})`;
    case "heal": return `${e.card} restored ${e.amount} HP (${e.source})`;
    case "stat": return `${e.card}'s ${STAT_TXT[e.stat]} ${e.change > 1 ? "rose sharply" : e.change > 0 ? "rose" : e.change < -1 ? "harshly fell" : "fell"}!`;
    case "weather": return e.weather ? `${WEATHER_TXT[e.weather]} is active.` : "The weather returned to normal.";
    case "protect": return `${e.card} is protecting itself!`;
    case "fail": return e.text;
    case "ai": return `🤖 ${names[e.side]}: ${e.text}`;
    case "ko": return `${e.card} fainted!`;
    case "switch": return `${names[e.side]} sent out ${e.card}!`;
    case "item": return `${names[e.side]} used ${ITEMS[e.item].name} on ${e.card}`;
    case "info": return e.text;
    case "end": return e.winner === "draw" ? "It's a draw!" : `${names[e.winner]} win${names[e.winner] === "You" ? "" : "s"}!`;
  }
}

function Fighter({ side, near, events, turn, name }: { side: BattleState["sides"][number]; near: boolean; events: BEvent[]; turn: number; name: string }) {
  const c = side.cards[side.active];
  const hit = events.filter((e) => e.t === "hit" && e.side === side.id) as Extract<BEvent, { t: "hit" }>[];
  const atk = events.find((e) => e.t === "move" && e.side !== side.id) as Extract<BEvent, { t: "move" }> | undefined;
  const attacking = events.find((e) => e.t === "move" && e.side === side.id) as Extract<BEvent, { t: "move" }> | undefined;
  const dmg = hit.reduce((a, e) => a + e.dmg, 0);
  const pct = (100 * c.hp) / c.maxHp;
  return (
    <div className={`fighter ${near ? "mine" : "theirs"}`}>
      <div className="hud">
        <div className="hud-top"><b>{c.name}</b><span className="lv">Lv{c.level}</span>{c.status && <span className={`st st-${c.status}`}>{STATUS_TAG[c.status]}</span>}{c.confusion > 0 && <span className="st st-cnf">CNF</span>}<Types types={c.types} /></div>
        <div className="hpbar"><div className={pct > 50 ? "g" : pct > 20 ? "y" : "r"} style={{ width: `${pct}%` }} /></div>
        <div className="hud-bot"><span>{c.hp} / {c.maxHp}</span><span className="stages">{Object.entries(c.stages).filter(([, v]) => v).map(([k, v]) => <i key={k} className={v > 0 ? "up" : "down"}>{STAT_TXT[k].replace("Sp. ", "S")} {v > 0 ? "+" : ""}{v}</i>)}{side.protecting && <i className="up">🛡️</i>}{side.hazards.stealthRock && <i className="down">🪨 Rocks</i>}</span></div>
        <div className="bench">{side.cards.map((b, i) => <img key={b.uid} src={art(b.defId)} className={b.hp <= 0 ? "ko" : i === side.active ? "on" : ""} title={`${b.name} ${b.hp}/${b.maxHp}`} />)}</div>
        <div className="owner">{name}</div>
      </div>
      <div className="stage">
        <div className="platform" />
        <div key={c.uid} className="enter">
          <div key={`${turn}-${dmg}`} className={`mon ${dmg ? "hit" : ""} ${attacking ? "atk" : ""} ${c.hp <= 0 ? "ko" : ""}`}>
            <img src={art(c.defId)} alt={c.name} />
            {attacking && <span className={`orb t-${attacking.moveType}`} />}
            {dmg > 0 && <><span className={`burst t-${atk?.moveType ?? "normal"}`} /><span className="dmg">-{dmg}</span></>}
          </div>
        </div>
      </div>
    </div>
  );
}

function effLabel(m: Move, target: { types: string[] }, arena: string) {
  if (m.category === "status") return { mult: 1, txt: "Status move" };
  let mult = 1;
  for (const t of target.types) mult *= (TYPE_CHART as Record<string, Record<string, number>>)[m.type]?.[t] ?? 1;
  const txt = mult === 0 ? "No effect" : mult > 1 ? `${mult}x Super Effective` : mult < 1 ? `${mult}x Not Very Effective` : "1x Neutral";
  return { mult, txt: m.type === arena && ARENA_TERRAIN.includes(arena) ? `${txt} · arena +30%` : txt };
}
const ARENA_TERRAIN = ["electric", "grass", "psychic", "dragon", "dark", "fairy"];

function Battle({ view, me, send, stamp }: P) {
  const b = view.battle!;
  const tour = view.tour!;
  const ms = useCountdown(b.msLeft, stamp!);
  const [tab, setTab] = useState<"fight" | "party" | "bag">("fight");
  const mine = b.sides.find((s) => s.id === view.you);
  const spectating = !mine;
  const near = mine ?? b.sides[0];
  const far = b.sides.find((s) => s !== near)!;
  const pname = (id: string) => view.players.find((p) => p.id === id)?.name ?? "?";
  const names = Object.fromEntries(view.players.map((p) => [p.id, p.id === view.you ? "You" : p.name]));
  const act = (a: Action) => send("chooseAction", a);
  const active = near.cards[near.active], foe = far.cards[far.active];
  const waiting = me.chosen || !b.accepting;
  const superEff = b.events.some((e) => e.t === "hit" && e.mult > 1);
  const bag = Object.entries(near.items).filter(([, n]) => n! > 0);
  const lead = b.turn === 0;
  const pickMe = !spectating && b.picking && near.mustPick && !b.youPicked;
  const farChosen = view.players.find((p) => p.id === far.id)?.chosen;
  const canAct = !spectating && !waiting && !b.picking && !b.intro;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const m = active?.moves[Number(e.key) - 1];
      if (canAct && m && active.pp[m.id] > 0) act({ type: "move", moveId: m.id });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const log = view.log ?? [];
  const logRows: { turn: string; text: string }[] = [];
  let tl = "T00";
  for (const e of log) { if (e.t === "info" && /^T\d+$/.test(e.text)) tl = e.text; else logRows.push({ turn: tl, text: describe(e, names) }); }
  const aSpe = active ? effectiveSpeed(active, b) : 1, fSpe = foe ? effectiveSpeed(foe, b) : 1;
  const spdMax = Math.max(aSpe, fSpe, 1);
  const noPP = active ? active.moves.every((m) => active.pp[m.id] <= 0) : false;

  return (
    <div className="bc">
      <header className="bc-head">
        <div className="bc-brand"><div className="bc-icon">{ARENA_ICON[b.arena]}</div>
          <div><h1>{b.arena === "basic" ? "Classic" : cap(b.arena)} Stadium · {tour.total > 1 ? `Battle ${tour.matchNo} of ${tour.total}` : "Battle"}</h1>
            <p>{pname(b.sides[0].id)} vs {pname(b.sides[1].id)} · {view.settings.mode === "league" ? "League" : "Tournament"} · {arenaLabel(b.arena)}</p></div></div>
        <div className="bc-badges">
          <span className="badge mono">TURN {String(b.turn).padStart(2, "0")}</span>
          {b.accepting && <span className={`badge mono ${ms < 5000 ? "warn" : ""}`}>⏱ {Math.ceil(ms / 1000)}s</span>}
          {b.weather && <span className="badge">{WEATHER_TXT[b.weather]}{b.weatherTurns ? ` · ${b.weatherTurns}t` : ""}</span>}
          {spectating && <span className="badge watch">👀 Watching</span>}
          {farChosen && b.accepting && !spectating && <span className="badge ok">Opponent locked in</span>}
        </div>
      </header>
      <div className="bc-grid">
        <section className="bc-main">
          <div className={`arena ar-${b.arena}`}>
            <div className="sky"><i className="sun" /><i className="cloud c1" /><i className="cloud c2" /><i className="cloud c3" /><i className="hills h1" /><i className="hills h2" /></div>
            <div className="ground" />
            {b.intro && (
              <div className="pickveil intro">
                <div className="vs-card"><div className="avatar xl">{pname(b.sides[0].id)[0]}</div><b>{pname(b.sides[0].id)}</b></div>
                <div className="vs">VS</div>
                <div className="vs-card"><div className="avatar xl alt">{pname(b.sides[1].id)[0]}</div><b>{pname(b.sides[1].id)}</b></div>
                <div className="intro-sub">{spectating ? "You're watching this one" : "Get ready!"} · starts in {Math.ceil(ms / 1000)}</div>
              </div>)}
            {!b.intro && b.picking && (
              <div className="pickveil">
                {pickMe ? (<>
                  <h2>{lead ? "Choose your lead Pokémon" : "Your Pokémon fainted! Choose the next one"}</h2>
                  <div className="dimtext">{lead ? "Both trainers pick in secret. Picks are revealed together." : "This is free. It doesn't cost a turn."}</div>
                  <div className="pickgrid">{near.cards.map((c, i) => c.hp > 0 && (
                    <button key={c.uid} className={`pickcard bg-${c.types[0]} ${c.types.includes(b.arena) ? "boosted" : ""}`} onClick={() => send("pick", { index: i })}>
                      {c.types.includes(b.arena) && <span className="boost">{ARENA_ICON[b.arena]} +30%</span>}
                      <img src={art(c.defId)} alt="" /><b>{c.name}</b><Types types={c.types} />
                      <div className="hpbar thin"><div className={c.hp / c.maxHp > .5 ? "g" : c.hp / c.maxHp > .2 ? "y" : "r"} style={{ width: `${(100 * c.hp) / c.maxHp}%` }} /></div>
                      <small>{c.hp}/{c.maxHp} HP · ATK {c.stats.atk} · SPA {c.stats.spa} · SPE {c.stats.spe}</small>
                    </button>))}
                  </div>
                  <div className="dimtext">Auto-pick in {Math.ceil(ms / 1000)}s</div>
                </>) : <h2 className="pulse">{spectating ? "Trainers are choosing their Pokémon…" : near.mustPick ? "Waiting for your opponent to pick…" : "Opponent is choosing a Pokémon…"}</h2>}
              </div>)}
            {!lead && <Fighter side={far} near={false} events={b.events} turn={b.turn} name={names[far.id]} />}
            {!lead && <Fighter side={near} near events={b.events} turn={b.turn} name={names[near.id]} />}
            {superEff && <div key={b.turn} className="supereff">SUPER EFFECTIVE!</div>}
          </div>

          <div className="deck">
            {spectating ? <div className="deck-msg">👀 You're watching this battle. Your next battle comes soon.</div> : (<>
              <div className="deck-tabs">
                {(["fight", "party", "bag"] as const).map((t) => <button key={t} className={tab === t ? "on" : ""} onClick={() => setTab(t)}>{t === "fight" ? "⚔️ Fight" : t === "party" ? "◯ Party" : `🎒 Bag${bag.length ? ` (${bag.length})` : ""}`}</button>)}
                <span className="energy">Lv {active?.level} · {cap(active?.ability?.replace(/-/g, " ") ?? "")}</span>
              </div>
              {b.picking || b.intro ? <div className="deck-msg">Getting ready…</div> : me.chosen ? <div className="deck-msg ok">✓ Locked in. Waiting for your opponent…</div> : (<>
                {tab === "fight" && (<>
                  <p className="deck-prompt">Select a move for <b>{active.name}</b> or press keys 1–{active.moves.length}.</p>
                  {noPP && <button className="mvb" disabled={!canAct} onClick={() => act({ type: "move", moveId: "struggle" })}><b>Struggle</b><small>Out of PP! Hurts you too.</small></button>}
                  <div className="moves-grid">{active.moves.map((m, i) => {
                    const e = effLabel(m, foe, b.arena);
                    return (
                      <button key={m.id} className={`mvb ${e.mult > 1 ? "se" : e.mult < 1 ? "nve" : ""}`} disabled={!canAct || active.pp[m.id] <= 0} onClick={() => act({ type: "move", moveId: m.id })}>
                        <span className="key">{i + 1}</span>
                        <span className="mvb-main"><b>{m.name}</b><span className={`type t-${m.type}`}>{m.type}</span></span>
                        <small>{m.category === "status" ? "STATUS" : `${m.category === "physical" ? "PHYS" : "SPEC"} ${m.power}`} · {e.txt}</small>
                        <span className="mvb-cost">PP {active.pp[m.id]}/{m.pp} · {m.accuracy == null ? "—" : `${m.accuracy}%`}{moveTag(m) ? ` · ${moveTag(m)}` : ""}</span>
                      </button>);
                  })}</div>
                </>)}
                {tab === "party" && (<>
                  <p className="deck-prompt">Switching uses your turn. Your opponent still attacks.</p>
                  <div className="moves-grid">{near.cards.map((c, i) => i !== near.active && (
                    <button key={c.uid} className="mvb party" disabled={!canAct || c.hp <= 0} onClick={() => act({ type: "switch", to: i })}>
                      <img src={art(c.defId)} alt="" /><span className="mvb-main"><b>{c.name}</b><Types types={c.types} /></span>
                      <div className="hpbar thin"><div className={c.hp / c.maxHp > .5 ? "g" : c.hp / c.maxHp > .2 ? "y" : "r"} style={{ width: `${(100 * c.hp) / c.maxHp}%` }} /></div>
                      <small>{c.hp <= 0 ? "Fainted" : `${c.hp}/${c.maxHp} HP`}</small>
                    </button>))}</div>
                </>)}
                {tab === "bag" && (bag.length ? <div className="moves-grid">{bag.map(([id, n]) => (
                  <button key={id} className="mvb" disabled={!canAct} onClick={() => act({ type: "item", itemId: id as ItemId })}>
                    <span className="mvb-main"><b>{ICONS[id as ItemId]} {ITEMS[id as ItemId].name}</b><span className="badge mono">×{n}</span></span><small>{ITEMS[id as ItemId].desc}</small>
                  </button>))}</div> : <p className="deck-prompt">Your bag is empty.</p>)}
              </>)}
            </>)}
          </div>
        </section>

        <aside className="bc-side">
          <div className="side-card">
            <div className="side-head"><h3>Matchup Telemetry</h3><span className="badge">Live Stats</span></div>
            {active && foe && !lead ? (<>
              <div className="spd"><span>{spectating ? pname(near.id).toUpperCase() : "YOUR"} SPEED</span><div className="sbar2"><i style={{ width: `${(100 * aSpe) / spdMax}%` }} /></div><b>{aSpe} SPE</b></div>
              <div className="spd foe"><span>FOE SPEED</span><div className="sbar2"><i style={{ width: `${(100 * fSpe) / spdMax}%` }} /></div><b>{fSpe} SPE</b></div>
              <p className="tele">{aSpe === fSpe ? `${active.name} and ${foe.name} are tied for speed.` : aSpe > fSpe ? `${active.name} outspeeds ${foe.name}.` : `${foe.name} outspeeds ${active.name}.`} Matchup: {active.types.join("/").toUpperCase()} vs {foe.types.join("/").toUpperCase()}.</p>
              <div className="tele-grid">{(["atk", "def", "spa", "spd"] as const).map((k) => <Fragment key={k}><span>{k.toUpperCase()}</span><b>{active.stats[k]}</b><b>{foe.stats[k]}</b></Fragment>)}<span>HP</span><b>{Math.round(100 * active.hp / active.maxHp)}%</b><b>{Math.round(100 * foe.hp / foe.maxHp)}%</b></div>
            </>) : <p className="tele">Stats appear once both Pokémon are out.</p>}
          </div>
          <div className="side-card log-card">
            <div className="side-head"><h3>Battle Log</h3><span className="badge">{logRows.length} events</span></div>
            <ol className="blog">{logRows.slice(-40).reverse().map((r, i) => <li key={logRows.length - i}><span className="mono">{r.turn}</span>{r.text}</li>)}</ol>
          </div>
          {tour.total > 1 && <div className="side-card"><div className="side-head"><h3>Standings</h3>{tour.queue.length > 0 && <span className="badge">Next: {tour.queue[0]}</span>}</div><Standings tour={tour} you={view.you} compact /></div>}
          <div className="side-foot"><span>Hotkeys: 1–4 to attack · Lv 50, official Gen 9 damage rules</span></div>
        </aside>
      </div>
    </div>
  );
}

function Standings({ tour, you, compact }: { tour: Tour; you: string; compact?: boolean }) {
  return (
    <div className={`standings ${compact ? "compact" : ""}`}>
      <table><thead><tr><th>#</th><th>Trainer</th><th>W</th><th>D</th><th>L</th><th>Pts</th>{!compact && <th>Dmg</th>}{!compact && <th>Prize</th>}</tr></thead>
        <tbody>{tour.standings.map((s, i) => (
          <tr key={s.id} className={s.id === you ? "me" : ""}><td>{i + 1}</td><td>{s.name}</td><td>{s.w}</td><td>{s.d}</td><td>{s.l}</td><td><b>{s.pts}</b></td>{!compact && <td>{s.dmg}</td>}{!compact && <td>{B(s.prize)}</td>}</tr>))}
        </tbody></table>
    </div>
  );
}

function Results({ view, onHome }: { view: View; onHome: () => void }) {
  const tour = view.tour!;
  const champ = view.players.find((p) => p.id === tour.champion);
  const won = tour.champion === view.you;
  const b = view.battle!;
  const mvp = b.sides.flatMap((s) => s.cards.map((c) => ({ ...c, side: s.id }))).sort((x, y) => y.dealt - x.dealt)[0];
  return (
    <div className="results">
      {won && <div className="confetti">{Array.from({ length: 40 }, (_, i) => <i key={i} style={{ ["--x" as string]: Math.random(), ["--d" as string]: Math.random(), ["--h" as string]: Math.floor(Math.random() * 360) }} />)}</div>}
      <div className="glass panel center champion">
        <div className="trophy">{won ? "🏆" : "🎖️"}</div>
        <div className="label">{view.settings.mode === "league" ? "League champion" : "Tournament champion"}</div>
        <h1 className="title">{won ? "You win!" : champ?.name ?? "—"}</h1>
        <p className="dimtext">{won ? "Your squad was unstoppable." : "Better luck next time, trainer."}</p>
        {mvp && <div className="mvp"><img src={art(mvp.defId)} alt="" /><div><small>FINAL BATTLE MVP</small><b>{mvp.name}</b><span>{mvp.dealt} damage · {view.players.find((p) => p.id === mvp.side)?.name}</span></div></div>}
      </div>
      <div className="sides">
        <div className="glass panel"><h3>Standings</h3><Standings tour={tour} you={view.you} /></div>
        <div className="glass panel"><h3>Battles</h3>
          {tour.records.map((r, i) => (
            <div key={i} className="match-row"><span className="num">{i + 1}</span>
              <span className={r.winner === r.a ? "win" : ""}>{r.aName}</span><em>vs</em><span className={r.winner === r.b ? "win" : ""}>{r.bName}</span>
              <small>{r.winner === "draw" ? "Draw" : `${r.winner === r.a ? r.aName : r.bName} won`}</small></div>))}
        </div>
      </div>
      <details className="glass panel"><summary>Full battle log</summary><div className="log">{view.log?.map((e, i) => <div key={i} className={e.t === "info" ? "turnhead" : ""}>{describe(e, Object.fromEntries(view.players.map((p) => [p.id, p.name])))}</div>)}</div></details>
      <button className="btn primary big" onClick={onHome}>🏠 Back to home</button>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
