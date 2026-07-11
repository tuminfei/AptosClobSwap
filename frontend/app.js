import { WalletCore } from "@aptos-labs/wallet-adapter-core";
import { Network } from "@aptos-labs/ts-sdk";
import {
  accountAddress,
  entryTransaction,
  networkLabel,
  normalizeNetwork,
} from "./wallet-utils.mjs";

const defaults = {
  apiBase: window.location.origin,
  moduleAddress: "",
  network: "devnet",
  restUrl: "https://api.devnet.aptoslabs.com/v1",
  faucetUrl: "",
  aptFaucetAmount: "100000000",
  assets: null,
  marketId: "0",
  markets: [{ id: "0", baseSymbol: "BASE", quoteSymbol: "QUOTE", priceScale: "100", enabled: true }],
};

function loadSettings() {
  try {
    return JSON.parse(localStorage.getItem("aptos-clob-swap-settings") ?? "{}");
  } catch {
    return {};
  }
}

const saved = loadSettings();
const state = {
  ...defaults,
  ...saved,
  network: normalizeNetwork(saved.network),
  swapMode: "exact_in",
  swapSide: "buy",
  makerSide: "bid",
  walletCore: null,
  account: null,
  walletName: null,
  autoConnectAttempted: false,
  quoteTimer: null,
  marketTimer: null,
  marketRefreshPromise: null,
  marketStats: {},
  chartInterval: "5m",
  candles: [],
  chartHoverIndex: null,
  chartPointerX: 0,
};

const aptosNetworks = {
  testnet: Network.TESTNET,
  devnet: Network.DEVNET,
  mainnet: Network.MAINNET,
  local: Network.LOCAL,
};

const byId = (id) => document.getElementById(id);
const statusText = byId("status-text");
const statusDot = byId("status-dot");
const walletDialog = byId("wallet-dialog");
const faucetDialog = byId("faucet-dialog");
const settingsDialog = byId("settings-dialog");

function errorMessage(error, fallback) {
  return typeof error === "string" ? error : error?.message ?? fallback;
}

function setStatus(message, type = "idle") {
  statusText.textContent = message;
  statusDot.className = `status-dot ${type === "idle" ? "" : type}`;
}

function marketPair(market) {
  return `${market.baseSymbol} / ${market.quoteSymbol}`;
}

function activeMarket() {
  return state.markets.find((market) => market.id === state.marketId) ?? state.markets[0];
}

function syncMarketLabels() {
  const market = activeMarket();
  if (!market) return;
  const pair = marketPair(market);
  byId("pair-label").textContent = pair;
  byId("maker-pair-label").textContent = pair;
  byId("market-select").value = market.id;
  const enabled = market.enabled !== false;
  const marketState = byId("market-state");
  marketState.textContent = enabled ? "Open" : "Paused";
  marketState.classList.toggle("paused", !enabled);
  byId("swap-submit").disabled = !enabled;
  byId("maker-submit").disabled = !enabled;
}

function renderMarkets(filter = byId("market-search").value) {
  const query = filter.trim().toLowerCase();
  const markets = state.markets.filter((market) => marketPair(market).toLowerCase().includes(query));
  const list = byId("market-list");
  list.replaceChildren();

  for (const market of markets) {
    const row = document.createElement("button");
    row.type = "button";
    row.className = `market-row${market.id === state.marketId ? " active" : ""}`;
    row.classList.toggle("paused", market.enabled === false);
    row.dataset.marketId = market.id;

    const pair = document.createElement("span");
    pair.className = "market-pair";
    const pairName = document.createElement("strong");
    pairName.textContent = marketPair(market);
    const marketId = document.createElement("small");
    marketId.textContent = `Market ${market.id}`;
    pair.append(pairName, marketId);

    const prices = document.createElement("span");
    prices.className = "market-prices";
    const bestPrices = document.createElement("strong");
    const stats = state.marketStats[market.id];
    bestPrices.textContent = stats ? `${stats.bestBid} / ${stats.bestAsk}` : "- / -";
    const spread = document.createElement("small");
    spread.textContent = market.enabled === false
      ? "Paused"
      : stats?.spread == null ? "Spread -" : `Spread ${stats.spread}`;
    prices.append(bestPrices, spread);

    row.append(pair, prices);
    row.addEventListener("click", () => selectMarket(market.id));
    list.append(row);
  }

  if (markets.length === 0) {
    const empty = document.createElement("p");
    empty.className = "market-empty";
    empty.textContent = "No matching pairs";
    list.append(empty);
  }
  byId("market-count").textContent = `${state.markets.length} ${state.markets.length === 1 ? "pair" : "pairs"}`;
}

