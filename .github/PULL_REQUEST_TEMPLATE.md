### What this changes

<!-- The problem solved and how. Link the issue if there is one. -->

### Kind of change

- [ ] SvelteFX package or tooling (`packages/fivem-bridge`, `packages/vite-plugin`, `examples`, `benchmarks`, `docs`, `scripts`)
- [ ] Forked core (`packages/svelte`): commit scope `fork(<area>)`, and an entry in `docs/compatibility.md` if behaviour differs from upstream
- [ ] Upstream sync (`upstream-sync/<date>` branch, see `docs/upstream.md`)

### Checklist

- [ ] Title prefixed with `feat:`, `fix:`, `perf:`, `docs:`, `chore:` or `fork(<area>):`
- [ ] Tests added or updated (`pnpm test`, and `pnpm test:lua` for `sveltefx.lua`)
- [ ] `pnpm lint` and `pnpm -r check` pass
- [ ] Performance-sensitive change: `pnpm bench:nui` results before and after are in the description
- [ ] Public API change: documented, with a changeset (`pnpm changeset`)
