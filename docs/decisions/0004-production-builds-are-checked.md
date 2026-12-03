# 0004. Production builds are checked for development instrumentation

**Status:** accepted, 2026-12.

## Context

Decision 0003 and the kit's DevTools depend on development code disappearing from production builds (`DEV` false, `dev: false`). A dependency resolution mistake, a misconfigured Vite condition or a missing guard would ship the instrumentation silently, with its cost and its file names.

## Decision

`scripts/check-production.mjs` runs in CI and before every push to `main` (`pnpm ship`). It searches the production build of every example for the runtime hook, the DevTools panel, the leak detection and component file names, and builds `examples/kit` in development mode to prove each of those markers is found there (so the check cannot pass by looking for the wrong strings).

## Consequences

- Shipping development code to players fails the build instead of going unnoticed.
- A new piece of instrumentation adds its marker to the script.