async function selectMarket(marketId) {
  if (!state.markets.some((market) => market.id === marketId)) return;
  state.marketId = marketId;
  syncMarketLabels();
  renderMarkets();
  if (state.marketRefreshPromise) await state.marketRefreshPromise;
  await refreshMarketData();
}

function shortAddress(address) {
  return address.length > 12 ? `${address.slice(0, 6)}...${address.slice(-4)}` : address;
}

function formatUnits(value, decimals) {
  const amount = BigInt(value ?? 0);
  if (decimals === 0) return amount.toString();
  const scale = 10n ** BigInt(decimals);
  const fraction = (amount % scale).toString().padStart(decimals, "0").replace(/0+$/, "");
  return fraction ? `${amount / scale}.${fraction}` : (amount / scale).toString();
}

function validateInteger(value, label) {
  if (!/^(0|[1-9][0-9]*)$/.test(value)) throw new Error(`${label} must be an unsigned integer`);
  return value;
}

function walletIcon(wallet) {
  if (wallet.icon?.startsWith("data:image/")) {
    const image = document.createElement("img");
    image.src = wallet.icon;
    image.alt = "";
    return image;
  }
  const fallback = document.createElement("span");
  fallback.className = "wallet-icon-fallback";
  fallback.textContent = wallet.name.slice(0, 1).toUpperCase();
  return fallback;
}

function walletOption(wallet, install = false) {
  const row = document.createElement(install ? "a" : "button");
  row.className = "wallet-option";
  row.append(walletIcon(wallet));

  const name = document.createElement("strong");
  name.textContent = wallet.name;
  row.append(name);

  const action = document.createElement("span");
  action.textContent = install ? "Install" : "Connect";
  row.append(action);

  if (install) {
    row.href = wallet.url;
    row.target = "_blank";
    row.rel = "noreferrer";
  } else {
    row.type = "button";
    row.addEventListener("click", () => connectWallet(wallet.name));
  }
  return row;
}

function renderWallets() {
  const available = byId("wallet-list");
  const installs = byId("wallet-install-list");
  available.replaceChildren();
  installs.replaceChildren();

  const detected = state.walletCore.wallets;
  for (const wallet of detected) available.append(walletOption(wallet));

  const detectedNames = new Set(detected.map((wallet) => wallet.name));
  for (const wallet of state.walletCore.notDetectedWallets) {
    if (!detectedNames.has(wallet.name) && wallet.url) installs.append(walletOption(wallet, true));
  }
  byId("wallet-empty").hidden = detected.length > 0;
}

function connectedNetworkName() {
  const walletNetwork = state.walletCore.network;
  return walletNetwork?.name ? String(walletNetwork.name) : networkLabel(state.network);
}

function syncWalletState() {
  state.account = accountAddress(state.walletCore.account);
  state.walletName = state.walletCore.wallet?.name ?? null;
  const connected = state.walletCore.isConnected() && state.account !== null;

  byId("wallet-button").textContent = connected ? shortAddress(state.account) : "Connect wallet";
  byId("connected-wallet").hidden = !connected;
  byId("connected-wallet-name").textContent = state.walletName ?? "Wallet";
  byId("connected-wallet-account").textContent = connected
    ? `${shortAddress(state.account)} on ${connectedNetworkName()}`
    : "";
  byId("wallet-dialog-status").textContent = connected
    ? "Connected account"
    : "Choose an Aptos wallet";
  byId("faucet-account").textContent = connected ? state.account : "Connect a wallet";
  byId("claim-apt").disabled = !connected || state.network !== "local";
  byId("claim-trading-tokens").disabled = !connected || state.network !== "local";
}

function openWalletDialog() {
  renderWallets();
  syncWalletState();
  if (!walletDialog.open) walletDialog.showModal();
}

async function connectWallet(walletName) {
  setStatus(`Connecting ${walletName}`);
  try {
    await state.walletCore.connect(walletName);
    syncWalletState();
    walletDialog.close();
    setStatus(`${walletName} connected`, "ok");
  } catch (error) {
    setStatus(errorMessage(error, "Wallet connection rejected"), "error");
  }
}

async function disconnectWallet() {
  try {
    await state.walletCore.disconnect();
    syncWalletState();
    walletDialog.close();
    setStatus("Wallet disconnected", "ok");
  } catch (error) {
    setStatus(errorMessage(error, "Wallet disconnect failed"), "error");
  }
}

async function tryAutoConnect() {
  const walletName = localStorage.getItem("AptosWalletName");
  if (!walletName || state.autoConnectAttempted || state.walletCore.isConnected()) return;
  if (!state.walletCore.wallets.some((wallet) => wallet.name === walletName)) return;

  state.autoConnectAttempted = true;
  try {
    await state.walletCore.connect(walletName);
    syncWalletState();
    setStatus(`${walletName} restored`, "ok");
  } catch {
    localStorage.removeItem("AptosWalletName");
    syncWalletState();
  }
}

