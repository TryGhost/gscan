# AGENTS.md

## Purpose

GScan validates Ghost themes for compatibility with Ghost versions v1-v7. It can run as:
- A library (`packages/gscan/lib/index.js`)
- A CLI (`packages/gscan/bin/cli.js`)

The repository is a pnpm workspace. `packages/gscan` is the published `gscan`
package (library + CLI). The workspace root holds only shared lint/test tooling.
The hosted gscan.ghost.org web app has been retired; the domain redirects to
https://docs.ghost.org/themes/gscan.

## Tech Stack

- Node.js (supported: `^22.13.1 || ^24.0.0`)
- pnpm workspaces
- CommonJS modules
- Vitest with V8 coverage
- ESLint for linting

## Quick Start

```bash
pnpm install
pnpm test
pnpm lint
```

Run CLI checks:

```bash
./packages/gscan/bin/cli.js /path/to/theme
./packages/gscan/bin/cli.js -z /path/to/theme.zip
./packages/gscan/bin/cli.js /path/to/theme --v6
```

## Repository Map

All library paths below are relative to `packages/gscan/`:

- `lib/checker.js`: orchestrates loading theme input and running checks
- `lib/checks/`: rule checks (auto-loaded)
- `lib/ast-linter/`: Handlebars AST parser and rules
- `lib/specs/v1.js` ... `lib/specs/v7.js`: version-specific rule metadata
- `lib/format.js`: transforms results for CLI/web output
- `test/*.test.js`: tests for checks and core behavior
- `test/fixtures/themes/`: fixture themes used by tests

## Working Rules

- Keep implementations consistent with existing CommonJS style.
- Prefer minimal, targeted edits over broad refactors.
- Add or update tests for behavior changes.
- Run `pnpm test` and `pnpm lint` before finalizing significant changes.
- Do not change rule code identifiers unless explicitly requested; they are user-facing and versioned.

## Adding a New Check

All paths are relative to `packages/gscan/`:

1. Add check file in `lib/checks/` (auto-loaded by checker).
2. Define corresponding rule metadata in each relevant version spec under `lib/specs/`.
3. Add fixtures under `test/fixtures/themes/`.
4. Add test coverage in `test/*.test.js`.
5. Update any strict pass-count assertions in `test/checker.test.js` if needed.

## Common Pitfalls

- Missing rule metadata in one spec can break formatting and test output.
- `packages/gscan/test/checker.test.js` contains exact expectations and may need synchronized updates.
- Path handling should remain cross-platform; reuse utilities in `packages/gscan/lib/utils/`.
- `packages/gscan` ships to npm and into Ghost; keep its dependencies lean.
