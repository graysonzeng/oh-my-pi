/** @jsxImportSource @oh-my-pi/pi-tui */
/**
 * Consult: mid-turn second-opinion request showing focus, model metadata, and
 * output, keeping the raw-output recovery footer visible when expanded.
 */
import { replaceTabs } from "@oh-my-pi/pi-tui/text/width";
import { sanitizeText } from "@oh-my-pi/pi-utils";
import { PREVIEW_LIMITS } from "../../utils/render-utils";
import { ErrorText } from "./agent-common";
import type { ToolPresenter, ToolView } from "./contract";
import { resultText } from "./default";
import { registerToolPresenter } from "./registry";

/** Arguments shown on a pending `consult` call. */
export interface ConsultArgs {
	readonly focus?: string;
}

/** Result fields the transcript card reads. */
export interface ConsultDetails {
	readonly model?: string;
	readonly tokensOut?: number;
	readonly truncated?: boolean;
	readonly error?: string;
}

const RAW_OUTPUT_ARTIFACT_FOOTER_RE = /\[raw output: (?:local|artifact):\/\/([^\]]+)\]\s*$/;

function cleanFocus(focus: string | undefined): string {
	return typeof focus === "string" ? replaceTabs(sanitizeText(focus.trim())).replace(/[\r\n]+/g, " ") : "";
}

/** Keep the recovery footer out of the collapsed body so expansion can still show it. */
function extractRawOutputFooter(text: string): { readonly body: string; readonly footer?: string } {
	const match = text.match(RAW_OUTPUT_ARTIFACT_FOOTER_RE);
	if (!match || match.index === undefined) return { body: text };
	return {
		body: text.slice(0, match.index).replace(/\n$/, ""),
		footer: match[0].trimEnd(),
	};
}

export const consultPresenter: ToolPresenter<ConsultArgs, ConsultDetails> = {
	merge: true,
	call(args): ToolView {
		const focus = cleanFocus(args.focus);
		return {
			head: {
				title: "Consult",
				target: "waiting",
				targetKind: "text",
			},
			...(focus
				? {
						body: (
							<text
								spans={[
									{ s: "dim", t: "Focus: " },
									{ s: "accent", t: focus },
								]}
								wrap="word"
							/>
						),
					}
				: {}),
		};
	},
	result(result, state, args): ToolView {
		const details = result.details;
		const focus = cleanFocus(args?.focus);
		const outputText = resultText(result).trimEnd();
		if (result.isError) {
			return {
				head: {
					title: "Consult",
					target: details?.error ? replaceTabs(sanitizeText(details.error)) : "error",
					targetKind: "text",
				},
				tone: "error",
				body: [
					focus ? (
						<text
							spans={[
								{ s: "dim", t: "Focus: " },
								{ s: "accent", t: focus },
							]}
							wrap="word"
						/>
					) : undefined,
					<ErrorText message={outputText || details?.error || "consult failed"} />,
				],
			};
		}
		const meta: string[] = [];
		if (details?.model) meta.push(replaceTabs(sanitizeText(details.model)));
		if (typeof details?.tokensOut === "number") meta.push(`${details.tokensOut} tok out`);
		if (details?.truncated) meta.push("truncated");
		const { body, footer } = extractRawOutputFooter(replaceTabs(sanitizeText(outputText)));
		const maxLines = state.expanded ? PREVIEW_LIMITS.OUTPUT_EXPANDED : PREVIEW_LIMITS.OUTPUT_COLLAPSED;
		return {
			head: {
				title: "Consult",
				...(details?.model
					? { target: replaceTabs(sanitizeText(details.model)), targetKind: "text" as const }
					: {}),
				...(meta.length > 0 ? { meta } : {}),
			},
			preview: { lines: maxLines },
			body: [
				focus ? (
					<text
						spans={[
							{ s: "dim", t: "Focus: " },
							{ s: "accent", t: focus },
						]}
						wrap="word"
					/>
				) : undefined,
				body ? <ansi text={body} /> : undefined,
				footer && state.expanded ? <text spans={[{ s: "toolOutput", t: footer }]} wrap="word" /> : undefined,
			],
		};
	},
};

registerToolPresenter("consult", consultPresenter);
