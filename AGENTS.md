# Development Rules

## Default Context

This repo contains multiple packages, but **`packages/coding-agent/`** is the primary focus. Unless otherwise specified, assume work refers to this package.

**Terminology**: When the user says "agent" or asks "why is agent doing X", they mean the **coding-agent package implementation**, not you (the assistant). The coding-agent is a CLI tool — questions about its behavior refer to code in `packages/coding-agent/`, not your current session.

### Package Structure

|Package|Description|
|---|---|
|`packages/ai`|Multi-provider LLM client with streaming support|
|`packages/catalog`|Model catalog: bundled models.json, provider descriptors, model identity/classification|
|`packages/agent`|Agent runtime with tool calling and state management|
|`packages/coding-agent`|Main CLI application (primary focus)|
|`packages/tui`|UI library: reactive JSX nodes, terminal and native (TSP) renderers, terminal driver, text, theme|
|`packages/natives`|Bindings for native text/image/grep operations|
|`packages/stats`|Local observability dashboard (`omp stats`)|
|`packages/omptype`|ArkType-compatible schema validation with a lazy JIT runtime|
|`packages/utils`|Shared utilities (logger, streams, temp files)|
|`crates/natives`|Rust crate for performance-critical text/grep ops|
|`site`|omp.sh landing + docs (React/Vite; own install, not a workspace member); `bun run site:deploy` → Cloudflare Pages|

Import catalog **values** (models, thinking helpers, identity, descriptors, manager/cache) from `@oh-my-pi/pi-catalog/<module>`, never `@oh-my-pi/pi-ai`. The latter re-exports only model/effort types its signatures use; type-only imports are fine.

## GitHub

- Before commenting or creating an issue, show target and text and get confirmation. Explicit instructions to post supplied text to a specified target count. Checking comments is read-only; fixing feedback allows drafting, not posting. PR work never authorizes unrelated comments/issues.
- To resolve authorized feedback, verify the fix, get approval for a factual reply citing change and verification, then post it in the existing thread. Never resolve without approval and successful posting.

### Pull requests

For authorized contributor PR creation/edits (RoboOMP uses its own enforced workflow and body):

