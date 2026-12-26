# session_search

Search past local session transcripts stored under the session history database and return bounded matching snippets with session locators.

- Source: `packages/coding-agent/src/tools/session-search.ts`
- Approval: `"read"`.

## Inputs

- Query parameters accepted by `SessionSearchTool` (`session-search.ts`) to filter historical sessions and snippets.

## Outputs

- Bounded text matches referencing `history://` locators, spilling oversized output through the standard streaming output cap.
