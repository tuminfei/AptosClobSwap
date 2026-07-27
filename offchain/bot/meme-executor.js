import { findEvent } from "./chain.js";
import { booleanValue, optionValue, scalarValue } from "./move-values.js";

export class MemeBotExecutor {
  constructor(config, log, chain) {
    this.config = config;
    this.meme = config.meme;
    this.log = log;
    this.chain = chain;
  }

  preflight() {
    return this.chain.preflight(
      ["meme_config", "meme_registry", "meme_launchpad", "meme_market_adapter"],
      "meme",
    );
  }

  async creationEnabled() {
    return booleanValue(await this.chain.view("meme_config", "creation_enabled"));
  }

  async launchCount() {
    return BigInt(scalarValue(await this.chain.view("meme_registry", "launch_count")));
  }

  async lifecycle(launchId) {
    const values = await this.chain.view(
      "meme_launchpad",
      "launch_identity_info",
      [String(launchId)],
    );
    return {
      version: String(values[0]),
      templateId: String(values[1]),
      launchAddress: String(values[2]),
      creator: String(values[3]),
      metadataAddress: String(values[4]),
      status: Number(values[5]),
      pauseReason: Number(values[6]),
      createdAtSecs: String(values[7]),
    };
  }

  async curve(launchId) {
    const values = await this.chain.view(
      "meme_launchpad",
      "launch_curve_info",
      [String(launchId)],
    );
    return {
      fixedSupply: String(values[0]),
      tokenReserve: String(values[1]),
      realAptReserve: String(values[2]),
      virtualAptReserve: String(values[3]),
      graduationAptThreshold: String(values[4]),
      curveFeeBps: String(values[5]),
      creatorFeeShareBps: String(values[6]),
      protocolFeeBalance: String(values[7]),
      creatorFeeBalance: String(values[8]),
    };
  }

  async marketId(launchId) {
    return optionValue(await this.chain.view(
      "meme_launchpad",
      "market_id",
      [String(launchId)],
    ));
  }

  async assetBalance(owner, metadataAddress) {
    return BigInt(scalarValue(await this.chain.viewAt(
      "0x1::primary_fungible_store::balance",
      [String(owner), String(metadataAddress)],
      ["0x1::fungible_asset::Metadata"],
    )));
  }

  async quoteBuy(launchId, aptIn) {
    const values = await this.chain.view(
      "meme_launchpad",
      "quote_buy",
      [String(launchId), String(aptIn)],
    );
    return {
      tokenOut: BigInt(values[0]),
      netAptIn: BigInt(values[1]),
      totalFee: BigInt(values[2]),
      protocolFee: BigInt(values[3]),
      creatorFee: BigInt(values[4]),
    };
  }

  async quoteSell(launchId, tokenIn) {
    const values = await this.chain.view(
      "meme_launchpad",
      "quote_sell",
      [String(launchId), String(tokenIn)],
    );
    return {
      aptOut: BigInt(values[0]),
      grossAptOut: BigInt(values[1]),
      totalFee: BigInt(values[2]),
      protocolFee: BigInt(values[3]),
      creatorFee: BigInt(values[4]),
    };
  }

  createMeme({ name, symbol }) {
    return this.chain.submit(
      this.chain.maker,
      "meme_launchpad",
      "create_meme",
      [
        this.meme.templateId.toString(),
        name,
        symbol,
        this.meme.iconUri,
        this.meme.projectUri,
      ],
    );
  }

  buy(launchId, aptIn, minimumTokenOut, deadlineSecs) {
    return this.chain.submit(
      this.chain.taker,
      "meme_launchpad",
      "buy_exact_in",
      [
        String(launchId),
        String(aptIn),
        String(minimumTokenOut),
        String(deadlineSecs),
      ],
    );
  }

  sell(launchId, tokenIn, minimumAptOut, deadlineSecs) {
    return this.chain.submit(
      this.chain.taker,
      "meme_launchpad",
      "sell_exact_in",
      [
        String(launchId),
        String(tokenIn),
        String(minimumAptOut),
        String(deadlineSecs),
      ],
    );
  }

  graduate(launchId) {
    return this.chain.submit(
      this.chain.maker,
      "meme_launchpad",
      "graduate",
      [String(launchId)],
    );
  }

  createdEvent(transaction) {
    return findEvent(transaction, "::meme_events::MemeCreated");
  }

  tradeEvent(transaction) {
    return findEvent(transaction, "::meme_events::CurveTrade");
  }

  graduatedEvent(transaction) {
    return findEvent(transaction, "::meme_events::MemeGraduated");
  }
}
