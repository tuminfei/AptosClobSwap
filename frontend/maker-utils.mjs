import { parseMarketPrice, parseUnits } from "./amount-utils.mjs";

function marketAsset(market, side) {
  const isBase = side === "base";
  return {
    symbol: isBase ? market.baseSymbol : market.quoteSymbol,
    address: isBase ? market.baseAsset : market.quoteAsset,
    decimals: isBase ? market.baseDecimals : market.quoteDecimals,
  };
}

function normalizedAssetAddress(value) {
  const address = String(value ?? "").toLowerCase();
  if (!/^0x[0-9a-f]+$/.test(address)) return address;
  return `0x${address.slice(2).replace(/^0+/, "") || "0"}`;
}

export function marketFundingAssets(markets) {
  const assets = new Map();
  for (const market of markets) {
    const pair = `${market.baseSymbol} / ${market.quoteSymbol}`;
    for (const side of ["base", "quote"]) {
      const asset = marketAsset(market, side);
      const key = normalizedAssetAddress(asset.address);
      if (!key) continue;
      const existing = assets.get(key);
      if (existing) {
        if (!existing.marketIds.includes(String(market.id))) existing.marketIds.push(String(market.id));
        if (!existing.pairs.includes(pair)) existing.pairs.push(pair);
      } else {
        assets.set(key, {
          ...asset,
          key,
          marketIds: [String(market.id)],
          pairs: [pair],
        });
      }
    }
  }
  return [...assets.values()];
}

export function makerAssetContext(market, makerSide) {
  const isBid = makerSide === "bid";
  const locked = marketAsset(market, isBid ? "quote" : "base");
  const received = marketAsset(market, isBid ? "base" : "quote");
  return {
    isBid,
    locked,
    received,
    heading: `${locked.symbol} → ${received.symbol}`,
    actionLabel: isBid ? `Bid for ${received.symbol}` : `Ask ${locked.symbol}`,
  };
}

export function makerOrderPreview(market, makerSide, priceValue, sizeValue) {
  const context = makerAssetContext(market, makerSide);
  const price = BigInt(parseMarketPrice(priceValue, market));
  const size = BigInt(parseUnits(sizeValue, market.baseDecimals, "Size"));
  const scale = BigInt(market.priceScale);
  const quoteNumerator = price * size;
  const quoteFloor = quoteNumerator / scale;
  const quoteCeil = quoteFloor + (quoteNumerator % scale === 0n ? 0n : 1n);

  return {
    ...context,
    price: price.toString(),
    size: size.toString(),
    lockedAmount: (context.isBid ? quoteCeil : size).toString(),
    receivedAmount: (context.isBid ? size : quoteFloor).toString(),
  };
}
