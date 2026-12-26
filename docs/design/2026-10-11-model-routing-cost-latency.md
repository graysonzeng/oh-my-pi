# Model routing for cost & latency (without lowering quality)

Status: living document, last updated 2026-12-25. Re-run the analysis below periodically and update the numbers.
Companion prioritized plan: `2026-10-11-omp-quality-cost-plan.md`.

Which model does which job is defined by the user-level `~/.omp/agent/AGENTS.md` and `~/.omp/agent/config.yml`.
Model names below are a dated snapshot; when they disagree with those two files, those files win.

## Goal
Finish omp tasks **fast and well**: keep a top-tier model where judgement matters
(design/plan, verification, final acceptance) and move mechanical work to cheaper/faster
models (scout/search/read → fast cheap model; code execution → strong coding model).

## Findings, 2026-12-04 to 2026-12-25 (one user's history, 21 days)
Source: `~/.omp/stats.db` via `scripts/model-routing-report.sh 21` and `scripts/model-routing-roles.py 21`. Costs are
API-equivalent USD as recorded by omp. `paired_evidence_ready=false`: the workload differs from October, so the lower
total is not a measured saving.

| agent_type | calls (incl. Jev) | sessions | model time (h) | cache-read M | cost $ |
|---|---:|---:|---:|---:|---:|
| main | 6975 | 77 | 15.3 | 497 | 364 |
| subagent | 3069 | 119 | 7.7 | 127 | 75 |
| advisor (disabled) | 0 | 0 | 0 | 0 | 0 |
| **total** | 10044 | | 23.0 | 624 | **440** |

| role | model | calls | cost $ |
|---|---|---:|---:|
| main | claude-opus-5.5 | 4112 | 244.33 |
| main | claude-opus-5.6 | 913 | 104.79 |
| `task` | grok-4.7 | 519 | 23.11 |
| `reviewer` | claude-opus-5.5 | 283 | 18.73 |
| `subagent-sol` | gpt-6.1-sol | 326 | 8.48 |
| `task` | gpt-6.1-sol | 526 | 7.82 |
| `monitor` | grok-4.6 | 609 | 6.68 |
| `task` | claude-opus-5.5 | 99 | 5.10 |
| `subagent-grok` | grok-4.7 | 89 | 3.85 |
| `sonic` | grok-4.6 | 56 | 0.95 |

Cost composition: cache-write $186 (42%), cache-read $129 (29%), output $102 (23%), input $23 (5%). October recorded no
separate cache-write cost, so the two breakdowns are not directly comparable.

Average main context: 92K (claude-opus-5.5) and 88K (claude-opus-5.6), against ~160K in October.

### Grok subagent length and `edit` failures (last 45 days)
Failed `edit` calls / all `edit` calls, grouped by model calls in the session. Grok ran at `low`/`medium` effort for this
window, and some sessions belong to a separate `edit` experiment.

| model | 1–15 calls | 16–30 | 31–60 | 61+ |
|---|---:|---:|---:|---:|
| grok-4.7 | 21/73 (29%) | 29/85 (34%) | 13/103 (13%) | 0/1 |
| grok-4.6 | 41/111 (37%) | 58/203 (29%) | 32/186 (17%) | 22/112 (20%) |
| gpt-6.1-sol | 2/61 (3%) | 18/162 (11%) | 7/75 (9%) | 17/308 (6%) |
| claude-opus-5.5 | 0/7 | 4/25 (16%) | 5/42 (12%) | 8/182 (4%) |

- Grok fails `edit` more often than Sol at every length with enough data.
- The data does **not** show Grok failing more as sessions grow: only one grok-4.7 editing session passed 60 calls.
  Keeping Grok off long tasks rests on the user's experience plus the higher overall `edit` failure rate.

## Baseline, October 2026 (21 days, real projects only)
Source: `~/.omp/stats.db` (`messages`, `tool_calls`), aggregated with `scripts/model-routing-report.sh`.
No `/tmp` benchmark sessions fell in this window. Costs are as recorded by omp (`cost_total`, USD); `cost_unpriced=0` for all rows.
`paired_evidence_ready=false` — savings below are estimates from history, not A/B measured wins. Do not claim live cost/latency wins without paired evidence.

| agent_type | calls | sessions | model time (h) | input M | output M | cache-read M | cost $ |
|---|---:|---:|---:|---:|---:|---:|---:|
| main | 4426 | 78 | 23.8 | 24.3 | 2.24 | 609 | 747 |
| subagent | 5624 | 125 | 20.7 | 30.7 | 4.05 | 604 | 368 |
| advisor | 2568 | 52 | 5.6 | 15.7 | 0.81 | 248 | 135 |
| **total** | 12618 | | 50.1 | | | | **1250** |

By model (top): `gpt-6-astra` main 3103 calls / 19.0 h / **$670** (avg 22 s, ~160K ctx, $0.216/call);
`grok-4.7` subagent 2808 / 10.1 h / $247; `grok-4.7` advisor 1058 / $77; `grok-4.6` advisor 1510 / $58;
`deepseek-flash` subagent **1000 calls / 2.6 h / $1** (0 errors, $0.001/call).

Cost composition: cache-read **$891 (71%)**, input $255, output $104. Cost is driven by
*context size × number of turns on the expensive model*, not by output.

Tool usage on the top model: `gpt-6-astra` main ran 2139 `read`, 338 `grep`, 280 `glob` calls
(vs 811 `bash`, 406 `write`, 304 `edit`) — most of its turns are lookup work.

