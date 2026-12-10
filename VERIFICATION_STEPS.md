# VERIFICATION_STEPS

How to verify a change in **rakuta-pi-sdk** before claiming it is done
(FULL.md §26.7 — "evidence before claims, always").

## Minimum bar for any change

```bash
npm run check                 # 1. lint + types clean
npm run test                  # 2. full suite green (no skipped, no xfail)
npm run architecture-check    # 3. boundaries intact
npm run quality-budget        # 4. ratchet: no new >20-line / >10-complexity functions
```

## Full bar (what CI runs — `.github/workflows/ci.yml`, job `quality`)

```bash
npm run lint                  # lint
npx tsc --noEmit              # explicit type-check
npm run test -- --coverage    # suite + coverage
npm run coverage-gate         # all four metrics >= 80% (measured)
npm run secret-scan           # Gate 14
npm audit --audit-level=moderate
npm run architecture-check    # Gate 5/26-adjacent boundary enforcement
npm run quality-budget        # Gate 5 ratchet
npm run compliance-check      # Gate 15
npm run config-check          # Gate 25
npm run build                 # Gates 3-4
```

Equivalent one-liner: `make all-gates` (also runs integration/contract/
chaos/stress/packaging/sign-off gates).

## When your change touches the CLI surface

```bash
npm run build
npx tsx scripts/cli-smoke.ts --suite=integration
npx tsx scripts/cli-smoke.ts --suite=contract
npx tsx scripts/cli-smoke.ts --suite=performance
npx tsx scripts/chaos-check.ts
```

## When your change touches session storage

```bash
node_modules/.bin/vp test run src/tests/session-cli.test.ts
npx tsx scripts/stress-check.ts     # concurrent creates, shared registry invariants
```

## When you touch a gate script itself

The gate must prove it can fail — a positive-control test exists for the
architecture gate (`src/tests/architecture-config.test.ts`: planted violations
must be caught) and the quality-budget measurement library
(`src/tests/quality-budget.test.ts`: planted violations must be measured).
Run those, and for new gates add the equivalent **before** trusting them.

## Release verification (Gate 27 sign-off)

1. `make all-gates` → EXIT 0.
2. `docs/SIGN_OFF_CHECKLIST.md` completed with the 5 approver sections
   (Tech Lead · Security · SRE · Product Owner · QA).
3. `npm pack --dry-run` content audit passes (`npm run package-audit`).
4. Version bumped (SemVer 2.0) and `CHANGELOG.md` updated.

## Interpreting results honestly

- Gate verdicts are exit codes / parsed structures. Never "the output looked fine".
- A gate that prints but cannot fail is a stub — it must carry a dated
  justification and a revisit trigger (`Makefile`, N/A gates) or be fixed.
- If a gate crashes (non-zero exit ≠ the gate's own verdict), the gate is broken:
  fix the gate first, then re-run — do not report the pre-fix numbers.