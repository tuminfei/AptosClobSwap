import type { Market } from "../types";

export const owner = "0x1234";

export const market: Market = {
  id: "7",
  baseAsset: "0xb",
  quoteAsset: "0xa",
  baseSymbol: "BBB",
  quoteSymbol: "APT",
  baseDecimals: 6,
  quoteDecimals: 8,
  priceScale: "100000000",
  sizeScale: "1000000",
  tickSize: "10000",
  lotSize: "10000",
  feeBps: "30",
  enabled: true,
};

export const secondMarket: Market = {
  ...market,
  id: "8",
  baseAsset: "0xc",
  baseSymbol: "CCC",
};