function initializeWalletAdapter() {
  state.walletCore = new WalletCore([], { network: aptosNetworks[state.network] }, true);
  state.walletCore.on("connect", () => syncWalletState());
  state.walletCore.on("accountChange", () => syncWalletState());
  state.walletCore.on("networkChange", () => syncWalletState());
  state.walletCore.on("disconnect", () => syncWalletState());
  state.walletCore.on("standardWalletsAdded", () => {
    renderWallets();
    tryAutoConnect();
  });
  state.walletCore.on("standardNotDetectedWalletAdded", renderWallets);
  renderWallets();
  syncWalletState();
  tryAutoConnect();
}

async function waitForTransaction(hash) {
  if (!hash || !state.restUrl) return;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const response = await fetch(`${state.restUrl}/transactions/by_hash/${hash}`);
    if (response.ok) {
      const transaction = await response.json();
      if (transaction.type !== "pending_transaction") {
        if (!transaction.success) throw new Error(transaction.vm_status ?? "Transaction failed");
        return transaction;
      }
    }
    await new Promise((resolve) => window.setTimeout(resolve, 500));
  }
  throw new Error("Transaction confirmation timed out");
}

async function submitModuleEntry(moduleName, functionName, functionArguments) {
  if (!/^0x[0-9a-fA-F]+$/.test(state.moduleAddress)) {
    if (!settingsDialog.open) settingsDialog.showModal();
    throw new Error("Set the published module address");
  }
  if (!state.walletCore.isConnected()) {
    openWalletDialog();
    setStatus("Connect a wallet to submit", "error");
    return null;
  }

  setStatus("Waiting for wallet approval");
  try {
    const result = await state.walletCore.signAndSubmitTransaction(
      entryTransaction(state.moduleAddress, functionName, functionArguments, moduleName),
    );
    const hash = result.hash ?? result.transactionHash;
    await waitForTransaction(hash);
    setStatus(`Confirmed ${hash ?? "transaction"}`, "ok");
    return result;
  } catch (error) {
    setStatus(errorMessage(error, "Transaction rejected"), "error");
    return null;
  }
}

async function submitEntry(functionName, functionArguments) {
  return submitModuleEntry("swap_router", functionName, functionArguments);
}

function setFaucetMessage(message, type = "") {
  const element = byId("faucet-message");
  element.textContent = message;
  element.className = `faucet-message ${type}`.trim();
}

async function refreshFaucetBalances() {
  if (!state.account || state.network !== "local" || !state.moduleAddress) {
    for (const id of ["apt-balance", "base-balance", "quote-balance"]) byId(id).textContent = "-";
    byId("base-trading-balance").textContent = "Trading -";
    byId("quote-trading-balance").textContent = "Trading -";
    return;
  }
  try {
    const aptType = encodeURIComponent("0x1::aptos_coin::AptosCoin");
    const [aptResponse, tokenResponse] = await Promise.all([
      fetch(`${state.restUrl}/accounts/${state.account}/balance/${aptType}`),
      fetch(`${state.restUrl}/view`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          function: `${state.moduleAddress}::test_faucet::balances`,
          type_arguments: [],
          arguments: [state.account],
        }),
      }),
    ]);
    if (!aptResponse.ok || !tokenResponse.ok) throw new Error("Balances unavailable");
    const aptBalance = await aptResponse.json();
    const [baseWallet, baseTrading, quoteWallet, quoteTrading] = await tokenResponse.json();
    byId("apt-balance").textContent = formatUnits(aptBalance, 8);
    byId("base-balance").textContent = formatUnits(baseWallet, state.assets?.base?.decimals ?? 0);
    byId("base-trading-balance").textContent = `Trading ${formatUnits(baseTrading, state.assets?.base?.decimals ?? 0)}`;
    byId("quote-balance").textContent = formatUnits(quoteWallet, state.assets?.quote?.decimals ?? 0);
    byId("quote-trading-balance").textContent = `Trading ${formatUnits(quoteTrading, state.assets?.quote?.decimals ?? 0)}`;
    setFaucetMessage("Balances updated", "ok");
  } catch (error) {
    setFaucetMessage(errorMessage(error, "Balances unavailable"), "error");
  }
}

function openFaucetDialog() {
  syncWalletState();
  setFaucetMessage(
    state.network === "local" ? "Available on the configured Localnet" : "Switch the app and wallet to Localnet",
    state.network === "local" ? "" : "error",
  );
  if (!faucetDialog.open) faucetDialog.showModal();
  refreshFaucetBalances();
}

