export const SUPPORTED_NETWORKS = ["testnet", "devnet", "mainnet", "local"];

export function normalizeNetwork(value) {
  const normalized = String(value ?? "").toLowerCase();
  return SUPPORTED_NETWORKS.includes(normalized) ? normalized : "devnet";
}

export function networkLabel(value) {
  const network = normalizeNetwork(value);
  return network.charAt(0).toUpperCase() + network.slice(1);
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
