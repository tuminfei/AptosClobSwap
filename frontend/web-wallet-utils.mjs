export function normalizeWebWalletRpcUrl(value) {
  const url = new URL(String(value ?? "").trim());
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("Web Wallet RPC URL must use http or https");
  }
  if (url.username || url.password) throw new Error("Web Wallet RPC URL must not contain credentials");
  url.hash = "";
  url.search = "";
  url.pathname = url.pathname.replace(/\/+$/, "") || "/";
  return url.toString().replace(/\/$/, "");
}

export function webWalletNetworkAcceptsChainId(network, chainId) {
  const parsedChainId = Number(chainId);
  if (!Number.isInteger(parsedChainId) || parsedChainId < 0) return false;
  if (network === "mainnet") return parsedChainId === 1;
  if (network === "testnet") return parsedChainId === 2;
  if (network === "devnet") return parsedChainId !== 1 && parsedChainId !== 2;
  return network === "local";
}

export function webWalletMaxGasAmount(functionId) {
  const value = String(functionId);
  return value.endsWith("::token_factory::create_apt_market")
    || value.endsWith("::token_factory::create_token_and_apt_market")
    ? 1_000_000
    : 200_000;
}

export function isRecoverableSimulationError(error) {
  const status = Number(error?.status ?? error?.response?.status ?? error?.cause?.status);
  if ([408, 429, 500, 502, 503, 504].includes(status)) return true;
  const message = [error?.message, error?.cause?.message].filter(Boolean).join(" ");
  return /failed to fetch|fetch failed|network(?:error| request failed)|timed?\s*out|timeout|aborted|terminated|socket|connection (?:closed|reset)|gateway timeout|service unavailable/i.test(message);
}

export function webWalletSimulationPayload(session, transactionInput, transaction) {
  const raw = transaction?.rawTransaction;
  return {
    endpoint: `${session.rpcUrl}/transactions/simulate?estimate_gas_unit_price=false&estimate_max_gas_amount=false&estimate_prioritized_gas_unit_price=false`,
    function: transactionInput.data.function,
    typeArguments: transactionInput.data.typeArguments ?? [],
    functionArguments: transactionInput.data.functionArguments ?? [],
    sender: raw?.sender?.toString?.() ?? String(session.account.accountAddress),
    sequenceNumber: raw?.sequence_number?.toString?.(),
    maxGasAmount: raw?.max_gas_amount?.toString?.(),
    gasUnitPrice: raw?.gas_unit_price?.toString?.(),
    expirationTimestampSecs: raw?.expiration_timestamp_secs?.toString?.(),
    chainId: raw?.chain_id?.chainId,
  };
}

export function createWebWalletSessionWithSdk(
  { network, rpcUrl, rpcApiKey = "", privateKey },
  { Account, Aptos, AptosConfig, Ed25519PrivateKey, Network },
) {
  const sdkNetworks = {
    testnet: Network.TESTNET,
    devnet: Network.DEVNET,
    mainnet: Network.MAINNET,
    local: Network.CUSTOM,
  };
  const sdkNetwork = sdkNetworks[network];
  if (!sdkNetwork) throw new Error(`Unsupported Web Wallet network: ${network}`);
  const normalizedRpcUrl = normalizeWebWalletRpcUrl(rpcUrl);
  const normalizedPrivateKey = String(privateKey ?? "").trim();
  if (!normalizedPrivateKey) throw new Error("Enter a Web Wallet private key");

  const account = Account.fromPrivateKey({
    privateKey: new Ed25519PrivateKey(normalizedPrivateKey, false),
    legacy: true,
  });
  const config = new AptosConfig({
    network: sdkNetwork,
    fullnode: normalizedRpcUrl,
    clientConfig: rpcApiKey ? { API_KEY: String(rpcApiKey).trim() } : {},
  });
  return {
    account,
    address: account.accountAddress.toString(),
    aptos: new Aptos(config),
    network,
    rpcUrl: normalizedRpcUrl,
    simulationTimeoutMs: network === "local" ? 2_000 : 15_000,
  };
}

export async function verifyWebWalletSession(session, network) {
  const ledger = await session.aptos.getLedgerInfo();
  const chainId = Number(ledger.chain_id);
  if (!webWalletNetworkAcceptsChainId(network, chainId)) {
    throw new Error(`Web Wallet RPC chain ID ${chainId} does not match ${network}`);
  }
  return { address: session.address, chainId };
}

export async function submitWebWalletEntry(session, transactionInput) {
  const buildInput = {
    sender: session.account.accountAddress,
    data: transactionInput.data,
    options: {
      maxGasAmount: webWalletMaxGasAmount(transactionInput.data.function),
    },
  };
  let transaction = await session.aptos.transaction.build.simple(buildInput);
  let simulation;
  let simulationSkipped = null;
  let simulationPayload = webWalletSimulationPayload(session, transactionInput, transaction);
  console.info("[Web Wallet] simulate payload", simulationPayload);
  let simulationTimer;
  try {
    [simulation] = await Promise.race([
      session.aptos.transaction.simulate.simple({
        signerPublicKey: session.account.publicKey,
        transaction,
      }),
      new Promise((_, reject) => {
        simulationTimer = setTimeout(() => {
          const error = new Error(`Web Wallet simulation timed out after ${session.simulationTimeoutMs ?? 15_000} ms`);
          error.name = "TimeoutError";
          reject(error);
        }, session.simulationTimeoutMs ?? 15_000);
      }),
    ]);
  } catch (error) {
    const recoverable = isRecoverableSimulationError(error);
    console.error("[Web Wallet] simulation request failed", {
      recoverable,
      status: error?.status ?? error?.response?.status ?? error?.cause?.status,
      message: error?.message ?? String(error),
      payload: simulationPayload,
      error,
    });
    if (!recoverable) throw error;
    simulationSkipped = error?.message ?? "simulation RPC unavailable";
    // The simulation timeout may outlive the original expiration window.
    transaction = await session.aptos.transaction.build.simple(buildInput);
    simulationPayload = webWalletSimulationPayload(session, transactionInput, transaction);
    console.info("[Web Wallet] rebuilt payload after simulation failure", simulationPayload);
  } finally {
    clearTimeout(simulationTimer);
  }
  if (!simulation?.success) {
    if (!simulationSkipped) {
      throw new Error(`Web Wallet simulation failed: ${simulation?.vm_status ?? "unknown VM status"}`);
    }
  }

  const pending = await session.aptos.signAndSubmitTransaction({
    signer: session.account,
    transaction,
  });
  const committed = await session.aptos.waitForTransaction({
    transactionHash: pending.hash,
    options: { checkSuccess: true },
  });
  return { ...pending, simulation, simulationSkipped, simulationPayload, committed };
}
