import type { CardDef, TypeChart } from "./types";
import cards from "../data/cards.json";
import chart from "../data/typechart.json";
import evos from "../data/evolutions.json";

import { cardPrice } from "./economy";
/** Prices come from the economy formulas (rarity x stats), not from the imported data. */
const scaled = (c: CardDef): CardDef => ({ ...c, basePrice: cardPrice(c) });
export const CARDS = (cards as CardDef[]).map(scaled);
export const TYPE_CHART = chart as TypeChart;
export const EVOLUTIONS = Object.fromEntries(Object.entries(evos as unknown as Record<string, CardDef>).map(([k, c]) => [k, scaled(c)]));
