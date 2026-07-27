const ORDER_EVENT_TYPE = "0x7::market_types::OrderEvent";
const ORDER_PLACED_EVENT_SUFFIX = "::swap_events::OrderPlaced";
const ORDER_CANCELLED_EVENT_SUFFIX = "::swap_events::OrderCancelled";
const ORDER_CANCELLED_BY_CLIENT_ID_EVENT_SUFFIX = "::swap_events::OrderCancelledByClientId";
const SWAP_EVENT_SUFFIX = "::swap_events::SwapExecuted";
const DEFAULT_HISTORY_LIMIT = 1_000n;
const INDEXER_PAGE_SIZE = 100;

function normalizeAddress(value) {
  const address = String(value ?? "").toLowerCase();
  if (!/^0x[0-9a-f]+$/.test(address)) return address;
  return `0x${address.slice(2).replace(/^0+/, "") || "0"}`;
}

function statusName(status) {
  return typeof status === "object" ? status?.__variant__ : status;
}

function optionValue(option) {
  if (option == null) return null;
  if (typeof option === "string") return option;
  const values = option.vec ?? option.value?.vec ?? option.value;
  return Array.isArray(values) && values.length > 0 ? String(values[0]) : null;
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

function tradeFromMakerFill(transaction, data, market) {
  const baseAmount = BigInt(data.size_delta ?? 0);
  const price = BigInt(data.price ?? 0);
  const quoteAmount = baseAmount * price / BigInt(market.priceScale);
  return {
    version: String(transaction.version),
    hash: transaction.hash,
    timestamp: transaction.timestamp,
    orderId: String(data.order_id),
    marketId: market.id,
    user: data.parent,
    side: data.is_bid ? "sell" : "buy",
    exactOut: false,
    price: price.toString(),
    baseAmount: baseAmount.toString(),
    quoteAmount: quoteAmount.toString(),
    feeAmount: "0",
    fillCount: "1",
  };
}

export class ChainProjection {
  constructor(deployment, fetcher = fetch, store = null) {
    this.deployment = deployment;
    this.fetcher = fetcher;
    this.store = store;
    this.ordersByMarket = new Map();
    this.tradesByMarket = new Map();
    this.ledgerVersion = String(deployment.ledgerVersion ?? "0");
    this.nextVersion = deployment.ledgerVersion == null
      ? null
      : BigInt(deployment.ledgerVersion) + 1n;
    this.lastContractVersion = BigInt(deployment.ledgerVersion ?? 0);
    this.indexerUrl = deployment.indexerUrl
      ?? (deployment.network !== "local" && /aptoslabs\.com\/v1\/?$/.test(deployment.restUrl)
        ? `${deployment.restUrl.replace(/\/$/, "")}/graphql`
        : null);
    this.hasSynced = false;
    this.syncPromise = null;
    this.hydrationPromise = null;
    this.hydrated = this.store == null;
    const configuredHistoryLimit = BigInt(deployment.historyLimit ?? DEFAULT_HISTORY_LIMIT);
    this.historyLimit = configuredHistoryLimit > 0n ? configuredHistoryLimit : DEFAULT_HISTORY_LIMIT;
    this.updateMarkets(deployment.markets ?? (deployment.market ? [deployment.market] : []));
  }

  updateMarkets(markets) {
    this.markets = markets.map((market) => ({ ...market, id: String(market.id ?? market.marketId) }));
    for (const market of this.markets) {
      if (!this.ordersByMarket.has(market.id)) this.ordersByMarket.set(market.id, new Map());
      if (!this.tradesByMarket.has(market.id)) this.tradesByMarket.set(market.id, []);
    }
  }

  persistenceSnapshot() {
    return {
      ledgerVersion: this.ledgerVersion,
      nextVersion: this.nextVersion?.toString() ?? null,
      lastContractVersion: this.lastContractVersion.toString(),
      hasSynced: this.hasSynced,
      ordersByMarket: [...this.ordersByMarket.entries()]
        .map(([marketId, orders]) => [marketId, [...orders.entries()]]),
      tradesByMarket: [...this.tradesByMarket.entries()],
    };
  }

  restore(snapshot) {
    this.ledgerVersion = String(snapshot.ledgerVersion);
    this.nextVersion = snapshot.nextVersion == null
      ? null
      : BigInt(snapshot.nextVersion);
    this.lastContractVersion = BigInt(snapshot.lastContractVersion);
    this.hasSynced = Boolean(snapshot.hasSynced);
    this.ordersByMarket = new Map(
      (snapshot.ordersByMarket ?? [])
        .map(([marketId, orders]) => [marketId, new Map(orders)]),
    );
    this.tradesByMarket = new Map(snapshot.tradesByMarket ?? []);
    this.updateMarkets(this.markets);
  }

  async hydrate() {
    if (this.hydrated) return;
    if (!this.hydrationPromise) {
      this.hydrationPromise = Promise.resolve(this.store.load())
        .then((snapshot) => {
          if (snapshot) this.restore(snapshot);
          this.hydrated = true;
        })
        .finally(() => {
          this.hydrationPromise = null;
        });
    }
    await this.hydrationPromise;
  }

  async persist() {
    if (this.store) await this.store.save(this.persistenceSnapshot());
  }

  applyTransactions(transactions) {
    const moduleAddress = normalizeAddress(this.deployment.moduleAddress);
    const marketByAddress = new Map(this.markets.map((market) => [normalizeAddress(market.engineAddress), market]));
    const marketById = new Map(this.markets.map((market) => [market.id, market]));

    for (const transaction of transactions) {
      if (transaction.type !== "user_transaction" || !transaction.success) continue;
      const hasSwapEvent = (transaction.events ?? []).some((event) => {
        const eventModule = normalizeAddress(event.type?.split("::")[0]);
        return eventModule === moduleAddress && event.type?.endsWith(SWAP_EVENT_SUFFIX);
      });
      for (const event of transaction.events ?? []) {
        if (event.type === ORDER_EVENT_TYPE) {
          const data = event.data ?? {};
          const market = marketByAddress.get(normalizeAddress(data.market));
          if (!market) continue;
          const orders = this.ordersByMarket.get(market.id);
          const orderId = String(data.order_id);
          const remaining = BigInt(data.remaining_size ?? 0);
          const status = statusName(data.status);
          if (!data.is_taker && remaining > 0n && !["CANCELLED", "REJECTED"].includes(status)) {
            orders.set(orderId, {
              ...orders.get(orderId),
              orderId,
              owner: data.user,
              isBid: Boolean(data.is_bid),
              price: String(data.price),
              size: remaining.toString(),
              version: String(transaction.version),
            });
          } else {
            orders.delete(orderId);
          }
          if (
            !hasSwapEvent
            && !data.is_taker
            && status === "FILLED"
            && BigInt(data.size_delta ?? 0) > 0n
          ) {
            this.tradesByMarket.get(market.id).push(tradeFromMakerFill(transaction, data, market));
          }
        }

        const eventModule = normalizeAddress(event.type?.split("::")[0]);
        if (eventModule === moduleAddress && event.type?.endsWith(ORDER_PLACED_EVENT_SUFFIX)) {
          const data = event.data ?? {};
          const marketId = String(data.market_id);
          const orders = this.ordersByMarket.get(marketId);
          const orderId = String(data.order_id);
          const remaining = BigInt(data.remaining_size ?? 0);
          if (orders && !data.cancelled && remaining > 0n) {
            orders.set(orderId, {
              ...orders.get(orderId),
              orderId,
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
          } else {
            orders?.delete(orderId);
          }
        }
        if (eventModule === moduleAddress && event.type?.endsWith(ORDER_CANCELLED_EVENT_SUFFIX)) {
          this.ordersByMarket.get(String(event.data?.market_id))?.delete(String(event.data?.order_id));
        }
        if (eventModule === moduleAddress && event.type?.endsWith(ORDER_CANCELLED_BY_CLIENT_ID_EVENT_SUFFIX)) {
          const orders = this.ordersByMarket.get(String(event.data?.market_id));
          const owner = normalizeAddress(event.data?.owner);
          const clientOrderId = String(event.data?.client_order_id);
          for (const [orderId, order] of orders ?? []) {
            if (normalizeAddress(order.owner) === owner && order.clientOrderId === clientOrderId) {
              orders.delete(orderId);
            }
          }
        }
        if (event.type?.endsWith(SWAP_EVENT_SUFFIX) && eventModule === moduleAddress) {
          const marketId = String(event.data?.market_id);
          const market = marketById.get(marketId);
          if (market) this.tradesByMarket.get(marketId).push(
            tradeFromEvent(transaction, event.data, market.priceScale),
          );
        }
      }
      this.ledgerVersion = String(transaction.version);
    }
    for (const trades of this.tradesByMarket.values()) {
      if (trades.length > 5_000) trades.splice(0, trades.length - 5_000);
    }
  }

  async requestJson(url) {
    const headers = this.deployment.apiKey
      ? { authorization: `Bearer ${this.deployment.apiKey}` }
      : undefined;
    const response = await this.fetcher(url, {
      headers,
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`Aptos REST request failed with ${response.status}`);
    return response.json();
  }

  async requestIndexer(query, variables) {
    const headers = { "content-type": "application/json" };
    if (this.deployment.apiKey) headers.authorization = `Bearer ${this.deployment.apiKey}`;
    const response = await this.fetcher(this.indexerUrl, {
      method: "POST",
      headers,
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`Aptos Indexer request failed with ${response.status}`);
    const body = await response.json();
    if (body.errors?.length) throw new Error(body.errors[0].message ?? "Aptos Indexer query failed");
    return body.data;
  }

  async syncFromIndexer(targetVersion) {
    const query = `query ContractTransactions($address: String!, $after: bigint!) {
      user_transactions(
        where: {
          entry_function_contract_address: { _eq: $address }
          version: { _gt: $after }
        }
        order_by: { version: asc }
        limit: ${INDEXER_PAGE_SIZE}
      ) {
        version
      }
    }`;
    while (true) {
      const data = await this.requestIndexer(query, {
        address: this.deployment.moduleAddress,
        after: this.lastContractVersion.toString(),
      });
      const versions = (data.user_transactions ?? []).map((transaction) => String(transaction.version));
      if (versions.length === 0) break;
      const transactions = await Promise.all(versions.map((version) =>
        this.requestJson(`${this.deployment.restUrl}/transactions/by_version/${version}`),
      ));
      transactions.sort((left, right) => BigInt(left.version) < BigInt(right.version) ? -1 : 1);
      this.applyTransactions(transactions);
      this.lastContractVersion = BigInt(versions.at(-1));
      await this.persist();
      if (versions.length < INDEXER_PAGE_SIZE) break;
    }
    this.ledgerVersion = String(targetVersion);
    this.hasSynced = true;
    await this.persist();
  }

  async syncFromLedger(targetVersion) {
    const historyStart = targetVersion >= this.historyLimit
      ? targetVersion - this.historyLimit + 1n
      : 0n;
    if (this.nextVersion === null) {
      this.nextVersion = historyStart;
    } else if (!this.hasSynced && this.nextVersion < historyStart) {
      this.nextVersion = historyStart;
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
      await this.persist();
    }
    this.ledgerVersion = targetVersion.toString();
    this.hasSynced = true;
    await this.persist();
  }

  async syncInner() {
    await this.hydrate();
    const ledger = await this.requestJson(this.deployment.restUrl);
    const targetVersion = BigInt(ledger.ledger_version);
    if (
      this.hasSynced
      && (
        targetVersion < BigInt(this.ledgerVersion)
        || targetVersion < this.lastContractVersion
      )
    ) {
      throw new Error(
        "Aptos ledger is older than the persisted CLOB checkpoint; rebuild the SQLite projection after a network reset",
      );
    }
    if (this.markets.length === 0) {
      this.nextVersion = targetVersion + 1n;
      this.ledgerVersion = ledger.ledger_version;
      this.hasSynced = true;
      await this.persist();
      return;
    }
    if (this.indexerUrl) {
      await this.syncFromIndexer(targetVersion);
      return;
    }
    await this.syncFromLedger(targetVersion);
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
    const markets = {};
    const trades = {};
    const openOrders = {};
    for (const config of this.markets) {
      const marketId = config.id;
      const orders = this.ordersByMarket.get(marketId) ?? new Map();
      markets[marketId] = {
        ...config,
        marketId,
        priceScale: String(config.priceScale ?? "100"),
        lotSize: String(config.lotSize ?? "1"),
        feeBps: String(config.feeBps ?? "30"),
        bids: aggregateLevels(orders, true),
        asks: aggregateLevels(orders, false),
      };
      trades[marketId] = [...(this.tradesByMarket.get(marketId) ?? [])].reverse();
      openOrders[marketId] = [...orders.values()]
        .map((order) => ({ ...order }))
        .sort((left, right) => BigInt(left.version) > BigInt(right.version) ? -1 : 1);
    }
    const firstMarket = markets[this.markets[0]?.id];
    return {
      ledgerVersion: this.ledgerVersion,
      market: firstMarket,
      markets,
      trades,
      orders: openOrders,
    };
  }

  async snapshot(maxWaitMs = 0) {
    if (maxWaitMs > 0) {
      let timer;
      await Promise.race([
        this.sync().catch(() => {}),
        new Promise((resolve) => {
          timer = setTimeout(resolve, maxWaitMs);
          timer.unref?.();
        }),
      ]);
      clearTimeout(timer);
    } else {
      await this.sync();
    }
    return this.currentSnapshot();
  }
}
