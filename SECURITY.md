# Security policy

## Reporting a vulnerability

Report vulnerabilities privately through GitHub: **Security → Report a vulnerability** on [K1siloff/SvelteFX](https://github.com/K1siloff/SvelteFX/security/advisories/new). Do not open a public issue for them.

Include what is affected (package and version, or commit), how to reproduce it, and what an attacker can do with it. A FiveM resource that shows the problem is the most useful reproduction.

You get an answer within 7 days. Confirmed vulnerabilities are fixed in a patch release of every affected package, with a GitHub security advisory that credits the reporter unless they prefer otherwise.

## What is in scope

| Package                  | Typical issues                                                                                    |
| ------------------------ | ------------------------------------------------------------------------------------------------- |
| `svelte` (this fork)     | anything that upstream Svelte would also treat as a vulnerability, such as XSS in compiled output |
| `@sveltefx/fivem-bridge` | a page able to call Lua callbacks it did not register, payload validation bypasses, the Lua half  |
| `@sveltefx/kit`          | unescaped content in components, `kvpStorage` reading or writing outside its prefix               |
| `@sveltefx/vite`         | build output that loads code from outside the resource                                            |

Vulnerabilities in Svelte itself that SvelteFX inherits are reported to [sveltejs/svelte](https://github.com/sveltejs/svelte/security) first; SvelteFX merges the fix as soon as upstream publishes it ([upstream.md](docs/upstream.md)). The weekly upstream watch flags commits that look like security fixes.

## Supported versions

Before the first stable release, only the latest published version of each package gets fixes. After it, the latest minor version of the current major version does.

## Dependencies

The published packages have one runtime dependency tree: `svelte`'s, which is upstream's. `pnpm audit --prod` is checked before each release. The development tooling of the repository (linters, test runners, benchmark apps) is not shipped to users; it is kept on patched versions within its semver ranges. Known exception: `serialize-javascript` under `@rollup/plugin-terser`, which upstream uses to bundle the compiler from its own configuration (no untrusted input); its fix needs a new major version of the plugin, left to upstream.
