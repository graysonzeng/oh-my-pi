## Code Review Request

### Mode

{{mode}}
{% if repository %}

### Repository

`{{repository}}` — not the session cwd. File paths are relative to it; reviewers MUST run version-control commands there and resolve `read` paths against it.
{% endif %}

### Review Evidence Snapshot

Snapshot ID: `sha256:{{snapshotId}}`
{% if snapshotRef %}Captured full diff: `{{snapshotRef}}` (content-addressed by the snapshot ID).{% else %}Captured full diff: embedded below.{% endif %}

The mode, changed-file manifest, captured diff artifact or inline diff, previews, and additional instructions below are one immutable evidence packet. Every reviewer MUST assess this same snapshot. If the target changes, stop and recapture `/review`; NEVER mix later workspace state into this review.

### Changed Files ({{ files | length }} files, +{{totalAdded}}/-{{totalRemoved}} lines)

{% if files %}
{% if prDiffUrl %}
Index is the file's 1-based position in the full PR diff; excluded files leave gaps. Assign each file with its exact Diff URL below.

|Index|File|+/-|Type|Diff URL|
|---|---|---|---|---|
{% for file in files %}
|{{ file.diffIndex }}|{{ file.path }}|+{{ file.linesAdded }}/-{{ file.linesRemoved }}|{{ file.ext }}|`{{ file.diffUrl }}`|
{% endfor %}
{% else %}
|File|+/-|Type|
|---|---|---|
{% for file in files %}
|{{ file.path }}|+{{ file.linesAdded }}/-{{ file.linesRemoved }}|{{ file.ext }}|
{% endfor %}
{% endif %}
{% else %}
_No files to review._
{% endif %}

{% if excluded %}
### Excluded Files ({{ excluded | length }})

{% for excluded_file in excluded %}
- `{{ excluded_file.path }}` (+{{ excluded_file.linesAdded }}/-{{ excluded_file.linesRemoved }}) — {{ excluded_file.reason }}
{% endfor %}
{% endif %}

### Distribution Guidelines

Use one `task` call with a shared `context` and a `tasks` array. Set `agent: "reviewer"` inside every `tasks[]` item (`tasks[].agent`), never at the top level or omitted. Put the snapshot ID, captured diff reference, manifest, and instructions in `context` once; task assignments contain only the review axis and owned files.
{% if agentCount == 1 %}Create exactly **1 reviewer task**.{% else %}Spawn exactly **{{agentCount}} reviewer agents** in parallel.{% endif %}

Every reviewer task SHOULD use `effort: "high"`; no automatic effort escalation for critical contracts. NEVER add a duplicate full-scope reviewer.
{% if multiAgent %}
Partition files into non-overlapping ownership groups:
- Same directory/module → same agent
- Related implementation and tests → same agent
- Critical contract producer, schema, and direct consumer/dispatch point → the one critical-contract agent
- Every file belongs to exactly one task; tasks MUST NOT repeat a full-repository review
{% endif %}

### Reviewer Instructions

Reviewer MUST:
1. Focus ONLY on assigned files, plus direct producer/consumer or dispatch call sites required to prove a finding
2. {% if snapshotRef %}MUST read the full captured diff from `{{snapshotRef}}` and filter it to assigned files; NEVER rerun VCS for patch content{% else %}{% if skipDiff %}{% if prDiffUrl %}MUST read assigned PR file diffs using the exact Diff URL in the Changed Files table or `{{prDiffUrl}}/all{{prDiffQuery}}`; NEVER use local `git diff`/`git show` for PR diff content{% else %}{% if diffInstruction %}{{diffInstruction}}{% else %}MUST run `git diff`/`git show` for assigned files{% endif %}{% endif %}{% else %}MUST use diff hunks below (NEVER re-run git diff){% endif %}{% endif %}
3. {% if suppliedPatch %}NEVER read local workspace files for file context; the supplied diff may not match the checkout{% else %}{% if prDiffUrl %}MUST NOT read local workspace files for PR file context; use the fetched PR diff, the exact Diff URL in the Changed Files table, or `{{prDiffUrl}}/all{{prDiffQuery}}` only{% else %}{% if contextInstruction %}{{contextInstruction}}{% else %}MAY read full file context as needed via `read`{% endif %}{% endif %}{% endif %}
4. {% if snapshotId %}Treat snapshot ID `sha256:{{snapshotId}}` as immutable; report stale or missing evidence instead of expanding scope{% endif %}
5. Use incremental `yield` sections for findings and verdict fields; do NOT call a separate finding tool
6. When the verdict is ready, stop. Write one tool-free final assistant message whose JSON matches the output schema; you MAY still `yield` the same object in `data`. Do not keep searching for completeness

{% if skipDiff %}
### Diff Previews

{% if snapshotRef %}_Full diff is frozen at `{{snapshotRef}}`. Showing first ~{{linesPerFile}} lines per file for assignment planning._{% else %}_Full diff too large ({{ files | length }} files). Showing first ~{{linesPerFile}} lines per file._{% endif %}

{% for file in files %}
#### {{ file.path }}

{{ file.hunksPreview | trim | fence("diff") }}

{% endfor %}
{% else %}

### Diff

<diff>
{{rawDiff}}
</diff>
{% endif %}

{% if additionalInstructions %}
### Additional Instructions

{{additionalInstructions}}
{% endif %}
