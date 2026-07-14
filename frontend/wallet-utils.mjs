export const SUPPORTED_NETWORKS = ["testnet", "devnet", "mainnet", "local"];

export function normalizeNetwork(value) {
  const normalized = String(value ?? "").toLowerCase();
  return SUPPORTED_NETWORKS.includes(normalized) ? normalized : "devnet";
}

export function networkLabel(value) {
  const network = normalizeNetwork(value);
  return network.charAt(0).toUpperCase() + network.slice(1);
}

export function walletNetworkName(networkInfo) {
  const raw = typeof networkInfo === "object" ? networkInfo?.name : networkInfo;
  const normalized = String(raw ?? "").toLowerCase().replace(/^aptos:/, "");
  if (normalized === "localnet") return "local";
  return SUPPORTED_NETWORKS.includes(normalized) ? normalized : null;
}

export function walletNetworkMatches(networkInfo, expectedNetwork) {
  const walletNetwork = walletNetworkName(networkInfo);
  return walletNetwork !== null && walletNetwork === normalizeNetwork(expectedNetwork);
}

export function shouldConfigureWalletNetwork(networkInfo, expectedNetwork) {
  return !walletNetworkMatches(networkInfo, expectedNetwork);
}

export function configuredWalletNetwork(network, chainId) {
  const parsedChainId = Number(chainId);
  if (!Number.isInteger(parsedChainId) || parsedChainId < 0) {
    throw new Error("Wallet network chain ID must be a non-negative integer");
  }
  return {
    name: normalizeNetwork(network),
    chainId: parsedChainId,
  };
}

export function accountAddress(account) {
  return account?.address == null ? null : String(account.address);
}

export function entryTransaction(moduleAddress, functionName, functionArguments, moduleName = "swap_router") {
  return {
    data: {
      function: `${moduleAddress}::${moduleName}::${functionName}`,
      typeArguments: [],
      functionArguments,
    },
  };
}

export function tokenPublicationArguments({
  name,
  symbol,
  decimals,
  initialSupply,
  iconUri,
  projectUri,
}) {
  return [
    name,
    symbol,
    decimals,
    initialSupply,
    iconUri,
    projectUri,
    false,
    "1",
    "1",
    "1",
    "0",
  ];
}

export async function submitEntryWithWallet(feature, transactionInput) {
  if (!feature) throw new Error("Wallet does not support transaction submission");
  if (feature.version !== "1.1.0") {
    throw new Error("Wallet must support aptos:signAndSubmitTransaction version 1.1.0");
  }

  const response = await feature.signAndSubmitTransaction({
    payload: transactionInput.data,
  });
  if (response?.status === "Rejected") throw new Error("User rejected the transaction");
  if (response?.status !== "Approved" || !response.args) {
    throw new Error("Wallet returned an invalid transaction response");
  }
  return response.args;
}
