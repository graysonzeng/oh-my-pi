## Code Review Request

Mode: custom instructions.
{% if repository %}

Repository: `{{repository}}` — not the session cwd; the reviewer MUST run version-control commands there and resolve `read` paths against it.
{% endif %}

## Distribution

Use `task` with a `tasks` array. Set `agent: "reviewer"` inside the `tasks[]` item (`tasks[].agent`), never at the top level or omitted. Create exactly **1 reviewer task**; assignment MUST include custom instructions.

Use the `task` tool with `agent: "reviewer"`, shared `context`, and a `tasks` array.
Create exactly **1 reviewer task**. Put the custom instructions and referenced evidence in `context`; keep the assignment scoped.
Use `effort: "high"`. Keep critical-contract review within the assigned scope; no automatic effort escalation.

### Reviewer Instructions

Reviewer MUST:
1. Follow the custom instructions below.
2. Read only referenced files and direct producer/consumer call sites needed to prove a finding; NEVER scan unrelated modules.
3. When the verdict is ready, stop. Write one tool-free final assistant message whose JSON matches the output schema; you MAY still `yield` the same object in `data`. Do not keep searching for completeness.

## Custom Instructions

{{instructions}}
