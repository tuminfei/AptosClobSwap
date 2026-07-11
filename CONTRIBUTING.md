# Contributing

This is an open AI-assisted project. Contributions should keep the implementation small, testable, and easy to audit.

## Working Rules

- Prefer small pull requests with one clear purpose.
- Keep Move modules focused on one responsibility.
- Add tests with every behavioral change.
- Avoid introducing new dependencies unless the benefit is concrete.
- Do not modify Aptos framework source from this package without a separate explicit task.
- Treat vault, settlement, fee, and balance accounting as security-sensitive.

## Coding Guidelines

- Use `snake_case` for module and function names.
- Use `CamelCase` for struct and enum names.
- Use `UPPER_SNAKE_CASE` for constants.
- Prefer checked arithmetic or explicit bounds before arithmetic.
- Keep public entry functions thin and delegate logic to internal helpers.
- Keep error codes documented near the module that defines them.

## AI Agent Workflow

Before editing:

1. Read `README.md`, `docs/architecture.md`, and `TODO.md`.
2. Identify the milestone and task IDs being changed.
3. Inspect the relevant `0x5::aptos_trading` or `0x7::aptos_experimental` reference modules.

After editing:

1. Run package tests when Move source exists.
2. Update `TODO.md` for completed or newly discovered work.
3. Add notes to `docs/implementation-plan.md` if the architecture changes.

For `offchain/` changes, keep chain-sized integers as decimal strings at API boundaries, use `BigInt` internally, and add `node:test` coverage for rounding or order-book traversal changes.

For `frontend/` changes, verify both desktop and mobile layouts, preserve decimal-string transaction values, and keep wallet-specific behavior behind the submission helper.

## Commit Message Format

Use this format:

```text
[clob-swap] Brief description

- Detail 1
- Detail 2
```
