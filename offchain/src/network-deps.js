export const REQUIRED_MODULES = {
  "0x5": {
    order_book_types: [
      "get_order_id_value",
      "good_till_cancelled",
      "immediate_or_cancel",
      "new_order_id_type",
      "post_only",
      "single_order_type",
    ],
  },
  "0x7": {
    market_clearinghouse_order_info: ["into_inner"],
    market_types: [
      "best_ask_price",
      "best_bid_price",
      "get_order_metadata_by_client_id",
      "new_callback_result_continue_matching",
      "new_callback_result_stop_matching",
      "new_market",
      "new_market_clearinghouse_callbacks",
      "new_market_config",
      "new_place_maker_order_result",
      "new_settle_trade_result",
      "new_validation_result",
      "order_cancellation_reason_cancelled_by_user",
    ],
    order_operations: ["cancel_order_with_client_id", "try_cancel_order"],
    order_placement: ["destroy_order_match_result", "place_limit_order"],
  },
};

function inspectModule(requiredFunctions, publishedModule) {
  if (!publishedModule) {
    return { present: false, missingFunctions: [...requiredFunctions] };
  }
  const exposed = new Set(
    (publishedModule.abi?.exposed_functions ?? []).map((entry) => entry.name),
  );
  return {
    present: true,
    missingFunctions: requiredFunctions.filter((name) => !exposed.has(name)),
  };
}

export function inspectDependencyModules(publishedByAddress) {
  const addresses = Object.entries(REQUIRED_MODULES).map(([address, requirements]) => {
    const published = new Map(
      (publishedByAddress[address] ?? []).map((module) => [module.abi?.name, module]),
    );
    const modules = Object.entries(requirements).map(([name, requiredFunctions]) => ({
      name,
      ...inspectModule(requiredFunctions, published.get(name)),
    }));
    return {
      address,
      compatible: modules.every((module) => module.present && module.missingFunctions.length === 0),
      modules,
    };
  });
  return {
    compatible: addresses.every((address) => address.compatible),
    addresses,
  };
}

export async function fetchDependencyReport(endpoint, fetchImpl = fetch) {
  const baseUrl = endpoint.replace(/\/$/, "");
  const addresses = Object.keys(REQUIRED_MODULES);
  const responses = await Promise.all([
    fetchImpl(baseUrl, { headers: { accept: "application/json" } }),
    ...addresses.map((address) => fetchImpl(`${baseUrl}/accounts/${address}/modules`, {
      headers: { accept: "application/json" },
    })),
  ]);
  for (const response of responses) {
    if (!response.ok) throw new Error(`${response.status} ${response.statusText} from ${response.url}`);
  }
  const [ledger, ...moduleLists] = await Promise.all(responses.map((response) => response.json()));
  const publishedByAddress = Object.fromEntries(
    addresses.map((address, index) => [address, moduleLists[index]]),
  );
  return {
    endpoint: baseUrl,
    chainId: ledger.chain_id,
    ledgerVersion: ledger.ledger_version,
    ...inspectDependencyModules(publishedByAddress),
  };
}

export function formatDependencyReport(report, context = {}) {
  const lines = [
    "Aptos CLOB Swap dependency check",
    `REST endpoint: ${context.endpoint ?? "unknown"}`,
  ];
  if (context.chainId != null) lines.push(`Chain ID: ${context.chainId}`);
  if (context.ledgerVersion != null) lines.push(`Ledger version: ${context.ledgerVersion}`);
  lines.push("");

  for (const address of report.addresses) {
    lines.push(`${address.compatible ? "PASS" : "FAIL"} ${address.address}`);
    for (const module of address.modules) {
      if (!module.present) {
        lines.push(`  MISSING module ${module.name}`);
      } else if (module.missingFunctions.length > 0) {
        lines.push(`  INCOMPATIBLE ${module.name}: missing ${module.missingFunctions.join(", ")}`);
      } else {
        lines.push(`  OK ${module.name}`);
      }
    }
  }
  lines.push("", `Result: ${report.compatible ? "COMPATIBLE" : "INCOMPATIBLE"}`);
  return lines.join("\n");
}
