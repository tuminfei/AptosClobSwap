export const MEME_V2_REQUIRED_MODULES = {
  meme_market_adapter: [
    "initialize_adapter",
    "set_integrator",
    "initialized",
    "is_integrator_authorized",
    "create_and_initialize_market",
    "deposit_graduation_liquidity",
  ],
  meme_config: [
    "initialize_templates",
    "initialize_graduation_templates",
    "set_creation_enabled",
    "set_template",
    "set_graduation_template",
    "initialized",
    "templates_initialized",
    "graduation_templates_initialized",
    "creation_enabled",
    "controller_address",
    "template_exists",
    "template_enabled",
    "graduation_template_exists",
    "template_info",
    "graduation_template_info",
  ],
  meme_registry: [
    "initialize_registry",
    "initialized",
    "launch_count",
    "launch_address",
    "metadata_address",
    "metadata_addresses",
    "creator",
  ],
  meme_launchpad: [
    "create_meme",
    "buy_exact_in",
    "buy_exact_in_and_graduate",
    "sell_exact_in",
    "graduate",
    "set_buy_paused",
    "set_emergency_paused",
    "claim_creator_fee",
    "claim_protocol_fee",
    "launch_identity_info",
    "launch_curve_info",
    "market_id",
    "graduation_info",
    "quote_buy",
    "quote_sell",
  ],
};

export function normalizeAddress(address) {
  if (typeof address !== "string" || !/^0x[0-9a-fA-F]+$/.test(address)) {
    throw new Error(`Invalid Aptos address: ${address}`);
  }
  const digits = address.slice(2).replace(/^0+/, "").toLowerCase();
  return `0x${digits || "0"}`;
}

function inspectModules(required, publishedModules) {
  const published = new Map(
    publishedModules.map((module) => [module.abi?.name, module]),
  );
  return Object.entries(required).map(([name, requiredFunctions]) => {
    const module = published.get(name);
    const exposed = new Set(
      (module?.abi?.exposed_functions ?? []).map((entry) => entry.name),
    );
    return {
      name,
      present: Boolean(module),
      missingFunctions: requiredFunctions.filter((name) => !exposed.has(name)),
    };
  });
}

export function inspectMemeV2Modules(publishedModules) {
  const modules = inspectModules(MEME_V2_REQUIRED_MODULES, publishedModules);
  const packageReport = {
    package: "aptos-clob-swap",
    modules,
    compatible: modules.every(
      (module) => module.present && module.missingFunctions.length === 0,
    ),
  };
  return {
    compatible: packageReport.compatible,
    packages: [packageReport],
  };
}

async function fetchJson(fetchImpl, url, init) {
  const response = await fetchImpl(url, init);
  if (!response.ok) {
    throw new Error(`${response.status} ${response.statusText} from ${url}`);
  }
  return response.json();
}

async function viewValues(fetchImpl, endpoint, functionId, arguments_ = []) {
  return fetchJson(fetchImpl, `${endpoint}/view`, {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      function: functionId,
      type_arguments: [],
      arguments: arguments_,
    }),
  });
}

async function view(fetchImpl, endpoint, functionId, arguments_ = []) {
  const result = await viewValues(fetchImpl, endpoint, functionId, arguments_);
  return result[0];
}

function stateCheck(name, actual, expected = true) {
  return { name, actual, expected, pass: actual === expected };
}

function moveBoolean(value, name) {
  if (value === true || value === "true") return true;
  if (value === false || value === "false") return false;
  throw new Error(`Invalid boolean returned by ${name}: ${value}`);
}

