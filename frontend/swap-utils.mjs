function marketAsset(market, side) {
  const isBase = side === "base";
  return {
    symbol: isBase ? market.baseSymbol : market.quoteSymbol,
    address: isBase ? market.baseAsset : market.quoteAsset,
    decimals: isBase ? market.baseDecimals : market.quoteDecimals,
  };
}

export function swapAssetContext(market, swapSide, swapMode) {
  const isBuy = swapSide === "buy";
  const exactOut = swapMode === "exact_out";
  const input = marketAsset(market, isBuy ? "quote" : "base");
  const output = marketAsset(market, isBuy ? "base" : "quote");
  return {
    input,
    output,
    amountLabel: exactOut
      ? `Buy amount · ${output.symbol}`
      : `Sell amount · ${input.symbol}`,
    guardLabel: exactOut
      ? `Maximum spent · ${input.symbol}`
      : `Minimum received · ${output.symbol}`,
    heading: exactOut ? `Buy ${output.symbol} with ${input.symbol}` : `${input.symbol} → ${output.symbol}`,
    submitLabel: exactOut
      ? `Buy ${output.symbol} (exact output)`
      : isBuy ? `Buy ${output.symbol}` : `Sell ${input.symbol}`,
    inputPreviewSource: exactOut ? "guard" : "amount",
    outputPreviewSource: exactOut ? "amount" : "quote",
  };
}

export function swapFormPreview(context, swapMode, amountValue, guardValue) {
  const exactOut = swapMode === "exact_out";
  return {
    inputCaption: exactOut ? "Maximum spend" : "Order input",
    inputValue: exactOut ? guardValue : amountValue,
    outputCaption: exactOut ? "Exact receive target" : "Minimum receive",
    outputValue: exactOut ? amountValue : guardValue,
    outputNote: exactOut
      ? "The final spend is determined by the live order book."
      : "The live quote will replace this minimum when available.",
    inputSymbol: context.input.symbol,
    outputSymbol: context.output.symbol,
  };
}

export function humanizeSwapError(message) {
  const text = String(message ?? "");
  if (/ENO_FILL/i.test(text) || (/swap_router/i.test(text) && /\(0x5\)/i.test(text))) {
    return "No executable liquidity at this limit price. Swap is immediate-or-cancel; use Maker to place a resting order.";
  }
  return text;
}
