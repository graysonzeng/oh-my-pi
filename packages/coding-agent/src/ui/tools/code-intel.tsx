/** @jsxImportSource @oh-my-pi/pi-tui */
/**
 * Code Intel: focused code-search summary with coverage, evidence count, and
 * confidence in the head metadata.
 */
import { replaceTabs } from "@oh-my-pi/pi-tui/text/width";
import { formatCount, sanitizeText } from "@oh-my-pi/pi-utils";
import { PREVIEW_LIMITS, shortenPath } from "../../utils/render-utils";
import { ErrorText } from "./agent-common";
import type { ToolPresenter, ToolView } from "./contract";
import { resultText } from "./default";
import { registerToolPresenter } from "./registry";

/** Arguments shown on a pending `code_intel` call. */
export interface CodeIntelArgs {
	readonly query?: string;
	readonly depth?: string;
	readonly path?: string;
}

/** Result fields the transcript card reads. */
export interface CodeIntelDetails {
	readonly error?: string;
	readonly found?: boolean;
	readonly coverage?: string;
	readonly evidenceCount?: number;
	readonly confidence?: string;
}

function cleanLine(text: string): string {
	return replaceTabs(sanitizeText(text)).replace(/[\r\n]+/g, " ");
}

export const codeIntelPresenter: ToolPresenter<CodeIntelArgs, CodeIntelDetails> = {
	inline: true,
	merge: true,
	call(args): ToolView {
		const meta: string[] = [];
		if (args.depth) meta.push(`depth:${cleanLine(args.depth)}`);
		if (args.path) meta.push(cleanLine(shortenPath(args.path)));
		return {
			inline: true,
			head: {
				title: "Code Intel",
				target: args.query ? cleanLine(args.query) : "?",
				targetKind: "text",
				...(meta.length > 0 ? { meta } : {}),
			},
		};
	},
	result(result, _state, args): ToolView {
		const details = result.details;
		if (result.isError || details?.error) {
			return {
				inline: true,
				head: { title: "Code Intel" },
				tone: "error",
				body: <ErrorText message={details?.error || resultText(result) || "code_intel failed"} />,
			};
		}
		const meta = [
			details?.coverage ?? "focused",
			formatCount("evidence", details?.evidenceCount ?? 0),
			details?.confidence ?? "low",
		];
		if (args?.path) meta.push(cleanLine(shortenPath(args.path)));
		const body = replaceTabs(sanitizeText(resultText(result)));
		return {
			inline: true,
			head: {
				title: "Code Intel",
				...(args?.query ? { target: cleanLine(args.query), targetKind: "text" as const } : {}),
				meta,
			},
			tone: details?.found ? "success" : "warning",
			preview: { lines: PREVIEW_LIMITS.OUTPUT_COLLAPSED },
			body: body ? <ansi text={body} /> : <text spans={[{ t: "(no output)", s: "muted" }]} wrap="word" />,
		};
	},
};

registerToolPresenter("code_intel", codeIntelPresenter);