export async function fetchMemeV2DeploymentReport(options, fetchImpl = fetch) {
  const endpoint = options.endpoint.replace(/\/$/, "");
  const moduleAddress = normalizeAddress(
    options.moduleAddress ?? options.clobAddress ?? options.memeAddress,
  );
  if (
    options.clobAddress != null
    && normalizeAddress(options.clobAddress) !== moduleAddress
  ) {
    throw new Error("CLOB address must equal the combined package address");
  }
  if (
    options.memeAddress != null
    && normalizeAddress(options.memeAddress) !== moduleAddress
  ) {
    throw new Error("Meme address must equal the combined package address");
  }
  const clobAddress = moduleAddress;
  const memeAddress = moduleAddress;
  const expectedCreationEnabled = options.expectedCreationEnabled ?? false;
  const expectedControllerAddress =
    options.expectedControllerAddress == null
      ? null
      : normalizeAddress(options.expectedControllerAddress);
  const templateId = options.templateId == null ? null : String(options.templateId);

  const [ledger, publishedModules] = await Promise.all([
    fetchJson(fetchImpl, endpoint, { headers: { accept: "application/json" } }),
    fetchJson(fetchImpl, `${endpoint}/accounts/${moduleAddress}/modules`, {
      headers: { accept: "application/json" },
    }),
  ]);
  const abi = inspectMemeV2Modules(publishedModules);
  const chainIdMatches =
    options.expectedChainId == null
      || Number(ledger.chain_id) === Number(options.expectedChainId);

  const report = {
    endpoint,
    chainId: Number(ledger.chain_id),
    ledgerVersion: ledger.ledger_version,
    expectedChainId:
      options.expectedChainId == null ? null : Number(options.expectedChainId),
    chainIdMatches,
    moduleAddress,
    addresses: { clob: moduleAddress, meme: moduleAddress },
    abi,
    controllerAddress: null,
    expectedControllerAddress,
    checks: [],
    compatible: false,
  };
  if (!chainIdMatches || !abi.compatible) return report;

  const adapterInitialized = moveBoolean(
    await view(
      fetchImpl,
      endpoint,
      `${clobAddress}::meme_market_adapter::initialized`,
    ),
    "meme_market_adapter::initialized",
  );
  const configInitialized = moveBoolean(
    await view(
      fetchImpl,
      endpoint,
      `${memeAddress}::meme_config::initialized`,
    ),
    "meme_config::initialized",
  );
  const templatesInitialized = moveBoolean(
    await view(
      fetchImpl,
      endpoint,
      `${memeAddress}::meme_config::templates_initialized`,
    ),
    "meme_config::templates_initialized",
  );
  const graduationTemplatesInitialized = moveBoolean(
    await view(
      fetchImpl,
      endpoint,
      `${memeAddress}::meme_config::graduation_templates_initialized`,
    ),
    "meme_config::graduation_templates_initialized",
  );
  const registryInitialized = moveBoolean(
    await view(
      fetchImpl,
      endpoint,
      `${memeAddress}::meme_registry::initialized`,
    ),
    "meme_registry::initialized",
  );
  report.checks.push(
    stateCheck("adapter initialized", adapterInitialized),
    stateCheck("meme config initialized", configInitialized),
    stateCheck("launch templates initialized", templatesInitialized),
    stateCheck(
      "graduation templates initialized",
      graduationTemplatesInitialized,
    ),
    stateCheck("launch registry initialized", registryInitialized),
  );

  if (
    !adapterInitialized
    || !configInitialized
    || !templatesInitialized
    || !graduationTemplatesInitialized
    || !registryInitialized
  ) {
    return report;
  }

  const controllerAddress = normalizeAddress(
    await view(
      fetchImpl,
      endpoint,
      `${memeAddress}::meme_config::controller_address`,
    ),
  );
  report.controllerAddress = controllerAddress;
  if (expectedControllerAddress != null) {
    report.checks.push(
      stateCheck(
        "controller address",
        controllerAddress,
        expectedControllerAddress,
      ),
    );
  }
  const [authorizedValue, creationEnabledValue] = await Promise.all([
    view(
      fetchImpl,
      endpoint,
      `${clobAddress}::meme_market_adapter::is_integrator_authorized`,
      [controllerAddress],
    ),
    view(
      fetchImpl,
      endpoint,
      `${memeAddress}::meme_config::creation_enabled`,
    ),
  ]);
  const authorized = moveBoolean(
    authorizedValue,
    "meme_market_adapter::is_integrator_authorized",
  );
  const creationEnabled = moveBoolean(
    creationEnabledValue,
    "meme_config::creation_enabled",
  );
  report.checks.push(
    stateCheck("controller authorized by adapter", authorized),
    stateCheck(
      "creation switch",
      creationEnabled,
      Boolean(expectedCreationEnabled),
    ),
  );

  if (templateId != null) {
    const [
      templateExistsValue,
      templateEnabledValue,
      graduationTemplateExistsValue,
    ] = await Promise.all([
      view(
        fetchImpl,
        endpoint,
        `${memeAddress}::meme_config::template_exists`,
        [templateId],
      ),
      view(
        fetchImpl,
        endpoint,
        `${memeAddress}::meme_config::template_enabled`,
        [templateId],
      ),
      view(
        fetchImpl,
        endpoint,
        `${memeAddress}::meme_config::graduation_template_exists`,
        [templateId],
      ),
    ]);
    const templateExists = moveBoolean(
      templateExistsValue,
      "meme_config::template_exists",
    );
    const templateEnabled = moveBoolean(
      templateEnabledValue,
      "meme_config::template_enabled",
    );
    const graduationTemplateExists = moveBoolean(
      graduationTemplateExistsValue,
      "meme_config::graduation_template_exists",
    );
    report.checks.push(
      stateCheck(`launch template ${templateId} exists`, templateExists),
      stateCheck(`launch template ${templateId} enabled`, templateEnabled),
      stateCheck(
        `graduation template ${templateId} exists`,
        graduationTemplateExists,
      ),
    );
    if (
      templateExists
      && graduationTemplateExists
      && options.expectedTemplate != null
    ) {
      const [launchValues, graduationValues] = await Promise.all([
        viewValues(
          fetchImpl,
          endpoint,
          `${memeAddress}::meme_config::template_info`,
          [templateId],
        ),
        viewValues(
          fetchImpl,
          endpoint,
          `${memeAddress}::meme_config::graduation_template_info`,
          [templateId],
        ),
      ]);
      const expectedLaunch = options.expectedTemplate.launch;
      const expectedGraduation = options.expectedTemplate.graduation;
      const expectedLaunchValues = [
        expectedLaunch.enabled,
        expectedLaunch.fixedSupply,
        expectedLaunch.decimals,
        expectedLaunch.virtualAptReserve,
        expectedLaunch.graduationAptThreshold,
        expectedLaunch.curveFeeBps,
        expectedLaunch.creatorFeeShareBps,
      ];
      const expectedGraduationValues = [
        expectedGraduation.priceScale,
        expectedGraduation.sizeScale,
        expectedGraduation.tickSize,
        expectedGraduation.lotSize,
        expectedGraduation.takerFeeBps,
        expectedGraduation.liquidityBps,
        expectedGraduation.orderStepBps,
        expectedGraduation.orderCountPerSide,
      ];
      report.checks.push(
        stateCheck(
          `launch template ${templateId} parameters`,
          JSON.stringify(launchValues.map(String)),
          JSON.stringify(expectedLaunchValues.map(String)),
        ),
        stateCheck(
          `graduation template ${templateId} parameters`,
          JSON.stringify(graduationValues.map(String)),
          JSON.stringify(expectedGraduationValues.map(String)),
        ),
      );
    }
  }

  report.compatible =
    report.chainIdMatches
    && report.abi.compatible
    && report.checks.every((check) => check.pass);
  return report;
}

