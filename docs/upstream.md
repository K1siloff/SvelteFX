# Tracking upstream Svelte

SvelteFX is a direct fork of [sveltejs/svelte](https://github.com/sveltejs/svelte). Its value depends on staying close to upstream, so synchronisation is a routine task, not an exceptional one.

## Current base

The exact upstream commit is recorded in [`UPSTREAM`](../UPSTREAM) at the repository root:

|                                |                                                                                 |
| ------------------------------ | ------------------------------------------------------------------------------- |
| Upstream commit                | `5a759b415` — fix: hydrate async components with CSS custom properties (#19356) |
| Package version at that commit | `svelte@5.60.1`, plus 6 later upstream commits not yet released on npm          |
| Recorded on                    | 2026-12-03                                                                      |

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

## Watching upstream

Every Monday the [Upstream watch](../.github/workflows/upstream-watch.yml) workflow runs `node scripts/upstream-watch.mjs --markdown` and writes the upstream commits SvelteFX does not have yet in the run summary, with a warning when there are some. If the repository has issues enabled, it also keeps one open issue, **Upstream Svelte updates**, with the same list. It sorts them by what they change for a NUI page:

| Group                          | Meaning                                                                     |
| ------------------------------ | --------------------------------------------------------------------------- |
| Client runtime                 | code that runs in the NUI page (`internal/client`, `reactivity`, `motion`…) |
| Compiler                       | changes the generated code; `scripts/compare-compiler.mjs` must be re-run   |
| Other package code             | public types, shared helpers                                                |
| Server rendering and hydration | not used by NUI pages, merged for completeness                              |
| Releases, tests, docs, tooling | no code change                                                              |

The issue, when used, closes itself when the fork is up to date. Run the script locally for the same report in the terminal. Nothing is merged automatically.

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
