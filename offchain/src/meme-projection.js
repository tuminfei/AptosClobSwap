const MEME_CREATED_SUFFIX = "::meme_events::MemeCreated";
const CURVE_TRADE_SUFFIX = "::meme_events::CurveTrade";
const STATUS_CHANGED_SUFFIX = "::meme_events::LaunchStatusChanged";
const GRADUATION_STARTED_SUFFIX = "::meme_events::GraduationStarted";
const MEME_GRADUATED_SUFFIX = "::meme_events::MemeGraduated";
const CREATOR_FEE_CLAIMED_SUFFIX = "::meme_events::CreatorFeeClaimed";
const PROTOCOL_FEE_CLAIMED_SUFFIX = "::meme_events::ProtocolFeeClaimed";
const DEFAULT_HISTORY_LIMIT = 10_000n;
const INDEXER_PAGE_SIZE = 100;

function normalizeAddress(value) {
  const address = String(value ?? "").toLowerCase();
  if (!/^0x[0-9a-f]+$/.test(address)) return address;
  return `0x${address.slice(2).replace(/^0+/, "") || "0"}`;
}

function compareCursor(left, right) {
  if (!right) return 1;
  const versionDelta = BigInt(left.version) - BigInt(right.version);
  if (versionDelta !== 0n) return versionDelta > 0n ? 1 : -1;
  return left.eventIndex - right.eventIndex;
}

function orderedTransactions(transactions) {
  return [...transactions].sort((left, right) => {
    const leftVersion = BigInt(left.version ?? 0);
    const rightVersion = BigInt(right.version ?? 0);
    if (leftVersion === rightVersion) return 0;
    return leftVersion < rightVersion ? -1 : 1;
  });
}

function newLaunch(launchId) {
  return {
    launchId,
    launchAddress: null,
    metadataAddress: null,
    creator: null,
    name: null,
    symbol: null,
    fixedSupply: null,
    virtualAptReserve: null,
    graduationAptThreshold: null,
    statusCode: null,
    curveTokenReserve: null,
    realAptReserve: null,
    marketId: null,
    createdVersion: null,
    createdTimestamp: null,
    lastUpdateVersion: null,
    _stateCursor: null,
  };
}

export class MemeProjection {
  constructor(deployment, fetcher = fetch, store = null) {
    this.deployment = deployment;
    this.fetcher = fetcher;
    this.store = store;
    this.indexerUrl = deployment.indexerUrl
      ?? (deployment.network !== "local" && /aptoslabs\.com\/v1\/?$/.test(deployment.restUrl)
        ? `${deployment.restUrl.replace(/\/$/, "")}/graphql`
        : null);
    const configuredLimit = BigInt(deployment.memeHistoryLimit ?? DEFAULT_HISTORY_LIMIT);
    this.historyLimit = configuredLimit > 0n ? configuredLimit : DEFAULT_HISTORY_LIMIT;
    this.syncPromise = null;
    this.hydrationPromise = null;
    this.reset();
  }

  reset() {
    const deploymentVersion = BigInt(this.deployment.ledgerVersion ?? 0);
    this.launches = new Map();
    this.tradesByLaunch = new Map();
    this.processedEvents = new Set();
    this.ledgerVersion = deploymentVersion.toString();
    this.nextVersion = this.deployment.ledgerVersion == null ? null : deploymentVersion + 1n;
    this.lastContractVersion = deploymentVersion;
    this.hasSynced = false;
    this.hydrated = this.store == null;
  }

  persistenceSnapshot() {
    return {
      ledgerVersion: this.ledgerVersion,
      nextVersion: this.nextVersion?.toString() ?? null,
      lastContractVersion: this.lastContractVersion.toString(),
      hasSynced: this.hasSynced,
      launches: [...this.launches.entries()],
      tradesByLaunch: [...this.tradesByLaunch.entries()],
      processedEvents: [...this.processedEvents],
    };
  }

