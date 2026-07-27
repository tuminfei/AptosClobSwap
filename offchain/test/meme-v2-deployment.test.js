import assert from "node:assert/strict";
import test from "node:test";
import {
  fetchMemeV2DeploymentReport,
  formatMemeV2DeploymentReport,
  MEME_V2_REQUIRED_MODULES,
} from "../src/meme-v2-deployment.js";

function publishedModules(requirements, missing = {}) {
  return Object.entries(requirements).map(([name, functions]) => ({
    abi: {
      name,
      exposed_functions: functions
        .filter((functionName) => functionName !== missing[name])
        .map((functionName) => ({ name: functionName })),
    },
  }));
}

function response(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function mockFetch({
  adapterInitialized = true,
  booleansAsStrings = false,
  creationEnabled = false,
  missingClobFunction,
} = {}) {
  return async (url, init = {}) => {
    if (!init.method && url.endsWith("/accounts/0xc10b/modules")) {
      return response(publishedModules(
        MEME_V2_REQUIRED_MODULES,
        missingClobFunction
          ? { meme_market_adapter: missingClobFunction }
          : {},
      ));
    }
    if (!init.method) {
      return response({ chain_id: 241, ledger_version: "1234" });
    }
    const payload = JSON.parse(init.body);
    const functionName = payload.function.split("::").at(-1);
    if (functionName === "template_info") {
      return response([
        true, "1000000", "8", "50000", "500000", "100", "2000",
      ]);
    }
    if (functionName === "graduation_template_info") {
      return response([
        "100000000", "100000000", "10", "100", "30", "8000", "100", "4",
      ]);
    }
    const values = {
      initialized:
        payload.function.includes("meme_market_adapter")
          ? adapterInitialized
          : true,
      templates_initialized: true,
      graduation_templates_initialized: true,
      controller_address: "0x0000777",
      is_integrator_authorized: true,
      creation_enabled: creationEnabled,
      template_exists: true,
      template_enabled: true,
      graduation_template_exists: true,
    };
    const value = values[functionName];
    return response([
      booleansAsStrings && typeof value === "boolean" ? String(value) : value,
    ]);
  };
}

const readyOptions = {
  endpoint: "http://127.0.0.1:8080/v1",
  moduleAddress: "0x00c10b",
  expectedChainId: 241,
  templateId: "7",
};

test("passes only when ABI, initialization, authorization, template, and switch match", async () => {
  const report = await fetchMemeV2DeploymentReport(
    readyOptions,
    mockFetch(),
  );
  assert.equal(report.compatible, true);
  assert.equal(report.controllerAddress, "0x777");
  assert.equal(report.checks.length, 10);
  assert.match(formatMemeV2DeploymentReport(report), /Result: READY/);
});

test("blocks before state views when the adapter ABI is incomplete", async () => {
  const report = await fetchMemeV2DeploymentReport(
    readyOptions,
    mockFetch({ missingClobFunction: "initialize_adapter" }),
  );
  assert.equal(report.compatible, false);
  assert.equal(report.checks.length, 0);
  assert.match(
    formatMemeV2DeploymentReport(report),
    /missing initialize_adapter/,
  );
});

test("blocks creation enabled before the explicit enable phase", async () => {
  const report = await fetchMemeV2DeploymentReport(
    readyOptions,
    mockFetch({ creationEnabled: true }),
  );
  assert.equal(report.compatible, false);
  assert.equal(
    report.checks.find((check) => check.name === "creation switch").pass,
    false,
  );
});

test("accepts creation enabled only when explicitly expected", async () => {
  const report = await fetchMemeV2DeploymentReport(
    { ...readyOptions, expectedCreationEnabled: true },
    mockFetch({ creationEnabled: true }),
  );
  assert.equal(report.compatible, true);
});

test("accepts Aptos REST boolean values encoded as strings", async () => {
  const report = await fetchMemeV2DeploymentReport(
    readyOptions,
    mockFetch({ booleansAsStrings: true }),
  );
  assert.equal(report.compatible, true);
});

test("compares every configured template value with on-chain views", async () => {
  const expectedTemplate = {
    launch: {
      enabled: true,
      fixedSupply: "1000000",
      decimals: "8",
      virtualAptReserve: "50000",
      graduationAptThreshold: "500000",
      curveFeeBps: "100",
      creatorFeeShareBps: "2000",
    },
    graduation: {
      priceScale: "100000000",
      sizeScale: "100000000",
      tickSize: "10",
      lotSize: "100",
      takerFeeBps: "30",
      liquidityBps: "8000",
      orderStepBps: "100",
      orderCountPerSide: "4",
    },
  };
  const report = await fetchMemeV2DeploymentReport(
    { ...readyOptions, expectedTemplate },
    mockFetch(),
  );
  assert.equal(report.compatible, true);
  assert.equal(report.checks.length, 12);

  expectedTemplate.launch.graduationAptThreshold = "500001";
  const mismatch = await fetchMemeV2DeploymentReport(
    { ...readyOptions, expectedTemplate },
    mockFetch(),
  );
  assert.equal(mismatch.compatible, false);
  assert.equal(
    mismatch.checks.find((check) =>
      check.name.includes("launch template 7 parameters")).pass,
    false,
  );
});

test("blocks a Controller Object address mismatch", async () => {
  const report = await fetchMemeV2DeploymentReport(
    { ...readyOptions, expectedControllerAddress: "0x778" },
    mockFetch(),
  );
  assert.equal(report.compatible, false);
  assert.deepEqual(
    report.checks.find((check) => check.name === "controller address"),
    {
      name: "controller address",
      actual: "0x777",
      expected: "0x778",
      pass: false,
    },
  );
});

test("rejects legacy CLOB and Meme addresses that do not match", async () => {
  await assert.rejects(
    () => fetchMemeV2DeploymentReport(
      {
        ...readyOptions,
        clobAddress: "0xc10b",
        memeAddress: "0xaaaa",
      },
      mockFetch(),
    ),
    /Meme address must equal/,
  );
});
