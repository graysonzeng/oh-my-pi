# read_omitted_content

Recover a bounded page of content omitted from an earlier tool result or historical message by structured compaction.

- Source: `packages/coding-agent/src/tools/read-omitted-content.ts`
- Approval: `"read"`. Only registered when the session provides structured recovery callbacks.

## Inputs

- Entry/page parameters identifying an omitted block on the active session branch (entries from other branches are rejected).

## Outputs

- Bounded text or image page with continuation metadata envelope so large originals can be reassembled page by page.
- Respects model image capability and tool authorization checks.
