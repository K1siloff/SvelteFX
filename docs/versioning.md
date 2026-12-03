# Package naming and versioning

## Naming strategy

| Package                                           | Name                                                       | Why                                                                                                                                                                                                                                                                                                             |
| ------------------------------------------------- | ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Forked compiler and runtime (`packages/svelte`)   | `svelte` in the workspace, published as `@sveltefx/svelte` | Every Svelte tool looks the package up by the name `svelte` and checks its version. Keeping that name in the workspace, and installing the published package under it, avoids breaking `vite-plugin-svelte`, `svelte-check`, editor tooling and SvelteKit. The npm name `svelte` belongs to the Svelte project. |
| FiveM bridge (`packages/fivem-bridge`)            | `@sveltefx/fivem-bridge`                                   | SvelteFX-only code.                                                                                                                                                                                                                                                                                             |
| Vite plugin (`packages/vite-plugin`)              | `@sveltefx/vite`                                           | SvelteFX-only code.                                                                                                                                                                                                                                                                                             |
| Future packages (state, router, forms, devtools…) | `@sveltefx/<name>`                                         | One scope for everything SvelteFX adds.                                                                                                                                                                                                                                                                         |

Applications use the forked compiler and runtime by aliasing the `svelte` dependency to the SvelteFX build once it is published, for example `"svelte": "npm:@sveltefx/svelte@^5.60.0-fx.1"`. Until then they use the workspace or a git dependency. The alias keeps the `svelte` import name, so application code and tooling do not change.

## Versions

- **Forked core**: `<upstream version>-fx.<n>`, for example `5.60.0-fx.1`. The upstream part says which Svelte release it is based on; `fx.<n>` counts SvelteFX releases on that base. The exact upstream commit is in [`UPSTREAM`](../UPSTREAM).
- **`@sveltefx/*` packages**: independent semantic versions, starting at `0.1.0`.
- **Bridge protocol**: an integer (`1` today) shared by the TypeScript and Lua halves; see [compatibility.md](compatibility.md).

## Releases

- Changes that affect a published package carry a [changeset](https://github.com/changesets/changesets) (`pnpm changeset`), which becomes the changelog entry.
- The release workflow inherited from upstream only runs on `sveltejs/svelte`; SvelteFX releases are cut manually from `main` until a SvelteFX release workflow is added.
- A release lists: the upstream base commit, the intentional differences from upstream, and the benchmark results of that commit.

## Release checklist

1. **Upstream**: `node scripts/upstream-watch.mjs`. Merge upstream security fixes first (`scripts/upstream-sync.mjs --merge`, see [upstream.md](upstream.md)); `UPSTREAM` then names the new base.
2. **Green main**: the last `pnpm ship` passed and CI is green on that commit, including `check:compiler` (compiler output identical to the upstream base) and `check-production` (no development code in production builds).
3. **Dependencies**: `pnpm audit --prod` reports nothing. Licenses: each published package contains `LICENSE.md`.
4. **Benchmarks**: `pnpm bench:nui` run on the release commit and committed; the release notes quote `benchmarks/nui/results/latest.md`.
5. **In game**: each example resource started in FiveM (GTA V Enhanced): page loads, Lua and page messages, focus given and released, `restart <resource>` leaves no cursor, glass shows the game. Note `navigator.userAgent` from the NUI DevTools in the release notes.
6. **Versions**: `pnpm changeset version`. The forked core takes `<upstream version>-fx.<n>`; `@sveltefx/*` packages follow their changesets.
7. **Tag and notes**: tag `v<version>` on `main`; the GitHub release lists the upstream base commit, the intentional differences ([compatibility.md](compatibility.md)), the benchmark table and the Chromium version tested. Attach the example resources: `pnpm build && pnpm build:examples && pnpm pack:examples` writes `release/<resource>.zip`, each a folder to drop into `resources/` (built page, `sveltefx.lua`, manifest, Lua).
8. **Publish**: `pnpm -r publish --access public` from a clean checkout of the tag (the `@sveltefx` npm scope must belong to the project).

Security fixes follow the same steps as a patch release, without waiting for other changes ([SECURITY.md](../SECURITY.md)).
