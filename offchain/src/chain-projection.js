const ORDER_EVENT_TYPE = "0x7::market_types::OrderEvent";
const SWAP_EVENT_SUFFIX = "::swap_events::SwapExecuted";

function normalizeAddress(value) {
  return String(value ?? "").toLowerCase();
}

function statusName(status) {
  return typeof status === "object" ? status?.__variant__ : status;
}

function aggregateLevels(orders, isBid) {
  const levels = new Map();
  for (const order of orders.values()) {
    if (order.isBid !== isBid) continue;
    levels.set(order.price, (levels.get(order.price) ?? 0n) + BigInt(order.size));
  }
  return [...levels.entries()]
    .map(([price, size]) => ({ price, size: size.toString() }))
    .sort((left, right) => {
      const leftPrice = BigInt(left.price);
      const rightPrice = BigInt(right.price);
      if (leftPrice === rightPrice) return 0;
      if (isBid) return leftPrice > rightPrice ? -1 : 1;
      return leftPrice < rightPrice ? -1 : 1;
    });
}

function tradeFromEvent(transaction, data, priceScale) {
  const isBuy = Boolean(data.is_buy);
  const fee = BigInt(data.fee_amount);
  const amountIn = BigInt(data.amount_in_used);
  const amountOut = BigInt(data.amount_out);
  const baseAmount = isBuy ? amountOut : amountIn;
  const quoteAmount = isBuy ? amountIn - fee : amountOut + fee;
  const price = baseAmount === 0n ? 0n : quoteAmount * BigInt(priceScale) / baseAmount;
  return {
    version: String(transaction.version),
    hash: transaction.hash,
    timestamp: transaction.timestamp,
    orderId: String(data.order_id),
    marketId: String(data.market_id),
    user: data.user,
    side: isBuy ? "buy" : "sell",
    exactOut: Boolean(data.is_exact_out),
    price: price.toString(),
    baseAmount: baseAmount.toString(),
    quoteAmount: quoteAmount.toString(),
    feeAmount: fee.toString(),
    fillCount: String(data.fill_count),
  };
}

export class ChainProjection {
  constructor(deployment, fetcher = fetch) {
    this.deployment = deployment;
    this.fetcher = fetcher;
    this.orders = new Map();
    this.trades = [];
    this.ledgerVersion = String(deployment.ledgerVersion ?? "0");
    this.nextVersion = deployment.ledgerVersion == null
      ? null
      : BigInt(deployment.ledgerVersion) + 1n;
    this.syncPromise = null;
  }

  applyTransactions(transactions) {
    const moduleAddress = normalizeAddress(this.deployment.moduleAddress);
    const marketAddress = normalizeAddress(this.deployment.market?.engineAddress);
    const marketId = String(this.deployment.market?.id ?? "0");
    const priceScale = String(this.deployment.market?.priceScale ?? "100");

    for (const transaction of transactions) {
      if (transaction.type !== "user_transaction" || !transaction.success) continue;
      for (const event of transaction.events ?? []) {
        if (event.type === ORDER_EVENT_TYPE) {
          const data = event.data ?? {};
          if (normalizeAddress(data.parent) !== moduleAddress) continue;
          if (marketAddress && normalizeAddress(data.market) !== marketAddress) continue;
          const orderId = String(data.order_id);
          const remaining = BigInt(data.remaining_size ?? 0);
          const status = statusName(data.status);
          if (!data.is_taker && remaining > 0n && !["CANCELLED", "REJECTED"].includes(status)) {
            this.orders.set(orderId, {
              orderId,
              owner: data.user,
              isBid: Boolean(data.is_bid),
              price: String(data.price),
              size: remaining.toString(),
              version: String(transaction.version),
            });
          } else {
            this.orders.delete(orderId);
          }
        }

        const eventModule = normalizeAddress(event.type?.split("::")[0]);
        if (event.type?.endsWith(SWAP_EVENT_SUFFIX) && eventModule === moduleAddress) {
          const trade = tradeFromEvent(transaction, event.data, priceScale);
          if (trade.marketId === marketId) this.trades.push(trade);
        }
      }
      this.ledgerVersion = String(transaction.version);
    }
    if (this.trades.length > 5_000) this.trades.splice(0, this.trades.length - 5_000);
  }

  async requestJson(url) {
    const response = await this.fetcher(url, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error(`Localnet REST request failed with ${response.status}`);
    return response.json();
  }

  async syncInner() {
    const ledger = await this.requestJson(this.deployment.restUrl);
    const targetVersion = BigInt(ledger.ledger_version);
    if (this.nextVersion === null) {
      this.nextVersion = targetVersion > 1_000n ? targetVersion - 1_000n : 0n;
    }

    while (this.nextVersion <= targetVersion) {
      const remaining = targetVersion - this.nextVersion + 1n;
      const limit = remaining > 100n ? 100 : Number(remaining);
      const transactions = await this.requestJson(
        `${this.deployment.restUrl}/transactions?start=${this.nextVersion}&limit=${limit}`,
      );
      if (!Array.isArray(transactions) || transactions.length === 0) break;
      this.applyTransactions(transactions);
      this.nextVersion = BigInt(transactions.at(-1).version) + 1n;
    }
    this.ledgerVersion = ledger.ledger_version;
  }

  async sync() {
    if (!this.syncPromise) {
      this.syncPromise = this.syncInner().finally(() => {
        this.syncPromise = null;
      });
    }
    await this.syncPromise;
  }

  currentSnapshot() {
    return {
      ledgerVersion: this.ledgerVersion,
      market: {
        marketId: String(this.deployment.market?.id ?? "0"),
        priceScale: String(this.deployment.market?.priceScale ?? "100"),
        lotSize: String(this.deployment.market?.lotSize ?? "10"),
        feeBps: String(this.deployment.market?.feeBps ?? "30"),
        bids: aggregateLevels(this.orders, true),
        asks: aggregateLevels(this.orders, false),
      },
      trades: [...this.trades].reverse(),
    };
  }

  async snapshot() {
    await this.sync();
    return this.currentSnapshot();
  }
}
