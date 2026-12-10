# DEVELOPMENT

Local setup and day-to-day development for **rakuta-pi-sdk** (the Rakuta coding-agent CLI/SDK, command name `rakuta`).

## Prerequisites

- **Node.js ≥ 22.19.0** (`engines` in `package.json`; `.nvmrc` pins the CI version). The `@earendil-works/pi-*` dependencies warn (EBADENGINE) on older runtimes.
- npm (lockfile committed — `npm ci`, never `npm install`, for reproducible trees).

## Setup

```bash
git clone <repo> && cd rakuta
npm ci          # frozen lockfile install
npm run build   # produces dist/ (the published artifact)
```

`dist/` is a build output and is not committed. The published package (`files: ["dist"]`) contains **no TypeScript sources** — the whole product is the bundle in `dist/cli.mjs` plus `package.json`, `README.md`, `LICENSE`.

## Daily commands

| Task | Command |
|---|---|
| Lint | `npm run lint` |
| Lint + types | `npm run check` |
| Run tests | `npm run test` |
| Tests + coverage | `npm run test -- --coverage` |
| Build | `npm run build` |
| Full gate pipeline (27 gates) | `make all-gates` |
| Fast local gates (tier 1–8) | `make quick` |
| Quality + security + compliance | `make quality` |

## Quality gates

Every change passes the local 27-gate pipeline before it is pushed (`make all-gates`).
Gate results are verdicts (exit codes / parsed output), never vibes:

```
Source Hygiene → Dependency Freeze → Clean Build → Artifact Verification →
Static Analysis → Type/Schema → Unit Test → Coverage Gate (≥80%) →
Integration → Contract → Migration(N/A) → Seed(N/A) → Security Scan →
Secrets Scan → Compliance → License → Performance → Stress → Endurance(N/A) →
Spike(N/A) → Chaos → Circuit Breaker(N/A) → Retry(N/A) → Observability →
Config → Packaging → Sign-off
```

N/A gates carry dated justification + revisit trigger in the `Makefile` (FULL.md §20.10).

## Runtime & environment

- The CLI reads its agent directory from `PI_CODING_AGENT_DIR` (default `~/.pi/agent`). Sessions live under `<agentDir>/sessions/<cwd-slug>/` (see `DATABASE.md`).
- Tracing activates when the optional dependency `@opentelemetry/api` is installed (see `src/extensions/utils/tracing.ts`); without it, spans are a no-op.
- The CLI runs natively; no Docker is required for development or gates.

## Architecture enforcement

`npm run architecture-check` (dependency-cruiser v18) enforces the boundaries that exist in this codebase — see `docs/ADRs/ADR-0001-architecture-boundaries.md` for why the layering rules are calibrated here and which boundaries are intentionally review-enforced instead of mechanically enforced.

## Code style

- TypeScript `strict: true`, ESM (`"type": "module"`) — **`__dirname` is not available; use `fileURLToPath(new URL('.', import.meta.url))`** (the bare-`__dirname`/bare-`require`-in-ESM class of bug has bitten this repo before).
- Errors: no `console.*` in `src/` production code — use `src/logger.ts` or `src/extensions/utils/logger.ts` (Gate 1 enforces; diagnostics go to stderr, stdout stays machine-parseable).
- Conventional Commits (`feat:`, `fix:`, `refactor:`, ...). Pre-commit hooks (husky) run the full check + test suite.