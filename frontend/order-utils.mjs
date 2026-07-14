function normalizeAddress(value) {
  const address = String(value ?? "").toLowerCase();
  if (!/^0x[0-9a-f]+$/.test(address)) return address;
  return `0x${address.slice(2).replace(/^0+/, "") || "0"}`;
}

function field(data, snakeCase, camelCase) {
  return data?.[snakeCase] ?? data?.[camelCase];
}

function optionValue(option) {
  if (option == null) return null;
  if (typeof option === "string") return option;
  const values = option.vec ?? option.value?.vec ?? option.value;
  return Array.isArray(values) && values.length > 0 ? String(values[0]) : null;
}

function versionOf(order) {
  try {
    return BigInt(order.version ?? 0);
  } catch {
    return 0n;
  }
}

export function extractPlacedOrders(transaction, moduleAddress) {
  if (!transaction || !moduleAddress) return [];
  const expectedModule = normalizeAddress(moduleAddress);
  const result = [];
  for (const event of transaction.events ?? []) {
    const eventModule = normalizeAddress(String(event.type ?? "").split("::")[0]);
    if (eventModule !== expectedModule || !String(event.type).endsWith("::swap_events::OrderPlaced")) continue;
    const data = event.data ?? {};
    const cancelled = field(data, "cancelled", "cancelled") === true
      || field(data, "cancelled", "cancelled") === "true";
    const remainingSize = String(field(data, "remaining_size", "remainingSize") ?? "0");
    if (cancelled || BigInt(remainingSize) === 0n) continue;
    result.push({
      orderId: String(field(data, "order_id", "orderId")),
      marketId: String(field(data, "market_id", "marketId")),
      owner: String(data.owner),
      isBid: field(data, "is_bid", "isBid") === true || field(data, "is_bid", "isBid") === "true",
      price: String(data.price),
      originalSize: String(field(data, "original_size", "originalSize") ?? remainingSize),
      size: remainingSize,
      clientOrderId: optionValue(field(data, "client_order_id", "clientOrderId")),
      version: String(transaction.version ?? "0"),
      hash: transaction.hash,
      timestamp: transaction.timestamp,
      locallyConfirmed: true,
    });
  }
  return result;
}

export function mergeOpenOrders(indexedOrders, locallyConfirmedOrders) {
  const orders = new Map();
  for (const order of locallyConfirmedOrders) orders.set(String(order.orderId), { ...order });
  for (const order of indexedOrders) orders.set(String(order.orderId), { ...order, locallyConfirmed: false });
  return [...orders.values()].sort((left, right) => {
    const leftVersion = versionOf(left);
    const rightVersion = versionOf(right);
    if (leftVersion === rightVersion) return 0;
    return leftVersion > rightVersion ? -1 : 1;
  });
}

export function openOrdersEqual(left, right) {
  if (left === right) return true;
  if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
  return left.every((order, index) => {
    const candidate = right[index];
    return String(order.orderId ?? "") === String(candidate?.orderId ?? "")
      && String(order.marketId ?? "") === String(candidate?.marketId ?? "")
      && String(order.owner ?? "").toLowerCase() === String(candidate?.owner ?? "").toLowerCase()
      && Boolean(order.isBid) === Boolean(candidate?.isBid)
      && String(order.price ?? "") === String(candidate?.price ?? "")
      && String(order.size ?? "") === String(candidate?.size ?? "")
      && String(order.clientOrderId ?? "") === String(candidate?.clientOrderId ?? "")
      && Boolean(order.locallyConfirmed) === Boolean(candidate?.locallyConfirmed);
  });
}

export function sameAccount(left, right) {
  return normalizeAddress(left) === normalizeAddress(right);
}
