import {
  Account,
  Aptos,
  AptosConfig,
  Ed25519PrivateKey,
  Network,
} from "@aptos-labs/ts-sdk";
import { fetchDependencyReport } from "../src/network-deps.js";

function accountFromKey(value) {
  return Account.fromPrivateKey({ privateKey: new Ed25519PrivateKey(value) });
}

function accountKey(account) {
  return account.accountAddress.toString().toLowerCase();
}

export class BotChain {
  constructor(config, log) {
    this.config = config;
    this.log = log;
    this.aptos = new Aptos(new AptosConfig({
      network: config.network === "local" ? Network.CUSTOM : Network.DEVNET,
      fullnode: config.restUrl,
      clientConfig: { http2: false },
    }));
    this.maker = config.mode === "live" ? accountFromKey(config.makerPrivateKey) : null;
    this.taker = config.mode === "live" ? accountFromKey(config.takerPrivateKey) : null;
    this.accountQueues = new Map();
    this.moduleNames = null;
    this.dependencyReport = null;
  }

  async preflight(requiredModules, worker) {
    if (this.config.mode === "dry-run") {
      this.log("preflight", {
        worker,
        mode: "dry-run",
        quoteApi: this.config.quoteApi,
      });
      return;
    }
    if (!this.dependencyReport) {
      this.dependencyReport = await fetchDependencyReport(
        this.config.restUrl,
        (url, init) => fetch(url, {
          ...init,
          signal: AbortSignal.timeout(15_000),
        }),
      );
    }
    if (
      Number(this.dependencyReport.chainId) !== this.config.chainId
      || !this.dependencyReport.compatible
    ) {
      throw new Error(
        `Live bot requires compatible ${this.config.network} chain ID ${this.config.chainId}`,
      );
    }
    if (!this.moduleNames) {
      const response = await fetch(
        `${this.config.restUrl}/accounts/${this.config.moduleAddress}/modules`,
        { signal: AbortSignal.timeout(15_000) },
      );
      if (!response.ok) {
        throw new Error(`BOT_MODULE_ADDRESS is not published on ${this.config.network}`);
      }
      const modules = await response.json();
      this.moduleNames = new Set(modules.map((module) => module.abi?.name).filter(Boolean));
    }
    const missing = requiredModules.filter((moduleName) => !this.moduleNames.has(moduleName));
    if (missing.length > 0) {
      throw new Error(`BOT_MODULE_ADDRESS is missing modules: ${missing.join(", ")}`);
    }
    this.log("preflight", {
      worker,
      mode: "live",
      network: this.config.network,
      chainId: this.dependencyReport.chainId,
      maker: this.maker.accountAddress.toString(),
      taker: this.taker.accountAddress.toString(),
      modules: requiredModules,
    });
  }

  view(moduleName, functionName, args = []) {
    return this.viewAt(
      `${this.config.moduleAddress}::${moduleName}::${functionName}`,
      args,
    );
  }

  viewAt(functionId, args = [], typeArguments = []) {
    return this.aptos.viewJson({
      payload: {
        function: functionId,
        typeArguments,
        functionArguments: args,
      },
    });
  }

  submit(account, moduleName, functionName, args) {
    if (this.config.mode === "dry-run") {
      return this.submitNow(account, moduleName, functionName, args);
    }
    const key = accountKey(account);
    const previous = this.accountQueues.get(key) ?? Promise.resolve();
    const operation = previous
      .catch(() => {})
      .then(() => this.submitNow(account, moduleName, functionName, args));
    this.accountQueues.set(key, operation);
    return operation.finally(() => {
      if (this.accountQueues.get(key) === operation) this.accountQueues.delete(key);
    });
  }

  async submitNow(account, moduleName, functionName, args) {
    const payload = {
      function: `${this.config.moduleAddress}::${moduleName}::${functionName}`,
      typeArguments: [],
      functionArguments: args,
    };
    if (this.config.mode === "dry-run") {
      this.log("dry_run_transaction", { module: moduleName, function: functionName, args });
      return { hash: `dry-run-${moduleName}-${functionName}`, success: true, events: [] };
    }

    const transaction = await this.aptos.transaction.build.simple({
      sender: account.accountAddress,
      data: payload,
      options: { maxGasAmount: this.config.maxGasAmount },
    });
    const simulationPromise = this.aptos.transaction.simulate.simple({
      signerPublicKey: account.publicKey,
      transaction,
    });
    let timeout;
    let simulation;
    try {
      [simulation] = await Promise.race([
        simulationPromise,
        new Promise((_, reject) => {
          timeout = setTimeout(() => {
            const error = new Error(
              `Simulation timed out after ${this.config.simulationTimeoutMs} ms`,
            );
            error.code = "BOT_SIMULATION_TIMEOUT";
            reject(error);
          }, this.config.simulationTimeoutMs);
        }),
      ]);
    } catch (error) {
      if (error.code !== "BOT_SIMULATION_TIMEOUT" || this.config.network !== "local") {
        throw error;
      }
      this.log("local_simulation_timeout", { module: moduleName, function: functionName });
    } finally {
      clearTimeout(timeout);
    }
    if (simulation && !simulation.success) {
      throw new Error(`Simulation failed: ${simulation.vm_status}`);
    }
    const pending = await this.aptos.signAndSubmitTransaction({ signer: account, transaction });
    const executed = await this.aptos.waitForTransaction({ transactionHash: pending.hash });
    if (!executed.success) throw new Error(`Transaction failed: ${executed.vm_status}`);
    this.log("transaction_committed", {
      module: moduleName,
      function: functionName,
      hash: executed.hash,
    });
    return executed;
  }
}

export function findEvent(transaction, suffix) {
  return transaction.events?.find((event) => event.type.endsWith(suffix)) ?? null;
}
