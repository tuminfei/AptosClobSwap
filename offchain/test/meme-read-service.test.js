import assert from "node:assert/strict";
import test from "node:test";
import {
  graduationProgress,
  MemeReadError,
  MemeReadService,
  moveOptionValue,
} from "../src/meme-read-service.js";

function serviceFixture({ projection = null } = {}) {
  const calls = [];
  const view = async (moduleName, functionName, args = []) => {
    calls.push({ moduleName, functionName, args });
    if (functionName === "launch_count") return ["2"];
    const id = String(args[0]);
    if (functionName === "launch_identity_info") {
      return ["2", "0", `0x1${id}`, `0xc${id}`, `0xa${id}`, id === "1" ? "4" : "1", "0", "100"];
    }
    if (functionName === "launch_curve_info") {
      return ["1000000", "750000", id === "1" ? "500000" : "250000", "50000", "500000", "100", "2000", "80", "20"];
    }
    if (functionName === "market_id") return [id === "1" ? { vec: ["7"] } : { vec: [] }];
    if (functionName === "graduation_info") return ["7", "123", "500000", "400000", "8", true];
    if (functionName === "quote_buy") return ["165275", "9900", "100", "80", "20"];
    if (functionName === "quote_sell") return ["9000", "9090", "90", "72", "18"];
    if (functionName === "template_info") {
      return [true, "100000000000000", "8", "50000000", "500000000", "100", "2000"];
    }
    if (functionName === "graduation_template_info") {
      return ["100000000", "100000000", "100", "1000", "30", "8000", "100", "4"];
    }
    throw new Error(`unexpected view ${moduleName}::${functionName}`);
  };
  const service = new MemeReadService({
    view,
    projection,
    loadMetadata: async (address) => ({
      name: `Token ${address}`,
      symbol: address === "0xa1" ? "ONE" : "ZERO",
      decimals: 8,
      iconUri: "https://example.com/icon.png",
      projectUri: "https://example.com",
    }),
  });
  return { service, calls };
}

test("decodes Move options and computes integer graduation progress", () => {
  assert.equal(moveOptionValue([{ vec: ["7"] }]), "7");
  assert.equal(moveOptionValue([{ vec: [] }]), null);
  assert.deepEqual(graduationProgress("250000", "500000", "1"), {
    realAptReserve: "250000",
    graduationAptThreshold: "500000",
    remainingApt: "250000",
    progressBps: "5000",
    graduated: false,
  });
});

test("loads newest launches with named lifecycle and CLOB graduation fields", async () => {
  const { service } = serviceFixture();
  const result = await service.list({ limit: 2 });

  assert.equal(result.launchCount, "2");
  assert.deepEqual(result.launches.map(({ launchId }) => launchId), ["1", "0"]);
  assert.equal(result.launches[0].status, "clob_active");
  assert.equal(result.launches[0].launchAddress, "0x11");
  assert.equal(result.launches[0].marketId, "7");
  assert.equal(result.launches[0].graduation.initialOrderCount, "8");
  assert.equal(result.launches[0].progress.progressBps, "10000");
});

test("wraps on-chain curve quote tuples without floating point conversion", async () => {
  const { service } = serviceFixture();
  const buy = await service.quote("0", "buy", "10000");
  const sell = await service.quote("0", "sell", "10000");

  assert.equal(buy.amountOut, "165275");
  assert.equal(buy.netAmountIn, "9900");
  assert.equal(buy.grossAmountOut, null);
  assert.equal(sell.amountOut, "9000");
  assert.equal(sell.grossAmountOut, "9090");
  assert.equal(sell.netAmountIn, null);
});

test("loads the governed curve and CLOB graduation template", async () => {
  const { service } = serviceFixture();
  const template = await service.template("0");

  assert.deepEqual(template, {
    templateId: "0",
    enabled: true,
    fixedSupply: "100000000000000",
    decimals: 8,
    virtualAptReserve: "50000000",
    graduationAptThreshold: "500000000",
    curveFeeBps: "100",
    creatorFeeShareBps: "2000",
    graduation: {
      priceScale: "100000000",
      sizeScale: "100000000",
      tickSize: "100",
      lotSize: "1000",
      takerFeeBps: "30",
      liquidityBps: "8000",
      orderStepBps: "100",
      orderCountPerSide: "4",
    },
  });
});

test("serves curve candles and market statistics from projected trades", async () => {
  const timestamp = Date.now() * 1_000;
  const projection = {
    snapshot: async () => ({
      ledgerVersion: "91",
      trades: {
        "0": [{
          version: "90",
          eventIndex: 0,
          timestamp: String(timestamp),
          trader: "0xb0b",
          side: "buy",
          amountIn: "100000000",
          amountOut: "10000000000",
        }],
      },
    }),
  };
  const { service, calls } = serviceFixture({ projection });

  const candles = await service.candles("0", "5m", 20);
  const stats = await service.marketStats("0");

  assert.equal(candles.ledgerVersion, "91");
  assert.equal(candles.priceDecimals, 8);
  assert.equal(candles.candles.length, 1);
  assert.equal(candles.candles[0].close, "1000000");
  assert.equal(stats.ledgerVersion, "91");
  assert.equal(stats.currentPriceOctas, "1000000");
  assert.equal(stats.periods["24h"].tradeCount, 1);
  assert.equal(stats.allTime.traderCount, 1);
  assert.equal(calls.filter(({ functionName }) => functionName === "launch_count").length, 1);
  assert.equal(calls.filter(({ functionName }) => functionName === "launch_identity_info").length, 1);
});

test("rejects missing launches and malformed quote inputs", async () => {
  const { service } = serviceFixture();
  await assert.rejects(() => service.getLaunch("2"), (error) =>
    error instanceof MemeReadError && error.code === "MEME_NOT_FOUND");
  await assert.rejects(() => service.quote("0", "hold", "1"), /side must be buy or sell/);
  await assert.rejects(() => service.quote("0", "buy", "0"), /greater than zero/);
  await assert.rejects(() => service.candles("0", "2h", 10), (error) =>
    error instanceof MemeReadError && error.code === "INVALID_ARGUMENT");
  await assert.rejects(() => service.candles("0", "5m", 0), /between 1 and 500/);
});
