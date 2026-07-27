const APT_METADATA = "0xa";

function normalizeAddress(value) {
  const address = String(value ?? "").toLowerCase();
  if (!/^0x[0-9a-f]+$/.test(address)) return address;
  return `0x${address.slice(2).replace(/^0+/, "") || "0"}`;
}

export function discoverWalletAssets(markets, supplementalAssets = []) {
  const assets = new Map([[APT_METADATA, {
    asset: APT_METADATA,
    symbol: "APT",
    decimals: 8,
    gasAsset: true,
  }]]);

  for (const market of markets) {
    for (const side of ["base", "quote"]) {
      const asset = normalizeAddress(market[`${side}Asset`]);
      if (!asset || assets.has(asset)) continue;
      assets.set(asset, {
        asset,
        symbol: String(market[`${side}Symbol`] ?? asset),
        decimals: Number(market[`${side}Decimals`] ?? 0),
        gasAsset: asset === APT_METADATA,
      });
    }
  }
  for (const supplemental of supplementalAssets) {
    const asset = normalizeAddress(supplemental.asset);
    if (!asset || assets.has(asset)) continue;
    assets.set(asset, {
      asset,
      symbol: String(supplemental.symbol ?? asset),
      decimals: Number(supplemental.decimals ?? 0),
      gasAsset: asset === APT_METADATA,
    });
  }
  return [...assets.values()];
}

export async function buildWalletPortfolio(
  owner,
  markets,
  loadBalances,
  generatedAt = Date.now(),
  supplementalAssets = [],
) {
  const assets = discoverWalletAssets(markets, supplementalAssets);
  return {
    owner,
    generatedAt: String(generatedAt),
    assets: await Promise.all(assets.map(async (asset) => ({
      ...asset,
      ...await loadBalances(asset.asset),
    }))),
  };
}
