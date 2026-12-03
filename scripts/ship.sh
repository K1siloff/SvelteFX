#!/usr/bin/env bash
# Validates the current commit like CI does, then pushes it to main.
#
#   pnpm ship            full validation (build, types, lint, format, tests, Lua, examples)
#   SHIP_SKIP_TESTS=1    skip the test suite (documentation-only commits)
#
# Nothing is pushed if a step fails, if there are uncommitted changes to tracked files, or if
# origin/main has commits this branch does not contain.
set -euo pipefail
cd "$(dirname "$0")/.."

step() { printf '\n== %s\n' "$1"; }

if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
	echo "ship: commit or stash your changes first" >&2
	exit 1
fi

step "origin/main"
git fetch --quiet origin main
if ! git merge-base --is-ancestor origin/main HEAD; then
	echo "ship: origin/main has commits that HEAD lacks; rebase onto origin/main first" >&2
	exit 1
fi
if [ "$(git rev-parse HEAD)" = "$(git rev-parse origin/main)" ]; then
	echo "ship: main is already at $(git rev-parse --short HEAD)"
	exit 0
fi

step "build"
pnpm build

step "package boundaries, tree-shaking and size budgets"
node scripts/check-boundaries.mjs
node scripts/check-treeshake.mjs

step "types"
pnpm --filter "@sveltefx/*" check
for example in hud kit minimal phone; do
	pnpm -C packages/kit exec svelte-check --workspace "../../examples/$example/web" \
		--tsconfig ./tsconfig.json --fail-on-warnings
done

step "lint and format"
pnpm lint

if [ "${SHIP_SKIP_TESTS:-0}" != "1" ]; then
	step "tests"
	pnpm test
	pnpm test:lua
fi

step "examples"
pnpm build:examples
test -f examples/minimal/dist/index.html
test -f examples/kit/dist/index.html
test -f examples/phone/dist/index.html
test -f examples/phone/lua/sveltefx.lua
test -f examples/hud/dist/index.html
test -f examples/hud/lua/sveltefx.lua
test -f packages/create/templates/phone/fxmanifest.lua
if grep -l "SvelteFX DevTools" examples/kit/dist/assets/*.js; then
	echo "ship: DevTools ended up in the production build of examples/kit" >&2
	exit 1
fi

step "push $(git rev-parse --short HEAD) to main"
git push origin HEAD:main
echo "ship: main is now at $(git rev-parse --short HEAD)"