Reliability: stop_reason error 87, aborted 36 of 12618 calls. `grok-4.7` subagent `edit` errors 58/566 (10%);
`grok-4.6` subagent `read` errors 71/1806.

## Routing policy (snapshot 2026-12-25)
| Phase | Role / agent | Model, all at `high` |
|---|---|---|
| Orchestrate, design, final acceptance | `default` | claude-opus-5.6, then gpt-6.1-sol |
| Design review, logic review | `subagent-sol` | gpt-6.1-sol |
| High-risk review of Sol-written code | `reviewer` | claude-opus-5.5 |
| Short, well-defined code slices | `task` | grok-4.7 |
| Concurrency, state machines, cross-module or long multi-step work | `task` with explicit `model` | gpt-6.1-sol |
| UI work, or Sol blocked twice | `task` with explicit `model` | claude-opus-5.5 |
| Boilerplate, mechanical edits | `sonic` | grok-4.6 |
| Reports, summaries and user-facing copy | `agent-bridge ask --to agy` (background command, not a `task` agent) | gemini-4-neon-high in agy; on failure `task` with claude-opus-5.5 |
| Whole-repo read-only survey | `scout` | grok-4.7 |
| Yes/no, choice and scoring questions | `judge` | typesafe/jev-latest |

### Limits on Grok
- Effort is at least `high` everywhere, including omp's own small calls. Role suffixes cover only the configured roles, so
  the Grok entries in `~/.omp/agent/models.yml` also declare
  `thinking: { mode: effort, efforts: [high, xhigh], requiresEffort: true }`. With that, requests that ask for `low`,
  `medium` or disabled reasoning are raised to `high`. Without it, "disabled" reaches Grok as `minimal`.
- Dispatch code work to Grok only when the cause and the change are already known, the files are listed (≤3), steps do not
  depend on each other, one command verifies the result, and about 30 model calls are enough. Otherwise use Sol.
- A Grok worker stops and reports when the same file fails `edit` twice, the same test still fails after two fixes, a file
  outside the list must change, or the brief turns out to be wrong. The main session then hands the work to Sol.
- `task.agentSoftRequestBudget` caps the Grok-only agents: `sonic` 30, `subagent-grok` 40, `scout` 60. The agent is told to
  wrap up at the cap and must hand in its result at 1.5x. `task` has no such cap because Sol shares that name.

### Where Jev fits
Jev answers yes/no, choice and scoring questions. It cannot write text or code. `find`, `unexpected-stop`, `title-drift`,
`git-stage`, `auto-thinking`, `auto-graph`, `auto-parallel`, `auto-prewalk` and TTSR rules already use it.

| Internal call that asks for low or disabled reasoning | Output | Can Jev replace it? |
|---|---|---|
| `goals/evaluator.ts` | decision plus `evidence`, `next_step`, `blocker_key` | Only the decision; the text still needs a chat model |
| `edit/auto-repair.ts` (off by default) | repaired code | No |
| `extensibility/skill-descriptions.ts` | shortened description | No |
| `job-widgets/author.ts` | widget structure and labels | No |
| `memories/index.ts` (off by default) | summaries | No |
| `annotate/text-summary.ts` | summary | No |

Jev returned 451 "not available" 68 times in this window, on three days (12-08, 12-18, 12-19), so the `judge` chain needs a
chat-model fallback. That fallback asks for disabled reasoning (`packages/ai/src/judgment/chat.ts`); on Grok the floor above
raises it to `high`.

## Mapping to existing config (no personal machine config)
`modelRoles` in `~/.omp/agent/config.yml` (`cfgModelRoles`, `config/model-settings.ts`). Bundled agents: `scout.md` →
`model: "@smol"`, `reviewer.md` → `model: "@slow"`; `task.agentModelOverrides` replaces these per agent.
Full example: `packages/coding-agent/examples/config/model-roles-quality-cost.example.yml`.

Comma lists are ordered credential/auth fallbacks (expanded by `resolveRoleChain` and derived into
`retry.fallbackChains` when that role has no explicit chain). Production code defaults remain in
`priority.json` / settings registers; this document does not flip experiment master switches.

## Quality guardrails
- Verification, review and the final "done" judgement never run on the cheap tier.
- Escalate to the top model on: ambiguous requirements, 2+ failed edit attempts on the same file, design changes, failing tests.
- Scout output is evidence (paths, lines) and summaries, not decisions or raw dumps; the main model decides.
- Do not claim live cost/latency wins without paired evidence (`paired_evidence_ready=false`); history numbers are estimates.
- Rollback any rollout item that raises correction-like messages or error rate beyond baseline (see plan guardrail metrics).

## Metrics to track (per period, real vs bench separately)
cost by agent_type × model; cost share of cache-read; avg context per main call; read/grep/glob calls on the top model;
subagent edit-error rate; stop_reason error/aborted rate; wall time per session; user-frustration signals (`user_messages`);
per-role task success rate from persisted `finalStatus` / `progress.status` / `async-result` jobs.

## Iteration loop
1. Run `omp stats --summary` to sync, then `scripts/model-routing-report.sh [days]` against `~/.omp/stats.db`.
2. Run `scripts/model-routing-roles.py [days]` for role split + success rate.
3. Compare with the tables; update this doc with the new numbers and date.
4. Adjust `modelRoles` / agent frontmatter; keep guardrails; re-measure next period.
