# Tracking upstream Svelte

SvelteFX is a direct fork of [sveltejs/svelte](https://github.com/sveltejs/svelte). Its value depends on staying close to upstream, so synchronisation is a routine task, not an exceptional one.

## Current base

The exact upstream commit is recorded in [`UPSTREAM`](../UPSTREAM) at the repository root:

|                                |                                                                                   |
| ------------------------------ | --------------------------------------------------------------------------------- |
| Upstream commit                | `9b9446f84` — fix: decode illegal numeric character references as U+FFFD (#19550) |
| Package version at that commit | `svelte@5.60.0`, plus 28 later upstream commits not yet released on npm           |
| Recorded on                    | 2026-12-03                                                                        |

Every SvelteFX release names the upstream commit it is built on, copied from `UPSTREAM`.

## Remotes and branches

| Name       | Points to           | Use                                                                                                  |
| ---------- | ------------------- | ---------------------------------------------------------------------------------------------------- |
| `origin`   | `K1siloff/SvelteFX` | the fork; every change is pushed here                                                                |
| `upstream` | `sveltejs/svelte`   | read-only: its push URL is set to `DISABLED-read-only` so nothing can be pushed to Svelte by mistake |

- `main` is the SvelteFX development branch. It only changes through pull requests.
- Feature work happens on `sveltefx/<topic>` branches.
- Upstream synchronisation happens on `upstream-sync/<date>` branches.

`node scripts/upstream-sync.mjs` adds the `upstream` remote when it is missing and always resets its push URL.

## Synchronisation process

1. Check how far behind upstream the fork is:

   ```sh
   node scripts/upstream-sync.mjs
   ```

2. Merge upstream into a dedicated branch (the working tree must be clean):

   ```sh
   node scripts/upstream-sync.mjs --merge
   ```

   The script creates `upstream-sync/<date>`, merges `upstream/main` with a merge commit named `upstream: merge sveltejs/svelte@<sha>`, and records the new base in `UPSTREAM`. It never pushes.

3. Resolve conflicts if any. A conflict in `packages/svelte` means SvelteFX modified the same code as upstream: re-read the SvelteFX change's decision record (see below) before choosing a resolution.

4. Verify: `pnpm install && pnpm build && pnpm test`, then the NUI benchmarks if the runtime changed (`pnpm bench:nui`).

5. Open a pull request into `main`. Its description lists notable upstream changes (security fixes first).

Upstream security fixes are merged as soon as they are published, without waiting for the next routine sync.

## Recording changes

To keep upstream-derived code and SvelteFX work separable in history:

- Merges from upstream are merge commits titled `upstream: …`, never squashed or rebased, so `git log --first-parent` shows SvelteFX's own history and upstream commits keep their original hashes.
- SvelteFX commits use a scope that says what they touch:
  - `fork(<area>): …` for a change to upstream-derived code in `packages/svelte` (compiler, runtime, reactivity). These need tests, a benchmark when performance is involved, and an entry in [compatibility.md](compatibility.md) if behaviour differs from upstream.
  - `feat(<package>)`, `fix(<package>)`, `docs`, `bench`, `ci`, `chore` for SvelteFX-only code (`packages/fivem-bridge`, `packages/vite-plugin`, `examples`, `benchmarks`, `docs`, `scripts`).
- `git log --first-parent --grep '^fork('` lists every deliberate change to the forked core.

There are currently **no changes to `packages/svelte`**: the compiler and runtime are identical to the upstream base.
