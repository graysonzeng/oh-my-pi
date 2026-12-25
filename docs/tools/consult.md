# consult

Ask a stronger configured model for mid-turn strategic guidance using a curated, secret-redacted projection of the current conversation transcript.

- Source: `packages/coding-agent/src/tools/consult.ts`
- Related: `packages/coding-agent/src/tools/consult-model.ts`, `packages/coding-agent/src/tools/consult-transcript.ts`, `packages/coding-agent/src/tools/consult-state.ts`
- Approval: `"read"`. Gated by `consult.enabled` and per-turn/per-session caps (`consult.maxUsesPerTurn`, `consult.maxUsesPerSession`).

## Inputs

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `focus` | string | No | Optional one-sentence question or conflict to resolve. Omit to send the curated transcript only. |

## Outputs

- Text response capped inline (spilling excess bytes through `allocateOutputArtifact()`).
- `details` records `model`, `tokensIn`, `tokensOut`, `costUsd`, `truncated`, `maxTokens`, and `error` on failure.
- Fails closed with `redaction_unavailable` when secret scanning is enabled (`secrets.enabled = "on"`) without an obfuscator or when redaction is inconsistent.
