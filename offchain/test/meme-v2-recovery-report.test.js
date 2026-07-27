import assert from "node:assert/strict";
import test from "node:test";
import {
  fetchMemeV2RecoveryReport,
  formatMemeV2RecoveryReport,
} from "../src/meme-v2-recovery-report.js";

function response(body) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function fetcher({ creation = false, authorized = false, memeLedger = "990" } = {}) {
  return async (url, init = {}) => {
    if (url.endsWith("/health")) return response({ status: "ok" });
    if (url.endsWith("/v1/config")) {
      return response({ moduleAddress: "0xcafe", chainId: 42 });
    }
    if (url.includes("/v1/memes?")) {
      return response({ launchCount: "1", launches: [] });
    }
    if (url.endsWith("/v1/markets")) {
      return response({ markets: [{ id: "0" }] });
    }
    if (url.includes("/v1/dashboard")) {
      return response({ ledgerVersion: "995" });
    }
    if (url.includes("/v1/memes/0/trades")) {
      return response({ ledgerVersion: memeLedger, trades: [] });
    }
    if (init.method === "POST") {
      const name = JSON.parse(init.body).function.split("::").at(-1);
      const values = {
        creation_enabled: creation,
        controller_address: "0x777",
        launch_count: "1",
        market_count: "1",
        is_integrator_authorized: authorized,
      };
      return response([values[name]]);
    }
    return response({ chain_id: 42, ledger_version: "1000" });
  };
}

const options = {
  endpoint: "https://node.example/v1",
  appBaseUrl: "https://app.example",
  moduleAddress: "0x00cafe",
  maxLedgerLag: "20",
  expectedCreationEnabled: false,
  expectedAdapterAuthorized: false,
};

test("reconciles contained chain state and both projections", async () => {
  const report = await fetchMemeV2RecoveryReport(options, fetcher());

  assert.equal(report.compatible, true);
  assert.equal(report.controllerAddress, "0x777");
  assert.equal(report.marketProjectionLedger, "995");
  assert.equal(report.memeProjectionLedger, "990");
  assert.match(formatMemeV2RecoveryReport(report), /Result: READY/);
});

test("blocks stale projection and unexpected authorization state", async () => {
  const report = await fetchMemeV2RecoveryReport(
    options,
    fetcher({ authorized: true, memeLedger: "900" }),
  );

  assert.equal(report.compatible, false);
  assert.equal(
    report.checks.find((item) => item.name === "adapter authorization").pass,
    false,
  );
  assert.equal(
    report.checks.find((item) => item.name === "Meme projection ledger lag").pass,
    false,
  );
});

test("skips projection lag only when the corresponding chain count is zero", async () => {
  const emptyFetcher = async (url, init = {}) => {
    if (url.endsWith("/health")) return response({ status: "ok" });
    if (url.endsWith("/v1/config")) {
      return response({ moduleAddress: "0xcafe", chainId: 42 });
    }
    if (url.includes("/v1/memes?")) return response({ launchCount: "0" });
    if (url.endsWith("/v1/markets")) return response({ markets: [] });
    if (init.method === "POST") {
      const name = JSON.parse(init.body).function.split("::").at(-1);
      return response([{
        creation_enabled: false,
        controller_address: "0x777",
        launch_count: "0",
        market_count: "0",
        is_integrator_authorized: false,
      }[name]]);
    }
    return response({ chain_id: 42, ledger_version: "1000" });
  };
  const report = await fetchMemeV2RecoveryReport(options, emptyFetcher);

  assert.equal(report.compatible, true);
  assert.equal(report.checks.at(-1).skipped, true);
  assert.equal(report.checks.at(-2).skipped, true);
});
