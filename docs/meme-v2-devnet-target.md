# Meme V2 Devnet Target Evidence

This check freezes the Devnet environment that the combined CLOB and Meme V2
package is expected to upgrade. It is read-only and never loads an Aptos
profile, private key, or transaction signer.

## Generate

From `offchain/`:

```bash
npm run build:meme-v2-devnet-target-evidence -- \
  --output ../docs/evidence/meme-v2-devnet-target-readiness.json
```

The command:

1. Reads the configured `.devnet/deployment.json`.
2. Reads the live Devnet ledger once.
3. Pins every subsequent resource and module request to that ledger version.
4. Reads the target account's `0x1::code::PackageRegistry`.
5. Verifies the `AptosClobSwap` package uses upgrade policy `1`
   (`compatible`).
6. Verifies the required existing CLOB modules belong to that package.
7. Reads all required `0x5` AptosTrading and `0x7` AptosExperimental modules.
8. Records bytecode SHA-256, canonical ABI SHA-256, and the full contract of
   every required function.

Only the official `https://api.devnet.aptoslabs.com` hostname is trusted by
default. A third-party HTTPS RPC must be approved by exact hostname:

```bash
--allow-rpc-host rpc.example.com
```

An optional bearer token can be read from `--api-key-file`. Its contents are
never written to evidence.

## Captured Target

The committed snapshot was observed at ledger version `91827992`:

| Field | Observed value |
| --- | --- |
| Network / Chain ID | Devnet / `243` |
| Package address | `0x57d55cd7b34522864b38d03b5858ae59b79fa2a6bd38f99ed5281474f4acdbc1` |
| Package name | `AptosClobSwap` |
| Upgrade policy | `compatible (1)` |
| Upgrade number | `1` |
| Existing package modules | 8 |
| Required CLOB modules | Present |
| Required `0x5` ABI | Compatible |
| Required `0x7` ABI | Compatible |
| Meme V2 modules already present | No |
| Evidence checks | `38/38` |

The target is therefore technically eligible for a compatible package upgrade.
This does not publish Meme V2 and does not approve the upgrade. The source
audit, Devnet canary, recovery exercise, and release gate remain separate
requirements.

## Upgrade Policy Meaning

The policy values come from `0x1::code::UpgradePolicy`:

| Value | Name | Meme V2 interpretation |
| ---: | --- | --- |
| `0` | arbitrary | Rejected as an unsafe target |
| `1` | compatible | Required for the planned upgrade |
| `2` | immutable | Rejected because the existing package cannot be upgraded |

The on-chain policy can only be strengthened. A future change to immutable
would permanently close this upgrade path.

## Evidence Lifetime

Devnet may reset or republish framework dependencies. Re-run this command:

- immediately before package publication;
- after a Devnet reset or Chain ID change;
- when the target package upgrade number changes;
- when any required `0x5`/`0x7` bytecode or ABI hash changes.

Do not silently replace a reviewed snapshot. Save the new ledger version and
diff its package policy, source digest, module hashes, and function contracts.
