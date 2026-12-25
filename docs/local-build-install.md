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

Last updated: 2026-12-25 (Asia/Shanghai).

| Item | Verified value |
|---|---|
| Source commit | `f624496f87` (branch `workflow`, pushed to `origin/workflow`), built with Bun 1.4.4 from `/Users/sheng/tencent/oh-my-pi`; no uncommitted changes under `packages/` or `crates/`. |
| Package version | `omp/18.20.1` |
| Artifact | `packages/coding-agent/dist/omp` |
| Installed path | `/Users/sheng/.local/bin/omp` |
| SHA-256 | `a968997ebab4f6198f605672196693f4315f5fcf4da7b585989340628b431294` |
| Native SHA-256 | `ea73a748eeaa045bff032c92a60c97576ddca45be3fb8339b227bafe32ca32e2` (`packages/natives/native/pi_natives.darwin-arm64.node`, existing 2026-11-22 build, not rebuilt) |
| Rollback backup | `/Users/sheng/.local/bin/omp.pre-local-build.20261225` (`242e75fd14cbf7be353ffe34ff1a2a6409f2b24422cd5759ce2cb2a36c9d01a1`, previous `omp/18.20.1` installed 2026-12-23) |
| Artifact type | adhoc-signed arm64 Mach-O executable |
| Gates | root `bun check` exit 0; `cost-gate-skill-description` and `skill-descriptions-xdg` tests 28 pass, 2 fail (both model-selection cases also fail on `cc9242658e` without the change, run with Bun 1.3.14); production binary build; artifact version/`--help`/`stats --summary`/type/signature/checksum/`--smoke-test`; staged install signature; installed path/type/version/checksum/`--smoke-test`; installed `omp -p` returned a live model reply |

The installed checksum matched the build artifact, both artifact and installed
`--smoke-test` returned `smoke-test: ok`, and the installed command resolved to
`/Users/sheng/.local/bin/omp` (`omp/18.20.1`). The previous installed command
remains available at the rollback path above.
