# Local Build and Install

This workstation uses the current repository checkout as the default source for
`omp` updates. Do not use the official curl installer, Homebrew upgrade, or a
registry global upgrade unless the user explicitly asks for an official release.

This is a local developer installation procedure, not the production release
pipeline.

## Build

From the repository root, confirm the worktree state before building. Preserve
unrelated user changes and do not clean untracked files.

```sh
git status -sb
git diff --stat
bun --cwd=packages/coding-agent run check
bun --cwd=packages/coding-agent run build
```

Building needs Bun 1.4.4 or newer; check with `bun --version`. With an older Bun,
`bun check` calls itself in an endless loop. If Homebrew's older Bun comes first
on `PATH`, run `export PATH="$HOME/.bun/bin:$PATH"` in the build shell.

Fresh checkouts should run `bun setup` first. The build output is
`packages/coding-agent/dist/omp`.

## Verify the artifact

Run the compiled artifact before replacing the installed command:

```sh
packages/coding-agent/dist/omp --version
packages/coding-agent/dist/omp --help >/dev/null
packages/coding-agent/dist/omp stats --summary >/dev/null
packages/coding-agent/dist/omp --smoke-test
file packages/coding-agent/dist/omp
codesign -v packages/coding-agent/dist/omp
shasum -a 256 packages/coding-agent/dist/omp
```

The smoke probe is required because it exercises compiled worker dispatch and
embedded stats assets. The version alone may match an official build and does
not prove the artifact came from this checkout.

## Install locally

Keep the previous command as a one-step rollback, validate the staged binary,
then replace the installed path atomically:

```sh
mkdir -p ~/.local/bin
cp -p ~/.local/bin/omp ~/.local/bin/omp.pre-local-build
cp packages/coding-agent/dist/omp ~/.local/bin/.omp.local-build.new
chmod 755 ~/.local/bin/.omp.local-build.new
codesign -v ~/.local/bin/.omp.local-build.new
mv ~/.local/bin/.omp.local-build.new ~/.local/bin/omp
```

If `~/.local/bin/omp` does not exist yet, skip the backup command.

## Verify the installation

```sh
command -v omp
file ~/.local/bin/omp
shasum -a 256 packages/coding-agent/dist/omp ~/.local/bin/omp
omp --version
omp --smoke-test
```

The two checksums must match, and `command -v omp` must resolve to the intended
local path.

## Roll back

```sh
cp ~/.local/bin/omp.pre-local-build ~/.local/bin/omp
omp --version
omp --smoke-test
```

After every build, re-run `git status -sb`. Remove or relocate only artifacts
created by the current build; never delete pre-existing user files.

## Latest verified baseline

Last updated: 2026-12-29 (Asia/Shanghai).

| Item | Verified value |
|---|---|
| Source commit | `96bc11d524` (branch `workflow`, pushed to `origin/workflow`; includes upstream `19.8.14` merge `19bcaa1830`, Batch 1 `af7814d891`, and Batch 2 `96bc11d524`), built with Bun 1.4.4 from `/Users/sheng/tencent/oh-my-pi`; no uncommitted tracked changes under `packages/` or `crates/`. |
| Package version | `omp/19.8.14` |
| Artifact | `packages/coding-agent/dist/omp` |
| Installed path | `/Users/sheng/.local/bin/omp` (default `PATH`; `~/.bun/bin/omp` remains a dev-launcher symlink to this checkout's `packages/coding-agent/scripts/omp`) |
| SHA-256 | `c253c548cc20d61f0de182e978eaf90e458a5e7b131dff5fcaf38b354106bee3` |
| Native SHA-256 | `427a01ab4338ebd4b9bdd2b9d428d4c0e6d40be858d12c95fb9e0267a0262a39` (`packages/natives/native/pi_natives.darwin-arm64.node`, rebuilt for `19.8.14` with `bun --cwd=packages/natives run build`) |
| Rollback backup | `/Users/sheng/.local/bin/omp.pre-local-build.20261229-19814` (`5082c9ffb385bb523a7b3f4fa37c46bb2227932d796a947d52747583b7166ca2`, previous `omp/19.8.4`) |
| Artifact type | adhoc-signed arm64 Mach-O executable |
| Gates | `bun --cwd=packages/natives run build` (`local` profile in 2m 16s); `bun --cwd=packages/coding-agent run check` exit 0 (`oxlint` 50 warnings / 0 errors, `oxfmt` clean, `check:types` 6,770 files in 1.59s, `check:defaults` clean); `bun --cwd=packages/coding-agent run build`; artifact `--version`/`--help`/`stats --summary`/type/`codesign -v`/checksum/`--smoke-test`; staged `codesign -v`; installed `/Users/sheng/.local/bin/omp` type/`codesign -v`/checksum/`--version`/`--smoke-test`; `~/.bun/bin/omp` `--version`/`--smoke-test` |

The installed checksum matched the build artifact, artifact, installed, and dev-launcher
`--smoke-test` runs all returned `smoke-test: ok`, and `/Users/sheng/.local/bin/omp`
reports `omp/19.8.14`. The previous installed command remains available at the rollback
path above.