export function formatMemeV2DeploymentReport(report) {
  const lines = [
    "Meme Launch V2 deployment gate",
    `REST endpoint: ${report.endpoint}`,
    `Chain ID: ${report.chainId}`,
    `Package address: ${report.moduleAddress}`,
  ];
  if (!report.chainIdMatches) {
    lines.push(`FAIL expected chain ID ${report.expectedChainId}`);
  }
  for (const item of report.abi.packages) {
    lines.push("", `${item.compatible ? "PASS" : "FAIL"} ${item.package} ABI`);
    for (const module of item.modules) {
      if (!module.present) {
        lines.push(`  MISSING module ${module.name}`);
      } else if (module.missingFunctions.length > 0) {
        lines.push(
          `  INCOMPATIBLE ${module.name}: missing ${module.missingFunctions.join(", ")}`,
        );
      } else {
        lines.push(`  OK ${module.name}`);
      }
    }
  }
  if (report.controllerAddress) {
    lines.push("", `Controller address: ${report.controllerAddress}`);
  }
  for (const check of report.checks) {
    lines.push(
      `${check.pass ? "PASS" : "FAIL"} ${check.name}: `
        + `expected ${check.expected}, received ${check.actual}`,
    );
  }
  lines.push("", `Result: ${report.compatible ? "READY" : "BLOCKED"}`);
  return lines.join("\n");
}
