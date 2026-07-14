const DECIMAL_PATTERN = /^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/;
const U64_MAX = (1n << 64n) - 1n;

export function parseUnits(value, decimals, label = "Amount") {
  const input = String(value).trim();
  if (!DECIMAL_PATTERN.test(input)) throw new Error(`${label} must be a positive decimal number`);
  const [whole, fraction = ""] = input.split(".");
  if (fraction.length > decimals) throw new Error(`${label} supports at most ${decimals} decimal places`);
  const amount = BigInt(whole) * 10n ** BigInt(decimals)
    + BigInt(fraction.padEnd(decimals, "0") || "0");
  if (amount > U64_MAX) throw new Error(`${label} exceeds the on-chain u64 limit`);
  return amount.toString();
}

export function formatUnits(value, decimals) {
  const amount = BigInt(value ?? 0);
  if (decimals === 0) return amount.toString();
  const scale = 10n ** BigInt(decimals);
  const fraction = (amount % scale).toString().padStart(decimals, "0").replace(/0+$/, "");
  return fraction ? `${amount / scale}.${fraction}` : (amount / scale).toString();
}

export function parseMarketPrice(value, market) {
  const quoteUnits = BigInt(parseUnits(value, market.quoteDecimals, "Price"));
  const numerator = quoteUnits * BigInt(market.priceScale);
  const denominator = 10n ** BigInt(market.baseDecimals);
  if (numerator % denominator !== 0n) throw new Error("Price cannot be represented by this market");
  const price = numerator / denominator;
  if (price > U64_MAX) throw new Error("Price exceeds the on-chain u64 limit");
  if (price % BigInt(market.tickSize) !== 0n) {
    throw new Error(`Price must be a multiple of ${formatMarketPrice(market.tickSize, market)}`);
  }
  return price.toString();
}

export function formatMarketPrice(value, market) {
  const scaled = BigInt(value) * 10n ** BigInt(market.baseDecimals) / BigInt(market.priceScale);
  return formatUnits(scaled, market.quoteDecimals);
}

export function alignDecimalInput(value, decimals, step) {
  const raw = BigInt(parseUnits(value, decimals));
  const increment = BigInt(step);
  if (increment <= 0n) throw new Error("Market step must be positive");
  return formatUnits(raw - raw % increment, decimals);
}
