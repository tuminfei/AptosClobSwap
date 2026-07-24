function normalizeAddress(value) {
  const address = String(value ?? "").toLowerCase();
  if (!/^0x[0-9a-f]+$/.test(address)) return address;
  return `0x${address.slice(2).replace(/^0+/, "") || "0"}`;
}

function optionValue(option) {
  if (option == null) return null;
  if (typeof option === "string") return option;
  const values = option.vec ?? option.value?.vec ?? option.value;
  return Array.isArray(values) && values.length > 0 ? String(values[0]) : null;
}

function statusName(status) {
  return typeof status === "object" ? status?.__variant__ : status;
}

export function projectOwnerOrders(transactions, moduleAddress, marketId, owner) {
  const expectedModule = normalizeAddress(moduleAddress);
  const expectedOwner = normalizeAddress(owner);
  const expectedMarket = String(marketId);
  const orders = new Map();
  const sortedTransactions = [...transactions].sort((left, right) => (
    BigInt(left.version) < BigInt(right.version) ? -1 : 1
  ));

  for (const transaction of sortedTransactions) {
    if (transaction.type !== "user_transaction" || !transaction.success) continue;
    for (const event of transaction.events ?? []) {
      const type = String(event.type ?? "");
      const data = event.data ?? {};
      if (type === "0x7::market_types::OrderEvent" && normalizeAddress(data.user) === expectedOwner) {
        const orderId = String(data.order_id);
        const existing = orders.get(orderId);
        if (!existing) continue;
        const remaining = BigInt(data.remaining_size ?? 0);
        const status = statusName(data.status);
        if (remaining === 0n || ["CANCELLED", "REJECTED"].includes(status)) {
          orders.delete(orderId);
        } else {
          orders.set(orderId, {
            ...existing,
            size: remaining.toString(),
            version: String(transaction.version),
          });
        }
        continue;
      }
      if (normalizeAddress(type.split("::")[0]) !== expectedModule) continue;
      if (String(data.market_id) !== expectedMarket || normalizeAddress(data.owner) !== expectedOwner) continue;

      if (type.endsWith("::swap_events::OrderPlaced")) {
        const orderId = String(data.order_id);
        const remaining = BigInt(data.remaining_size ?? 0);
        if (data.cancelled || remaining === 0n) {
          orders.delete(orderId);
        } else {
          orders.set(orderId, {
            orderId,
            marketId: expectedMarket,
            owner: data.owner,
            isBid: Boolean(data.is_bid),
            price: String(data.price),
            originalSize: String(data.original_size),
            size: remaining.toString(),
            clientOrderId: optionValue(data.client_order_id),
            version: String(transaction.version),
            hash: transaction.hash,
            timestamp: transaction.timestamp,
          });
        }
      } else if (type.endsWith("::swap_events::OrderCancelled")) {
        orders.delete(String(data.order_id));
      } else if (type.endsWith("::swap_events::OrderCancelledByClientId")) {
        const clientOrderId = String(data.client_order_id);
        for (const [orderId, order] of orders) {
          if (order.clientOrderId === clientOrderId) orders.delete(orderId);
        }
      }
    }
  }

  return [...orders.values()].sort((left, right) => (
    BigInt(left.version) > BigInt(right.version) ? -1 : 1
  ));
}
