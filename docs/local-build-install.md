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
| Source commit | `0d37916dd7` (branch `workflow`, pushed to `origin/workflow`; merge of `origin/main` `99c85c3874` [19.8.4] and `origin/workflow` `ae7d271e10`), built with Bun 1.4.4 from `/Users/sheng/tencent/oh-my-pi`; no uncommitted tracked changes under `packages/` or `crates/`. |
| Package version | `omp/19.8.4` |
| Artifact | `packages/coding-agent/dist/omp` |
| Installed path | `/Users/sheng/.local/bin/omp` (default `PATH`; `~/.bun/bin/omp` remains a dev-launcher symlink to this checkout's `packages/coding-agent/scripts/omp`) |
| SHA-256 | `5082c9ffb385bb523a7b3f4fa37c46bb2227932d796a947d52747583b7166ca2` |
| Native SHA-256 | `e0763dc755bbe53f529e42b8fcc0dc7668040afd03f1abeddc5f29307f3e73e4` (`packages/natives/native/pi_natives.darwin-arm64.node`, rebuilt for `19.8.4` with `bun --cwd=packages/natives run build`) |
| Rollback backup | `/Users/sheng/.local/bin/omp.pre-local-build.20261225-1984` (`a968997ebab4f6198f605672196693f4315f5fcf4da7b585989340628b431294`, previous `omp/18.20.1`) |
| Artifact type | adhoc-signed arm64 Mach-O executable |
| Gates | `OMP_FORCE_RUST_TASKS=1 bun check` exit 0 (`oxlint` 53 warnings / 0 errors, `oxfmt` clean, `check:ts` 12.51s, `check:rs` 30.46s); Phase 2 `bun run test:rs` 8,993 pass / 3 fail / 6 skip (`entr::watching::postponing_waits_for_the_first_change`, `git::guard::tests::a_finished_rebase_is_not_a_conflict`, `a_suspended_loop_takes_the_rest_of_the_loop_with_it`); Phase 2b 15-file spot check 322 pass / 3 skip / 0 fail (`review.test.ts` re-run 45 pass / 0 fail); Round-2 `neon-review` APPROVE (0 `[Blocking]`); Phase 3 on `4b8435711c` 11/11 E2E + 4/4 ablations RED & restored; Round-2 incremental E2E on `0d37916dd7` PASS (`--version`/`--smoke-test`/`codesign`/live `-p`/live `--mode json` + `read`; 4 targeted test files 73 pass / 2 fail on known upstream 19.8.4 `read-pagination-fidelity.test.ts` `:84`/`:L84`); local native + binary rebuild; artifact `--version`/`--help`/`stats --summary`/type/signature/checksum/`--smoke-test`; staged signature; installed `/Users/sheng/.local/bin/omp` path/type/version/checksum/`--smoke-test`/live `-p` (`OK`) |

The installed checksum matched the build artifact, both artifact and installed
`--smoke-test` returned `smoke-test: ok`, and default `PATH` resolved `omp` to
`/Users/sheng/.local/bin/omp` (`omp/19.8.4`). The previous installed command
remains available at the rollback path above.