async function claimApt() {
  if (!state.account) return openWalletDialog();
  byId("claim-apt").disabled = true;
  setFaucetMessage("Requesting local APT");
  try {
    const response = await fetch(`${state.apiBase}/v1/faucet/apt`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ address: state.account }),
    });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error?.message ?? "APT faucet failed");
    setFaucetMessage(`Received ${formatUnits(body.amount, 8)} APT`, "ok");
    await refreshFaucetBalances();
  } catch (error) {
    setFaucetMessage(errorMessage(error, "APT faucet failed"), "error");
  } finally {
    syncWalletState();
  }
}

async function claimTradingTokens() {
  if (!state.account) return openWalletDialog();
  byId("claim-trading-tokens").disabled = true;
  setFaucetMessage("Waiting for wallet approval");
  const result = await submitModuleEntry("test_faucet", "claim", []);
  if (result) {
    setFaucetMessage("Trading funds added to wallet and vault", "ok");
    await refreshFaucetBalances();
  } else {
    setFaucetMessage("Trading token claim was not completed", "error");
  }
  syncWalletState();
}

function renderLevels(container, levels) {
  container.replaceChildren();
  const totalSize = levels.reduce((sum, level) => sum + BigInt(level.size), 0n);
  let cumulativeSize = 0n;
  for (const level of levels) {
    cumulativeSize += BigInt(level.size);
    const row = document.createElement("div");
    row.className = "depth-row";
    const width = totalSize === 0n ? 0 : Number((cumulativeSize * 100n) / totalSize);
    row.innerHTML = `<i class="bar" style="width:${width}%"></i><span>${level.price}</span><span>${level.size}</span><span>${cumulativeSize}</span>`;
    container.append(row);
  }
}

async function refreshDepth() {
  try {
    const response = await fetch(`${state.apiBase}/v1/markets/${state.marketId}/depth?limit=12`);
    const body = await response.json();
    if (!response.ok) throw new Error(body.error?.message ?? "Depth unavailable");
    renderLevels(byId("asks"), [...body.asks].reverse());
    renderLevels(byId("bids"), body.bids);
    const bestAsk = body.asks[0] ? BigInt(body.asks[0].price) : null;
    const bestBid = body.bids[0] ? BigInt(body.bids[0].price) : null;
    const spread = bestAsk !== null && bestBid !== null ? String(bestAsk - bestBid) : null;
    byId("spread").textContent = spread ?? "-";
    byId("ticker-best-bid").textContent = bestBid?.toString() ?? "-";
    byId("ticker-best-ask").textContent = bestAsk?.toString() ?? "-";
    byId("ledger-version").textContent = `Ledger ${body.ledgerVersion}`;
    state.marketStats[state.marketId] = {
      bestBid: bestBid?.toString() ?? "-",
      bestAsk: bestAsk?.toString() ?? "-",
      spread,
    };
    renderMarkets();
    setStatus("Quote service connected", "ok");
  } catch (error) {
    setStatus(errorMessage(error, "Depth unavailable"), "error");
  }
}

function formatTradeTime(timestamp) {
  try {
    const milliseconds = Number(BigInt(timestamp) / 1_000n);
    return new Date(milliseconds).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return "-";
  }
}

function formatChartNumber(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return String(value);
  if (Math.abs(number) >= 1_000_000) return `${(number / 1_000_000).toFixed(1)}m`;
  if (Math.abs(number) >= 1_000) return `${(number / 1_000).toFixed(1)}k`;
  return String(number);
}

