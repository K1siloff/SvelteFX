# 0001. The forked core keeps the package name `svelte`

**Status:** accepted, 2026-12.

## Context

`@sveltejs/vite-plugin-svelte`, `svelte-check`, the language server, editor extensions and SvelteKit find the compiler and runtime by importing `svelte` and read its version to decide what they support. A fork published under another name would need every one of them to be configured, or forked too.

## Decision

`packages/svelte` keeps the name `svelte` and upstream's version number. It is published as `@sveltefx/svelte` with versions `<upstream version>-fx.<n>`, and applications install it under the name `svelte` with an npm alias (`"svelte": "npm:@sveltefx/svelte@…"`). Details in [versioning.md](../versioning.md).

## Consequences

- Application code (`import { mount } from 'svelte'`) and tooling work unchanged.
- One copy of the runtime per page: SvelteFX packages take `svelte` as a peer dependency, never a dependency.
- The version tells which upstream release the fork is based on; the exact commit is in `UPSTREAM`.