- Read `CONTRIBUTING.md` and `.github/PULL_REQUEST_TEMPLATE.md` first. Preserve template sections and checklist even when shortening.
- Obtain and preserve at least one contributor-written sentence explaining what changed and why. Ask if missing; never generate it.
- Follow [Changelog](#changelog) attribution for user-facing changes. Keep internal issue links. For external contributions add PR link and credit once numbered, then push the entry before checking off the changelog.
- Read back the published description. Check only verified items; explain skipped/inapplicable checks in `Testing`.

## Code Quality

- Avoid `any` unless essential. Never use `ReturnType<>` (name the type) or inline/dynamic imports, even in type positions. Use top-level imports. Check external types in `node_modules`.
- Prefer `export * from "./module"` over named or type re-exports; required even for single exports in pure `index.ts` barrels. Remove redundant paths on ambiguity.
- Use ES `#private` and bare external members. No `private`/`protected`/`public` except required constructor parameter properties. Use `Promise.withResolvers()` instead of `new Promise(...)`.
- Never build prompts in code. Use static `.md` with Jinja-style template syntax (`{{ value }}`, `{% if %}`, `{% for %}`; see `packages/utils/src/template.ts`) and `import content from "./prompt.md" with { type: "text" }`, not `readFile`.
- Judge questions: `src/prompts/judge/<feature>.json` maps ids to `{ instructions, criteria? }`. Load with `judgeQuestions(file)` from `@oh-my-pi/pi-ai`, render templates via `renderQuestion(question, context)`. Criteria list = score; absent or only `true`/`false` keys = yes/no; other labels = choice (`{}` for caller labels). Derive choice labels and answer types from JSON keys.
- Workers re-enter the single CLI entrypoint. `cli.ts` calls `declareWorkerHostEntry()` at startup; register each hidden `__omp_worker_<name>` selector before command registry loading. Spawn `workerHostEntry()` with that argv, direct-module fallback only outside CLI hosts. No separate bundle/compile entries. Validate new workers with `omp --smoke-test`; add sibling smoke for a different module graph.

See [docs/AGENTS_REFERENCE.md](docs/AGENTS_REFERENCE.md#worker-scripts) for worker spawn code and smoke coverage.

## Central Utilities

Search `packages/coding-agent/src/utils/`, `@oh-my-pi/pi-utils`, `@oh-my-pi/pi-tui` and nearby domain modules before writing **any** helper. Reuse or extend, never duplicate. Use only `@oh-my-pi/pi-natives/vcs` (`import * as vcs`) and `src/utils/active-repo-context.ts` for git/jj, never shell/spawn. Use the TUI helpers below for rendering.

## Bun Over Node

Prefer Bun APIs; use `node:*` only for gaps. Never shell out for operations with proper APIs.

- Use Bun Shell for simple commands; `Bun.spawn`/`Bun.spawnSync` only for long-running processes, streaming or process control. Cast piped streams. Prefer `readStream`/`readLines`; manual loops only when protocol demands.
- Namespace-import `node:fs`, `node:path`, `node:os`. Use `node:fs/promises` for async-only files and directory operations, `node:fs` with `fs.promises` for mixed use. Sync only when an interface requires it.
- Use `Bun.file()`/`Bun.write()`; reuse handles, no existence preflight (catch `isEnoent`, rethrow other errors), no mkdir before write. Use `fs.readFile` for buffers.

Follow [docs/AGENTS_REFERENCE.md](docs/AGENTS_REFERENCE.md#bun-over-node) for the API table, process, I/O, streams and other Bun conventions.

## Model/Provider Policy Lives in KDL

**NEVER hard-code model- or provider-conditional policy in TypeScript.** No `id.includes("claude")`, no model-name regexes, no per-model lookup tables (effort ladders, pricing, context windows, modalities, API routing, quirk flags). All of it belongs in the KDL rule tree at `packages/catalog/src/compat/rules/`, compiled by `bun run gen:compat` into the committed `rules.json` and resolved at build time via `resolveModelPolicy`/`buildModel`.

Ownership strata (see `src/compat/rules/README.md`):

- `taxonomy/*.kdl` — identity: class membership, families, revision extraction, reviewed overrides, suffix collapse.
- `classes/*.kdl` — model-lineage truths (behavior inherent to a model line, on any host).
- `providers/*.kdl` — deployment contracts (behavior a host imposes), plus documented exact-id residue.
- `runtime/behavior.kdl` — heuristics that run before/outside exact model lookup (`api-routes`, `model-limits`, `exclude-models`, `pricing-peer`, hosted defaults).

Rules for TS code:

- Branching on model identity in TS is allowed **only** through structured facts from `classifyModel()` (`class`/`family`/`revision`/effort facts) — never through string matching on ids, and prefer a KDL axis when one can express the policy.
- Discovery mappers map authoritative upstream fields as reported; seed neutral values only for fields the upstream omits or misreports **and** KDL explicitly owns via a correction axis (`input-modalities`, `cost-patch`, `limits-patch`, `context-window-floor`, thinking axes). Assert rule-owned corrections through `buildModel`; raw discovery specs remain the right assertion surface for parsing/normalization contracts.
- An id that no selector can isolate gets an exact-id `models` residue rule with a comment — never a special case in TS.
- Equal-rank rule overlaps throw `AmbiguousOverlapError` at resolve time; fix with an explicit `priority=` in KDL, not code.
- After editing rules: `bun run gen:compat` and commit `rules.json` alongside the `.kdl` change.

## Changing a Setting's Default

Changing the default of any setting shown in `/settings` MUST come with an entry in `DEFAULT_CHANGES` (`packages/coding-agent/src/modes/default-changes.ts`): after the update, omp asks users who set their own value whether to keep it or try the new default. Users on the default move to the new one without a question. `bun check` fails without an entry.

- Write four short texts for the user, in terms of what they will notice: `about` (what the setting decides), `before` (what omp does under the old default), `now` (what it does under the new one), `why` (why they might want the new default). Read the code behind both values first; NEVER guess from the setting's name or copy its description.
- `why` names a benefit for the user, not for the implementation. If the new default costs them something, say so in `now`.
- Keep `about` to one line and the rest short: everything must fit an 80x24 terminal (a test checks).
- Changed defaults are tracked per setting in `~/.omp/agent/seen-defaults.json` (never in `config.yml` or `CURRENT_SETUP_VERSION`) — do not bump `CURRENT_SETUP_VERSION` for a default change.
- For booleans and 2-value enums, any non-default override is prompted; for 3+ enums, strings, numbers, arrays, and records, only users whose value matches a prior default are prompted by default — pass `{ audience: "any" }` only when a new default warrants prompting custom-value users too.
- NEVER delete or edit the entry of a released change; append another. Old entries let users who skipped releases get accurate copy for their value.
- Changing a default again before its first change is released: update the unreleased entry's `now`/`why` (or append a second entry if a canary already shipped the intermediate default).
- Write `{ unannounced: "<reason>" }` instead of the texts only when nobody should be prompted (e.g. a silent or internal change where asking would not make sense).
- NEVER edit `packages/coding-agent/scripts/setting-defaults.json` to silence the check: it records the last release's defaults, and only the release script updates it.

## Shell Command Behavior Lives in the Builtins

Never match/tokenize raw bash command text in TS to detect, rewrite or annotate behavior. Fix `crates/builtins/src/<cmd>.rs`: `rewrite_argv` sees expanded argv before clap and can reject misuse; `run` owns output and diagnostics. Derive flags, values and aliases from clap `Command`, never copied tables.

## Generated Files

Never edit `packages/catalog/src/models.json` or `packages/catalog/src/compat/rules.json` directly. Fix KDL, descriptor, mapper or generator; run `bun run gen:compat` and/or `bun run gen:models`. Commit generated files with sources and regression-test rules/descriptors/mappers, not bundled JSON.

See [docs/AGENTS_REFERENCE.md](docs/AGENTS_REFERENCE.md#generated-files) for source ownership and examples.

## Logging and CLI Output

Never use `console.*` while TUI, RPC, SDK, workers or background runtimes may be active. Shared code uses `logger` from `@oh-my-pi/pi-utils` or an explicit sink. Only standalone commands exiting without TUI may use console/process streams for intentional user output. Keep structured stdout clean.

See [docs/AGENTS_REFERENCE.md](docs/AGENTS_REFERENCE.md#logging-and-cli-output) for log paths and examples.

## TUI Sanitization

Sanitize all tool output including errors with embedded content, both sides of diffs and streaming previews. Use `replaceTabs()`, `truncate()`/`truncateToWidth()` (`@oh-my-pi/pi-tui/text/width` or `src/utils/text-width.ts`), `shortenPath()`, `TRUNCATE_LENGTHS` and `PREVIEW_LIMITS` (`src/utils/render-utils.ts`); no ad-hoc limits.

### Streaming tool previews

Update every preview path. Decode live and rebuilt streamed args through `decodeStreamedToolArgs`/`ToolArgsRevealController`; never spread lagging provider `arguments` alongside raw `__partialJson`. Preserve raw partial JSON and preview fields through events, transcript rebuilds and merged calls/results. Bash `ToolCall.#buildRenderContext()` must work before results. Verify live and rebuilt previews after bash changes.

See [docs/AGENTS_REFERENCE.md](docs/AGENTS_REFERENCE.md#tui-sanitization) for renderer paths and examples.

## Commands

- NEVER commit unless asked.
- Never use `tsc`/`npx tsc` — always `bun check`.
- Run `bun install --frozen-lockfile` in fresh worktrees, after pulling/rebasing manifest or lock changes and before attributing untouched `oxfmt --check`, `oxlint` or `check:types` failures to `main`. Plain `bun install` only for dependency edits. Never symlink another checkout's `node_modules`. Avoid `--ignore-scripts` (including `.npmrc`); if skipped run `bun run prepare`.
- Rust tests: `bun run test:rs` (nextest then doctests), never direct `cargo test`. `bun check` runs Rust for Rust-affecting changes since merge base with `upstream/main` or `origin/main` including uncommitted work, unknown bases, GitHub Actions or `OMP_FORCE_RUST_TASKS=1`.
- Maintainer PR merges: `Merge PR #<number>: <conventional PR subject> (@<author>)`.

See [docs/AGENTS_REFERENCE.md](docs/AGENTS_REFERENCE.md#commands) for worktree setup, generated assets and Rust checks.

## Rust Build Profiles

Profiles live in the root `Cargo.toml`; `.cargo/config.toml` carries the settings Cargo.toml cannot express. Both are committed, so no local `~/.cargo/config.toml` is required.

|Profile|Use|
|---|---|
|`dev`|Default. Line tables for our crates, no debuginfo for deps, deps at `opt-level = 2`.|
|`release`|Shipping build: fat LTO, 1 codegen unit, stripped.|
|`local`|Fast local release iteration: thin LTO, 16 codegen units, incremental.|
|`profiling`|`release` codegen with symbols kept, for `perf`/`samply`/Instruments.|
|`ci`|Thin LTO, no debuginfo, stripped.|

Never set `split-debuginfo = "off"` with debuginfo; Mach-O needs `"unpacked"` for backtrace file/line. `ci` is exempt only with `debug = false`. Keep `embed-metadata = false` in `.cargo/config.toml` aligned with `rust-toolchain.toml`. Rejected: sccache, mold and `panic = "abort"` on `dev`.

See [docs/AGENTS_REFERENCE.md](docs/AGENTS_REFERENCE.md#rust-build-profiles) for measurements and rationale.

## Testing Guidance

Name the consumer-visible failure each test prevents. Test one observable contract or transition, not wiring. Reproduce real failures and assert surfaced results. Prefer focused package-local checks; skip tiny low-risk tests without a contract or regression boundary.

- Assert transformations, distinct branches, precedence and downstream effects. Exact bytes, ordering, identity, metadata or absence need a consumer contract. Assert bounded output/error/state for cyclic or large inputs.
- No fixture echoes, passthroughs, boilerplate/default checks, placeholders, bare success, duplicate rows or duplicate coverage across layers. Smoke tests must catch something narrower tests miss.
- Keep the full suite safe. Avoid long-lived global mutations. Never `mock.module()`; use per-test `vi.spyOn` and `vi.restoreAllMocks()` in `afterEach`.
- Never source-grep implementation text. Test output/state/errors, including generated files. Use runtime probes for wiring and type checks/type tests or oxlint for structural guarantees.

Apply the full [docs/AGENTS_REFERENCE.md](docs/AGENTS_REFERENCE.md#testing-guidance) test filter and exceptions.

## Changelog

Location: `packages/*/CHANGELOG.md` (per package).

**Format** — sections under `## [Unreleased]`:

- `### Breaking Changes` (first if present)
- `### Added`
- `### Changed`
- `### Fixed`
- `### Removed`

**Rules:**

- New entries always go under `## [Unreleased]`.
- Entries are one line, brief, and user-facing: lead with what the user will see or can now do. Root-cause narration and implementation detail belong in the commit/PR, not the changelog.
- Never modify already-released sections (e.g., `## [0.12.2]`) — they are immutable.
- Don't flag changelog section order or formatting in reviews or PRs — `bun run release` runs `fix-changelogs` which normalizes everything automatically.

**Attribution:**

- Internal (from issues): `Fixed foo bar ([#123](https://github.com/can1357/oh-my-pi/issues/123))`.
- External contributions: `Added feature X ([#456](https://github.com/can1357/oh-my-pi/pull/456) by [@username](https://github.com/username))`.

## Releasing

1. Ensure all changes since last release are in each affected package's `[Unreleased]` section.
2. Run `bun run release`.

The script handles version bump, CHANGELOG finalization, commit, tag, publish, and adding new `[Unreleased]` sections.

It then watches CI for up to an hour or more, so run it in the background. Exit code 75 means publishing waits for the `release` environment's approval, not that it failed: tell the user at once with the jobs and the link, then run the `watch` command it printed. NEVER approve it yourself unless the user told you to for that release.

## Syncing upstream main into workflow

To absorb upstream `main` into `workflow`, follow `docs/workflow-sync-main.md` (merge `origin/workflow` onto a `main`-based branch, verify, fast-forward push, then local install). Never force-push `workflow`.

## Standing goal: fast and good (model routing)

Cut task time and cost without lowering quality. Which model does which job is defined by the user-level `~/.omp/agent/AGENTS.md` and `~/.omp/agent/config.yml`; do not restate model names here. Verification never on the cheap tier. Background, measured numbers and the re-analysis loop: `docs/design/2026-10-11-model-routing-cost-latency.md` and `docs/design/2026-10-11-omp-quality-cost-plan.md` (dated snapshots; the user-level files win on conflict). To re-measure: `omp stats --summary`, then `scripts/model-routing-report.sh [days]` and `scripts/model-routing-roles.py [days]`. Main development branch: `workflow`. `paired_evidence_ready=false` — do not claim live cost/latency wins without paired evidence.