function formatCandleTime(timestamp) {
  const date = new Date(Number(timestamp));
  if (state.chartInterval === "1d") {
    return date.toLocaleDateString([], { month: "2-digit", day: "2-digit" });
  }
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function updateChartTooltip(candle, x, width) {
  const tooltip = byId("chart-tooltip");
  if (!candle) {
    tooltip.hidden = true;
    return;
  }
  tooltip.replaceChildren();
  const time = document.createElement("strong");
  time.textContent = formatCandleTime(candle.startTime);
  const prices = document.createElement("span");
  prices.textContent = `O ${candle.open}  H ${candle.high}  L ${candle.low}  C ${candle.close}`;
  const volume = document.createElement("span");
  volume.textContent = `Vol ${candle.baseVolume}  Trades ${candle.tradeCount}`;
  tooltip.append(time, prices, volume);
  tooltip.hidden = false;
  const tooltipWidth = 150;
  tooltip.style.left = `${Math.max(6, Math.min(width - tooltipWidth - 6, x + 10))}px`;
}

function renderMarketChart() {
  const canvas = byId("market-chart-canvas");
  const candles = state.candles;
  const width = Math.max(280, Math.floor(canvas.getBoundingClientRect().width));
  const height = Math.max(180, Math.floor(canvas.getBoundingClientRect().height));
  const ratio = window.devicePixelRatio || 1;
  if (canvas.width !== Math.floor(width * ratio) || canvas.height !== Math.floor(height * ratio)) {
    canvas.width = Math.floor(width * ratio);
    canvas.height = Math.floor(height * ratio);
  }
  const context = canvas.getContext("2d");
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, height);

  const empty = byId("chart-empty");
  empty.hidden = candles.length > 0;
  if (candles.length === 0) {
    byId("chart-last-price").textContent = "-";
    byId("chart-volume").textContent = "-";
    byId("chart-trades").textContent = "-";
    updateChartTooltip(null, 0, width);
    return;
  }

  const prices = candles.flatMap((candle) => [Number(candle.high), Number(candle.low)]);
  let minimum = Math.min(...prices);
  let maximum = Math.max(...prices);
  const padding = Math.max(1, (maximum - minimum) * 0.08);
  minimum -= padding;
  maximum += padding;

  const plot = { left: 8, right: width - 48, top: 10, bottom: height - 66 };
  const volume = { top: height - 50, bottom: height - 18 };
  const plotWidth = plot.right - plot.left;
  const priceHeight = plot.bottom - plot.top;
  const slot = plotWidth / Math.max(candles.length, 1);
  const bodyWidth = Math.max(3, Math.min(11, slot * 0.56));
  const maxVolume = Math.max(...candles.map((candle) => Number(candle.baseVolume)), 1);
  const yForPrice = (price) => plot.bottom - (price - minimum) / (maximum - minimum) * priceHeight;

  context.font = "10px Inter, system-ui, sans-serif";
  context.textAlign = "left";
  context.textBaseline = "middle";
  for (let index = 0; index < 4; index += 1) {
    const y = plot.top + priceHeight * index / 3;
    const price = maximum - (maximum - minimum) * index / 3;
    context.strokeStyle = "#272a25";
    context.lineWidth = 1;
    context.beginPath();
    context.moveTo(plot.left, y);
    context.lineTo(plot.right, y);
    context.stroke();
    context.fillStyle = "#9ca394";
    context.fillText(formatChartNumber(Math.round(price)), plot.right + 6, y);
  }

  candles.forEach((candle, index) => {
    const x = plot.left + slot * (index + 0.5);
    const open = Number(candle.open);
    const close = Number(candle.close);
    const rising = close >= open;
    const color = rising ? "#54d68b" : "#ef6c68";
    const openY = yForPrice(open);
    const closeY = yForPrice(close);
    const highY = yForPrice(Number(candle.high));
    const lowY = yForPrice(Number(candle.low));

    context.strokeStyle = color;
    context.beginPath();
    context.moveTo(x, highY);
    context.lineTo(x, lowY);
    context.stroke();
    context.fillStyle = color;
    context.fillRect(x - bodyWidth / 2, Math.min(openY, closeY), bodyWidth, Math.max(2, Math.abs(closeY - openY)));

    const volumeHeight = Number(candle.baseVolume) / maxVolume * (volume.bottom - volume.top);
    context.globalAlpha = 0.35;
    context.fillRect(x - bodyWidth / 2, volume.bottom - volumeHeight, bodyWidth, volumeHeight);
    context.globalAlpha = 1;
  });

  context.save();
  context.strokeStyle = "#e6b85c";
  context.lineWidth = 1.5;
  context.lineJoin = "round";
  context.lineCap = "round";
  context.beginPath();
  candles.forEach((candle, index) => {
    const x = plot.left + slot * (index + 0.5);
    const y = yForPrice(Number(candle.close));
    if (index === 0) context.moveTo(x, y);
    else context.lineTo(x, y);
  });
  context.stroke();
  if (slot >= 8) {
    context.fillStyle = "#e6b85c";
    candles.forEach((candle, index) => {
      const x = plot.left + slot * (index + 0.5);
      const y = yForPrice(Number(candle.close));
      context.beginPath();
      context.arc(x, y, 1.7, 0, Math.PI * 2);
      context.fill();
    });
  }
  context.restore();

  const labelIndexes = new Set([0, Math.floor((candles.length - 1) / 2), candles.length - 1]);
  context.fillStyle = "#9ca394";
  context.textBaseline = "bottom";
  for (const index of labelIndexes) {
    const x = plot.left + slot * (index + 0.5);
    context.textAlign = index === 0 ? "left" : index === candles.length - 1 ? "right" : "center";
    context.fillText(formatCandleTime(candles[index].startTime), x, height - 2);
  }

  if (state.chartHoverIndex !== null && candles[state.chartHoverIndex]) {
    const x = plot.left + slot * (state.chartHoverIndex + 0.5);
    context.strokeStyle = "#e6b85c";
    context.beginPath();
    context.moveTo(x, plot.top);
    context.lineTo(x, volume.bottom);
    context.stroke();
    updateChartTooltip(candles[state.chartHoverIndex], state.chartPointerX, width);
  } else {
    updateChartTooltip(null, 0, width);
  }

  const latest = candles.at(-1);
  const totalVolume = candles.reduce((sum, candle) => sum + BigInt(candle.baseVolume), 0n);
  const totalTrades = candles.reduce((sum, candle) => sum + candle.tradeCount, 0);
  byId("chart-last-price").textContent = latest.close;
  byId("chart-volume").textContent = formatChartNumber(totalVolume);
  byId("chart-trades").textContent = String(totalTrades);
  canvas.setAttribute(
    "aria-label",
    `${marketPair(activeMarket())} ${state.chartInterval} chart, last price ${latest.close}, volume ${totalVolume}`,
  );
}

