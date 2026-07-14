import { formatMarketPrice, formatUnits } from "../../amount-utils.mjs";
import type { Market } from "../types";

export { formatMarketPrice, formatUnits };

export const marketPair = (market: Market) => `${market.baseSymbol} / ${market.quoteSymbol}`;
export const shortAddress = (address: string) => address.length > 12 ? `${address.slice(0, 6)}...${address.slice(-4)}` : address;
export const tokenMark = (symbol: string) => symbol.replace(/[^a-z0-9]/gi, "").slice(0, 2).toUpperCase() || "?";

export function tradeTime(timestamp: string) {
  try {
    return new Date(Number(BigInt(timestamp) / 1_000n)).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  } catch { return "-"; }
}
