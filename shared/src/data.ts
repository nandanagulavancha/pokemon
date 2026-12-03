import type { CardDef, TypeChart } from "./types";
import cards from "../data/cards.json";
import chart from "../data/typechart.json";
import evos from "../data/evolutions.json";

export const CARDS = cards as CardDef[];
export const TYPE_CHART = chart as TypeChart;
export const EVOLUTIONS = evos as unknown as Record<string, CardDef>;