async function refreshCandles() {
  const response = await fetch(
    `${state.apiBase}/v1/markets/${state.marketId}/candles?interval=${state.chartInterval}&limit=120`,
  );
  const body = await response.json();
  if (!response.ok) throw new Error(body.error?.message ?? "Chart unavailable");
  state.candles = body.candles;
  state.chartHoverIndex = null;
  renderMarketChart();
}

async function refreshTrades() {
  const response = await fetch(`${state.apiBase}/v1/markets/${state.marketId}/trades?limit=10`);
  const body = await response.json();
  if (!response.ok) throw new Error(body.error?.message ?? "Trades unavailable");

  const list = byId("recent-trades");
  list.replaceChildren();
  if (body.trades.length === 0) {
    const empty = document.createElement("p");
    empty.className = "trade-empty";
    empty.textContent = "No trades yet";
    list.append(empty);
  }
  for (const trade of body.trades) {
    const row = document.createElement("div");
    row.className = "trade-row";
    const values = [formatTradeTime(trade.timestamp), trade.side, trade.price, trade.baseAmount];
    values.forEach((value, index) => {
      const cell = document.createElement("span");
      cell.textContent = index === 1 ? value.toUpperCase() : value;
      if (index === 1) cell.className = value;
      row.append(cell);
    });
    list.append(row);
  }
  byId("trade-ledger-version").textContent = `Ledger ${body.ledgerVersion}`;
}

async function refreshMarketStatus() {
  const response = await fetch(`${state.apiBase}/v1/markets/${state.marketId}/status`);
  const body = await response.json();
  if (!response.ok) throw new Error(body.error?.message ?? "Market status unavailable");
  const market = activeMarket();
  if (market) market.enabled = Boolean(body.enabled);
  syncMarketLabels();
  renderMarkets();
}

function averageFillPrice(quote) {
  const market = activeMarket();
  const totals = quote.fills.reduce((result, fill) => ({
    base: result.base + BigInt(fill.baseSize),
    quote: result.quote + BigInt(fill.grossQuote),
  }), { base: 0n, quote: 0n });
  if (totals.base === 0n) return "-";
  return String(totals.quote * BigInt(market?.priceScale ?? "100") / totals.base);
}

async function refreshQuote() {
  try {
    const amountIn = validateInteger(byId("amount-in").value.trim(), "Amount in");
    const limitPrice = validateInteger(byId("limit-price").value.trim(), "Limit price");
    let endpoint = `${state.apiBase}/v1/markets/${state.marketId}/quote`;
    let query;
    if (state.swapMode === "exact_out") {
      const maxAmountIn = validateInteger(byId("minimum-output").value.trim(), "Maximum input");
      endpoint += "/exact-out";
      query = new URLSearchParams({
        side: "buy",
        amount_out: amountIn,
        max_amount_in: maxAmountIn,
        limit_price: limitPrice,
      });
    } else {
      query = new URLSearchParams({ side: state.swapSide, amount_in: amountIn, limit_price: limitPrice });
    }
    const response = await fetch(`${endpoint}?${query}`);
    const body = await response.json();
    if (!response.ok) throw new Error(body.error?.message ?? "Quote unavailable");
    byId("quote-output").textContent = body.amountOut;
    byId("quote-input-used").textContent = body.amountInUsed;
    byId("quote-fee").textContent = body.feeAmount;
    byId("quote-fills").textContent = String(body.fillCount);
    byId("quote-average-price").textContent = averageFillPrice(body);
    byId("quote-worst-price").textContent = body.worstPrice;
    setStatus("Quote updated", "ok");
  } catch (error) {
    for (const id of [
      "quote-output",
      "quote-input-used",
      "quote-fee",
      "quote-fills",
      "quote-average-price",
      "quote-worst-price",
    ]) byId(id).textContent = "-";
    setStatus(errorMessage(error, "Quote unavailable"), "error");
  }
}

function scheduleQuote() {
  window.clearTimeout(state.quoteTimer);
  state.quoteTimer = window.setTimeout(refreshQuote, 180);
}

