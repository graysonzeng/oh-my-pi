import { type LineRange, mergeLineRanges, parseLineRanges } from "./line-ranges";
import { parseTailCount } from "./path-utils";
import { splitInternalUrlSel, splitPathAndSel } from "@oh-my-pi/pi-utils";
import { ToolError } from "./tool-errors";
/** Parsed representation of a path-embedded selector. */
export type ParsedSelector =
	| { kind: "none" }
	| { kind: "raw" }
	| { kind: "conflicts" }
	| { kind: "image" }
	| { kind: "lines"; ranges: [LineRange, ...LineRange[]]; raw?: boolean }
	/** `:-N`, the last N lines; `ranges` holds the other chunks of a mixed list (`:1-12,-15`). */
	| { kind: "tail"; count: number; ranges?: [LineRange, ...LineRange[]]; raw?: boolean };

/** A selector with absolute bounds, so a tail cannot silently read from the head; see {@link resolveTailSelector}. */
export type ResolvedSelector = Exclude<ParsedSelector, { kind: "tail" }>;

/** Whether the selector requested verbatim/raw output (alone or combined with a range). */
export function isRawSelector(parsed: ParsedSelector): boolean {
	return parsed.kind === "raw" || ((parsed.kind === "lines" || parsed.kind === "tail") && parsed.raw === true);
}

/** Whether the selector requested multiple line ranges. */
export function isMultiRange(parsed: ParsedSelector): boolean {
	return (
		(parsed.kind === "lines" && parsed.ranges.length > 1) || (parsed.kind === "tail" && parsed.ranges !== undefined)
	);
}

/**
 * Pin a `:-N` tail selector to absolute lines against a source of `totalLines` lines; other selectors pass
 * through. The last N lines become one inclusive range clamped to the source, so downstream slicing behaves
 * exactly as for an explicit `:N-M`; ranges listed with the tail join it, merged where they overlap or touch.
 */
export function resolveTailSelector(parsed: ParsedSelector, totalLines: number): ResolvedSelector {
	if (parsed.kind !== "tail") return parsed;
	const startLine = Math.max(1, totalLines - parsed.count + 1);
	const tail = { startLine, endLine: Math.max(startLine, totalLines) };
	return { kind: "lines", ranges: mergeLineRanges([...(parsed.ranges ?? []), tail]), raw: parsed.raw };
}

/** Bare selector keywords and the selector each one names. */
const KEYWORD_SELECTORS: Record<string, ParsedSelector> = {
	raw: { kind: "raw" },
	conflicts: { kind: "conflicts" },
	img: { kind: "image" },
};

function selectorChunkLooksReadLike(chunk: string): boolean {
	return (
		Object.hasOwn(KEYWORD_SELECTORS, chunk.toLowerCase()) ||
		/^-\d+(?:[-+]\d+)?$/.test(chunk) ||
		parseLineRanges(chunk) !== null
	);
}

/** Parse a bare (non-compound) chunk as a line-range list, a tail count, or a list mixing both. */
function parseRangeOrTail(chunk: string, raw: boolean): ParsedSelector | null {
	const ranges = parseLineRanges(chunk);
	if (ranges) return { kind: "lines", ranges, ...(raw && { raw }) };
	// A list with tails (`1-12,-15`, `-15`) keeps the longest tail.
	let count = 0;
	const listed: string[] = [];
	for (const part of chunk.split(",")) {
		const partCount = parseTailCount(part);
		if (partCount !== null) count = Math.max(count, partCount);
		else listed.push(part);
	}
	if (count === 0) return null;
	const listedRanges = listed.length > 0 ? parseLineRanges(listed.join(",")) : undefined;
	if (listedRanges === null) return null;
	return { kind: "tail", count, ...(listedRanges && { ranges: listedRanges }), ...(raw && { raw }) };
}

export function parseSel(sel: string | undefined): ParsedSelector {
	if (!sel) return { kind: "none" };
	if (!sel.includes(":")) {
		const keyword = sel.toLowerCase();
		if (Object.hasOwn(KEYWORD_SELECTORS, keyword)) return { ...KEYWORD_SELECTORS[keyword]! };
		// Unrecognized selectors fall through; sqlite/archive/url readers consume their own colon syntax.
		return parseRangeOrTail(sel, false) ?? { kind: "none" };
	}
	// Compound selector: `1-50:raw`, `raw:1-50`, or `raw:-60` — one range list or tail plus the literal `raw`.
	// Other selector-like compounds are invalid rather than "none", or `read` would silently widen a
	// malformed selector like `local://5.log:conflicts:1-1` while `grep` rejects it.
	const chunks = sel.split(":");
	if (chunks.length === 2) {
		const [a, b] = chunks as [string, string];
		const rangeChunk = a.toLowerCase() === "raw" ? b : b.toLowerCase() === "raw" ? a : null;
		const parsed = rangeChunk === null ? null : parseRangeOrTail(rangeChunk, true);
		if (parsed) return parsed;
	}
	if (chunks.every(selectorChunkLooksReadLike)) {
		throw new ToolError(
			`Invalid selector ':${sel}'. Use :N, :N-M, :N+K, :N- (open-ended), :-N (last N lines), a comma-separated list of ranges, :raw, :img for SVG rendering, or a range combined with raw (e.g. :raw:50-100).`,
		);
	}
	// Unrecognized compound — fall through (sqlite/archive/url consume their own colon syntax).
	return { kind: "none" };
}

