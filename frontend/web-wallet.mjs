import {
  Account,
  Aptos,
  AptosConfig,
  Ed25519PrivateKey,
  Network,
} from "@aptos-labs/ts-sdk";
import { createWebWalletSessionWithSdk } from "./web-wallet-utils.mjs";

export {
  isRecoverableSimulationError,
  normalizeWebWalletRpcUrl,
  submitWebWalletEntry,
  verifyWebWalletSession,
  webWalletMaxGasAmount,
  webWalletNetworkAcceptsChainId,
  webWalletSimulationPayload,
} from "./web-wallet-utils.mjs";

export function createWebWalletSession(settings) {
  return createWebWalletSessionWithSdk(settings, {
    Account,
    Aptos,
    AptosConfig,
    Ed25519PrivateKey,
    Network,
  });
}