async function refreshMarketData() {
  if (state.marketRefreshPromise) return state.marketRefreshPromise;
  state.marketRefreshPromise = Promise.allSettled([
    refreshMarketStatus(),
    refreshDepth(),
    refreshTrades(),
    refreshCandles(),
    refreshQuote(),
  ])
    .finally(() => {
      state.marketRefreshPromise = null;
    });
  return state.marketRefreshPromise;
}

function updateSwapControls() {
  const exactOut = state.swapMode === "exact_out";
  const sellButton = document.querySelector('[data-side="sell"]');
  sellButton.disabled = exactOut;
  if (exactOut) state.swapSide = "buy";
  document.querySelectorAll("[data-side]").forEach((item) => {
    item.classList.toggle("active", item.dataset.side === state.swapSide);
  });
  byId("swap-heading").textContent = exactOut ? "Exact-out buy" : "Exact-in swap";
  byId("amount-in-label").textContent = exactOut
    ? "Base output"
    : state.swapSide === "buy" ? "Quote budget" : "Base amount";
  byId("amount-guard-label").textContent = exactOut ? "Maximum input" : "Minimum output";
  byId("swap-submit").textContent = exactOut ? "Submit exact-out buy" : "Submit IOC swap";
  scheduleQuote();
}

document.querySelectorAll(".tab").forEach((button) => button.addEventListener("click", () => {
  document.querySelectorAll(".tab").forEach((item) => item.classList.toggle("active", item === button));
  document.querySelectorAll(".tab-view").forEach((view) => view.classList.toggle("active", view.id === `${button.dataset.tab}-view`));
}));

document.querySelectorAll("[data-side]").forEach((button) => button.addEventListener("click", () => {
  state.swapSide = button.dataset.side;
  updateSwapControls();
}));

document.querySelectorAll("[data-swap-mode]").forEach((button) => button.addEventListener("click", () => {
  const nextMode = button.dataset.swapMode;
  if (nextMode !== state.swapMode) {
    const amount = byId("amount-in").value;
    byId("amount-in").value = byId("minimum-output").value;
    byId("minimum-output").value = amount;
  }
  state.swapMode = nextMode;
  document.querySelectorAll("[data-swap-mode]").forEach((item) => {
    item.classList.toggle("active", item === button);
  });
  updateSwapControls();
}));

document.querySelectorAll("[data-maker-side]").forEach((button) => button.addEventListener("click", () => {
  state.makerSide = button.dataset.makerSide;
  document.querySelectorAll("[data-maker-side]").forEach((item) => item.classList.toggle("active", item === button));
}));

document.querySelectorAll("[data-chart-interval]").forEach((button) => button.addEventListener("click", async () => {
  state.chartInterval = button.dataset.chartInterval;
  document.querySelectorAll("[data-chart-interval]").forEach((item) => {
    const active = item === button;
    item.classList.toggle("active", active);
    item.setAttribute("aria-selected", String(active));
  });
  await refreshCandles();
}));

byId("market-chart-canvas").addEventListener("mousemove", (event) => {
  if (state.candles.length === 0) return;
  const canvas = event.currentTarget;
  const width = canvas.getBoundingClientRect().width;
  const plotLeft = 8;
  const plotRight = width - 48;
  const slot = (plotRight - plotLeft) / state.candles.length;
  state.chartHoverIndex = Math.max(
    0,
    Math.min(state.candles.length - 1, Math.floor((event.offsetX - plotLeft) / slot)),
  );
  state.chartPointerX = event.offsetX;
  renderMarketChart();
});
byId("market-chart-canvas").addEventListener("mouseleave", () => {
  state.chartHoverIndex = null;
  renderMarketChart();
});

for (const id of ["amount-in", "limit-price"]) byId(id).addEventListener("input", scheduleQuote);
byId("refresh-depth").addEventListener("click", refreshMarketData);
byId("market-search").addEventListener("input", (event) => renderMarkets(event.target.value));
byId("wallet-button").addEventListener("click", openWalletDialog);
byId("faucet-button").addEventListener("click", openFaucetDialog);
byId("faucet-dialog-close").addEventListener("click", () => faucetDialog.close());
byId("claim-apt").addEventListener("click", claimApt);
byId("claim-trading-tokens").addEventListener("click", claimTradingTokens);
byId("wallet-dialog-close").addEventListener("click", () => walletDialog.close());
byId("disconnect-wallet").addEventListener("click", disconnectWallet);