export function parseReadPathSelector(path: unknown): ParsedSelector {
	if (typeof path !== "string" || path.length === 0) return { kind: "none" };
	const split = /^[a-z][a-z0-9+.-]*:\/\//i.test(path)
		? splitInternalUrlSel(path, () => ({ selectors: "lines" }))
		: splitPathAndSel(path);
	return parseSel(split.sel);
}

/** Explicit bounded ranges and `:raw` must survive ordinary-session tool-output clamps. */
export function shouldPreserveExplicitReadRange(path: unknown): boolean {
	const parsed = parseReadPathSelector(path);
	return parsed.kind === "raw" || parsed.kind === "lines";
}

/** Read tool args historically use `path`; some call sites still pass `file_path`. */
export function readPathFromToolArgs(args: unknown): unknown {
	if (!args || typeof args !== "object") return undefined;
	if (Object.hasOwn(args, "path")) return Reflect.get(args, "path");
	if (Object.hasOwn(args, "file_path")) return Reflect.get(args, "file_path");
	return undefined;
}

/** Offset/limit of a selector's FIRST range for internal pagination; multi-range callers branch on `isMultiRange` first. */
export function selToOffsetLimit(parsed: ResolvedSelector): { offset?: number; limit?: number } {
	if (parsed.kind !== "lines") return {};
	const { startLine, endLine } = parsed.ranges[0];
	return { offset: startLine, limit: endLine !== undefined ? endLine - startLine + 1 : undefined };
}

/**
 * Compose optional Claude-style `offset`/`limit` kwargs onto the path-inline
 * selector contract (history supplement S3). Prefer embedding `:N` / `:raw:N-`
 * in `path`. An existing line selector wins when offset is omitted or repeats
 * its first range's start; limit only bounds a single open-ended selector.
 * A different offset is rejected instead of silently re-reading page 1.
 *
 * `0` is treated as omitted so providers that must send every JSON field
 * (strict required+nullable) can pass `offset: 0` / `limit: 0` without a
 * validation round-trip.
 *
 * Artifact URLs without an existing `:raw` get `:raw` injected so continue-read
 * pages the verbatim body (history E2/E3). Plain filesystem paths compose as
 * `path:301` / `path:301+K` — never force `:raw` onto hashline/preview reads.
 */
export function composeReadPaginationArgs(input: { path: string; offset?: number; limit?: number }): { path: string } {
	const offset = omitZeroPaginationKwarg(input.offset);
	const limit = omitZeroPaginationKwarg(input.limit);
	if (offset === undefined && limit === undefined) return { path: input.path };

	if (offset !== undefined && !(offset >= 1)) {
		throw new ToolError(`Invalid offset ${input.offset}: must be a 1-indexed positive line number.`);
	}
	if (limit !== undefined && !(limit >= 1)) {
		throw new ToolError(`Invalid limit ${input.limit}: must be a positive line count.`);
	}

	const parsed = parseReadPathSelector(input.path);
	if (parsed.kind === "lines" && (offset === undefined || offset === parsed.ranges[0].startLine)) {
		if (limit !== undefined && parsed.ranges.length === 1 && parsed.ranges[0].endLine === undefined) {
			const split = /^[a-z][a-z0-9+.-]*:\/\//i.test(input.path)
				? splitInternalUrlSel(input.path, () => ({ selectors: "lines" }))
				: splitPathAndSel(input.path);
			if (!split.sel!.includes(",")) {
				const selector = split
					.sel!.split(":")
					.map(chunk => (chunk.toLowerCase() === "raw" ? chunk : `${parsed.ranges[0].startLine}+${limit}`))
					.join(":");
				return { path: `${split.path}:${selector}` };
			}
		}
		return { path: input.path };
	}
	if (parsed.kind === "lines" || parsed.kind === "tail") {
		const next = offset !== undefined ? (limit !== undefined ? `:${offset}+${limit}` : `:${offset}-`) : `:1+${limit}`;
		const example =
			input.path.includes("local://") || input.path.includes("artifact://") ? "local://…:raw:301-" : "path:301";
		throw new ToolError(
			`Stale pagination kwargs: path already declares a line selector (${input.path}). ` +
				`Do not pass separate offset/limit — use the next-page locator from the previous read ` +
				`(for example ${example} or compose onto the path as ${next}). ` +
				`Received offset=${offset ?? "unset"} limit=${limit ?? "unset"}.`,
		);
	}

	const rangeSuffix =
		offset === undefined ? `:1+${limit}` : limit === undefined ? `:${offset}-` : `:${offset}+${limit}`;
	const hasRaw = parsed.kind === "raw" || input.path.split(":").some(chunk => chunk.toLowerCase() === "raw");
	if (hasRaw) return { path: `${input.path}${rangeSuffix}` };
	// Verbatim artifact/local spill continue-read needs :raw; ordinary files keep hashline selectors.
	if (/^(?:artifact|local):\/\//i.test(input.path)) return { path: `${input.path}:raw${rangeSuffix}` };
	return { path: `${input.path}${rangeSuffix}` };
}

/** Strict JSON schemas require every property; models send `0` for “unspecified”. */
function omitZeroPaginationKwarg(value: number | undefined): number | undefined {
	if (value === undefined) return undefined;
	const n = Math.floor(value);
	return n === 0 ? undefined : n;
}
