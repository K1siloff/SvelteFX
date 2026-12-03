# Architecture decisions

Each change to the forked core (`packages/svelte`) and each rule that shapes the project is recorded here as a short decision record: context, decision, consequences. A record is never rewritten; a later record supersedes it.

| #                                              | Decision                                                         | Status   |
| ---------------------------------------------- | ---------------------------------------------------------------- | -------- |
| [0001](0001-keep-the-svelte-package-name.md)   | The forked core keeps the package name `svelte`                  | accepted |
| [0002](0002-fivem-code-outside-the-core.md)    | FiveM-specific code lives outside the core                       | accepted |
| [0003](0003-development-only-devtools-hook.md) | DevTools reach runtime internals through a development-only hook | accepted |
| [0004](0004-production-builds-are-checked.md)  | Production builds are checked for development instrumentation    | accepted |
| [0005](0005-lazy-batch-collections.md)         | Batches share empty collections until they write to them         | accepted |

## Rules for changes that affect standard Svelte semantics

Standard Svelte 5 code must compile and behave as it does with upstream at the base in [`UPSTREAM`](../../UPSTREAM) ([compatibility policy](../compatibility.md)). A change to `packages/svelte` therefore follows these rules:

1. **Prefer anything else.** Use the first extension point that works ([instrumentation.md](../architecture/instrumentation.md#extension-points)): a package on the public API, an action or attachment, build tooling, the development hook. A core change needs a decision record explaining why none of them is enough.
2. **No silent semantic change.** Behaviour visible to standard code (what renders, when effects run, which errors and warnings appear, the public types) does not change. An intentional difference is listed in the table of [compatibility.md](../compatibility.md) with its reason and version, and has a decision record.
3. **Development-only by default.** Instrumentation sits behind `DEV` (runtime) or `dev: true` (compiler) and is covered by `scripts/check-production.mjs`.
4. **Upstream's tests stay green, unchanged.** The complete upstream suite runs on every pull request; a fork change never edits an upstream test to make it pass. The change adds its own tests next to them.
5. **Measured.** A change meant to be faster or smaller comes with the benchmark or size check that shows it (`benchmarks/nui`, `scripts/check-treeshake.mjs`, `pnpm bench`), before and after.
6. **Easy to merge upstream changes into.** Fork code is kept in its own files where possible (`dev/sveltefx-devtools.js`), with call sites marked `// SvelteFX:` so an upstream merge conflict is easy to recognise.
7. **Upstream first for bugs.** A bug in upstream code is fixed upstream when possible and arrives through synchronisation ([upstream.md](../upstream.md)); a fork-only fix is marked and dropped once upstream has its own.