byId("swap-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    const amount = validateInteger(byId("amount-in").value.trim(), state.swapMode === "exact_out" ? "Amount out" : "Amount in");
    const guard = validateInteger(
      byId("minimum-output").value.trim(),
      state.swapMode === "exact_out" ? "Maximum input" : "Minimum output",
    );
    const args = [
      state.marketId,
      state.swapMode === "exact_out" ? true : state.swapSide === "buy",
      amount,
      guard,
      validateInteger(byId("limit-price").value.trim(), "Limit price"),
      20,
    ];
    const result = await submitEntry(state.swapMode === "exact_out" ? "swap_exact_out" : "swap_exact_in", args);
    if (result) await refreshMarketData();
  } catch (error) { setStatus(errorMessage(error, "Swap submission failed"), "error"); }
});

byId("maker-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    const clientOrderId = byId("client-order-id").value.trim();
    const args = [
      state.marketId,
      validateInteger(byId("maker-price").value.trim(), "Price"),
      validateInteger(byId("maker-size").value.trim(), "Size"),
      state.makerSide === "bid",
      byId("post-only").checked,
      clientOrderId,
      Number(validateInteger(byId("maker-match-limit").value.trim(), "Max matches")),
    ];
    const result = await submitEntry("place_limit_order_with_client_id", args);
    if (result) await refreshMarketData();
  } catch (error) { setStatus(errorMessage(error, "Order submission failed"), "error"); }
});

byId("cancel-button").addEventListener("click", async () => {
  const clientOrderId = byId("cancel-client-id").value.trim();
  if (!clientOrderId) return setStatus("Enter a client order ID", "error");
  const result = await submitEntry("cancel_order_by_client_id", [state.marketId, clientOrderId]);
  if (result) await refreshMarketData();
});

byId("settings-button").addEventListener("click", () => settingsDialog.showModal());
byId("settings-form").addEventListener("submit", (event) => {
  if (event.submitter?.value === "cancel") return;
  event.preventDefault();
  const previousNetwork = state.network;
  state.moduleAddress = byId("module-address").value.trim();
  state.apiBase = byId("api-base").value.trim().replace(/\/$/, "");
  state.network = normalizeNetwork(byId("network-input").value);
  localStorage.setItem("aptos-clob-swap-settings", JSON.stringify({
    moduleAddress: state.moduleAddress,
    apiBase: state.apiBase,
    network: state.network,
    marketId: state.marketId,
  }));
  byId("network-label").textContent = networkLabel(state.network);
  settingsDialog.close();
  if (previousNetwork !== state.network) {
    window.location.reload();
    return;
  }
  refreshMarketData();
});

byId("market-select").addEventListener("change", (event) => {
  selectMarket(event.target.value);
});

async function applyRuntimeDeployment() {
  try {
    const response = await fetch("/v1/config");
    if (!response.ok) return;
    const deployment = await response.json();
    if (!deployment.configured) return;
    if (/^0x[0-9a-fA-F]+$/.test(deployment.moduleAddress)) {
      state.moduleAddress = deployment.moduleAddress;
    }
    state.network = normalizeNetwork(deployment.network);
    state.restUrl = deployment.restUrl ?? state.restUrl;
    state.faucetUrl = deployment.faucetUrl ?? "";
    state.aptFaucetAmount = deployment.aptFaucetAmount ?? state.aptFaucetAmount;
    state.assets = deployment.assets ?? null;
    const configuredMarkets = Array.isArray(deployment.markets)
      ? deployment.markets
      : deployment.market ? [deployment.market] : [];
    if (configuredMarkets.length > 0) {
      state.markets = configuredMarkets.map((market) => ({
        id: String(market.id),
        baseSymbol: market.baseSymbol ?? deployment.assets?.base?.symbol ?? "BASE",
        quoteSymbol: market.quoteSymbol ?? deployment.assets?.quote?.symbol ?? "QUOTE",
        priceScale: String(market.priceScale ?? "100"),
        enabled: market.enabled !== false,
      }));
      if (!state.markets.some((market) => market.id === state.marketId)) state.marketId = state.markets[0].id;
    }
  } catch {
    // The frontend also runs without a deployment config.
  }
}

async function bootstrap() {
  await applyRuntimeDeployment();
  byId("module-address").value = state.moduleAddress;
  byId("api-base").value = state.apiBase;
  byId("network-input").value = state.network;
  byId("network-label").textContent = networkLabel(state.network);
  const marketSelect = byId("market-select");
  marketSelect.replaceChildren(...state.markets.map((market) => {
    const option = document.createElement("option");
    option.value = market.id;
    option.textContent = marketPair(market);
    return option;
  }));
  syncMarketLabels();
  renderMarkets("");
  initializeWalletAdapter();
  updateSwapControls();
  await refreshMarketData();
  window.clearInterval(state.marketTimer);
  state.marketTimer = window.setInterval(refreshMarketData, 3_000);
  new ResizeObserver(renderMarketChart).observe(byId("market-chart-canvas"));
}

bootstrap();