  restore(snapshot) {
    this.ledgerVersion = String(snapshot.ledgerVersion);
    this.nextVersion = snapshot.nextVersion == null
      ? null
      : BigInt(snapshot.nextVersion);
    this.lastContractVersion = BigInt(snapshot.lastContractVersion);
    this.hasSynced = Boolean(snapshot.hasSynced);
    this.launches = new Map(snapshot.launches ?? []);
    this.tradesByLaunch = new Map(snapshot.tradesByLaunch ?? []);
    this.processedEvents = new Set(snapshot.processedEvents ?? []);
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

  pruneProcessedEvents(beforeVersion) {
    const boundary = BigInt(beforeVersion);
    for (const eventKey of this.processedEvents) {
      const separator = eventKey.indexOf(":");
      if (separator > 0 && BigInt(eventKey.slice(0, separator)) < boundary) {
        this.processedEvents.delete(eventKey);
      }
    }
  }

  ensureLaunch(launchId) {
    if (!this.launches.has(launchId)) this.launches.set(launchId, newLaunch(launchId));
    if (!this.tradesByLaunch.has(launchId)) this.tradesByLaunch.set(launchId, []);
    return this.launches.get(launchId);
  }

  applyState(launch, cursor, updates) {
    if (compareCursor(cursor, launch._stateCursor) < 0) return;
    Object.assign(launch, updates);
    launch._stateCursor = cursor;
    launch.lastUpdateVersion = cursor.version;
  }

  applyTransactions(transactions) {
    const moduleAddress = normalizeAddress(this.deployment.moduleAddress);
    for (const transaction of orderedTransactions(transactions)) {
      if (transaction.type !== "user_transaction" || !transaction.success) continue;
      const events = transaction.events ?? [];
      for (let eventIndex = 0; eventIndex < events.length; eventIndex += 1) {
        const event = events[eventIndex];
        if (normalizeAddress(event.type?.split("::")[0]) !== moduleAddress) continue;
        const data = event.data ?? {};
        if (data.launch_id == null) continue;

        const eventKey = `${transaction.version}:${eventIndex}`;
        if (this.processedEvents.has(eventKey)) continue;
        this.processedEvents.add(eventKey);

        const launchId = String(data.launch_id);
        const launch = this.ensureLaunch(launchId);
        const cursor = { version: String(transaction.version), eventIndex };

        if (event.type.endsWith(MEME_CREATED_SUFFIX)) {
          launch.launchAddress ??= data.launch_address;
          launch.metadataAddress ??= data.metadata;
          launch.creator ??= data.creator;
          launch.name ??= data.name;
          launch.symbol ??= data.symbol;
          launch.fixedSupply ??= String(data.fixed_supply);
          launch.virtualAptReserve ??= String(data.virtual_apt_reserve);
          launch.graduationAptThreshold ??= String(data.graduation_apt_threshold);
          launch.createdVersion ??= String(transaction.version);
          launch.createdTimestamp ??= transaction.timestamp ?? null;
          this.applyState(launch, cursor, {
            statusCode: "0",
            curveTokenReserve: String(data.fixed_supply),
            realAptReserve: "0",
          });
        } else if (event.type.endsWith(CURVE_TRADE_SUFFIX)) {
          const isBuy = Boolean(data.is_buy);
          const trade = {
            version: String(transaction.version),
            eventIndex,
            hash: transaction.hash ?? null,
            timestamp: transaction.timestamp ?? null,
            launchId,
            metadataAddress: data.metadata,
            trader: data.trader,
            side: isBuy ? "buy" : "sell",
            inputAsset: isBuy ? "APT" : "MEME",
            outputAsset: isBuy ? "MEME" : "APT",
            amountIn: String(data.amount_in),
            amountOut: String(data.amount_out),
            feeAmount: String(data.fee_amount),
            tokenReserveAfter: String(data.token_reserve_after),
            realAptReserveAfter: String(data.real_apt_reserve_after),
            virtualAptReserve: String(data.virtual_apt_reserve),
          };
          this.tradesByLaunch.get(launchId).push(trade);
          this.applyState(launch, cursor, {
            curveTokenReserve: trade.tokenReserveAfter,
            realAptReserve: trade.realAptReserveAfter,
            virtualAptReserve: trade.virtualAptReserve,
          });
        } else if (event.type.endsWith(STATUS_CHANGED_SUFFIX)) {
          this.applyState(launch, cursor, {
            statusCode: String(data.new_status),
          });
        } else if (event.type.endsWith(GRADUATION_STARTED_SUFFIX)) {
          this.applyState(launch, cursor, {
            statusCode: "3",
            realAptReserve: String(data.real_apt_reserve),
            curveTokenReserve: String(data.token_reserve),
          });
        } else if (event.type.endsWith(MEME_GRADUATED_SUFFIX)) {
          this.applyState(launch, cursor, {
            statusCode: "4",
            marketId: String(data.market_id),
            anchorPrice: String(data.anchor_price),
            aptLiquidity: String(data.apt_liquidity),
            tokenLiquidity: String(data.token_liquidity),
            bidOrderCount: String(data.bid_order_count),
            askOrderCount: String(data.ask_order_count),
          });
        } else if (event.type.endsWith(CREATOR_FEE_CLAIMED_SUFFIX)) {
          launch.lastCreatorFeeClaim = {
            version: cursor.version,
            creator: data.creator,
            amount: String(data.amount),
          };
        } else if (event.type.endsWith(PROTOCOL_FEE_CLAIMED_SUFFIX)) {
          launch.lastProtocolFeeClaim = {
            version: cursor.version,
            recipient: data.recipient,
            amount: String(data.amount),
            admin: data.admin,
          };
        }
      }
      this.ledgerVersion = String(transaction.version);
    }

    for (const trades of this.tradesByLaunch.values()) {
      trades.sort((left, right) => {
        const versionDelta = BigInt(right.version) - BigInt(left.version);
        return versionDelta === 0n ? right.eventIndex - left.eventIndex : versionDelta > 0n ? 1 : -1;
      });
      if (trades.length > 5_000) trades.splice(5_000);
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
    const query = `query MemeTransactions($address: String!, $after: bigint!) {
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
      const versions = (data.user_transactions ?? []).map(({ version }) => String(version));
      if (versions.length === 0) break;
      const transactions = await Promise.all(versions.map((version) =>
        this.requestJson(`${this.deployment.restUrl}/transactions/by_version/${version}`),
      ));
      this.applyTransactions(transactions);
      this.lastContractVersion = BigInt(versions.at(-1));
      this.pruneProcessedEvents(this.lastContractVersion + 1n);
      await this.persist();
      if (versions.length < INDEXER_PAGE_SIZE) break;
    }
    this.ledgerVersion = targetVersion.toString();
    this.hasSynced = true;
    this.pruneProcessedEvents(this.lastContractVersion + 1n);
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
      this.pruneProcessedEvents(this.nextVersion);
      await this.persist();
    }
    this.ledgerVersion = targetVersion.toString();
    this.hasSynced = true;
    if (this.nextVersion !== null) this.pruneProcessedEvents(this.nextVersion);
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
        "Aptos ledger is older than the persisted Meme checkpoint; rebuild the SQLite projection after a network reset",
      );
    }
    if (this.indexerUrl) {
      await this.syncFromIndexer(targetVersion);
    } else {
      await this.syncFromLedger(targetVersion);
    }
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
    const launches = [...this.launches.values()]
      .map(({ _stateCursor, ...launch }) => ({ ...launch }))
      .sort((left, right) => BigInt(left.launchId) > BigInt(right.launchId) ? -1 : 1);
    const trades = Object.fromEntries(
      [...this.tradesByLaunch.entries()].map(([launchId, values]) => [
        launchId,
        values.map((trade) => ({ ...trade })),
      ]),
    );
    return { ledgerVersion: this.ledgerVersion, launches, trades };
  }

  async snapshot() {
    await this.sync();
    return this.currentSnapshot();
  }
}
