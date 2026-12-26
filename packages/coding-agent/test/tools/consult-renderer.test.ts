import { describe, expect, it } from "bun:test";
import { staticEnvironment } from "@oh-my-pi/pi-tui/term/paint";
import { describeTree } from "@oh-my-pi/pi-tui/testing/corpus";
import { currentTheme } from "@oh-my-pi/pi-tui/theme/runtime";
import { consultPresenter } from "../../src/ui/tools/consult";
import { PREVIEW_LIMITS } from "@oh-my-pi/pi-coding-agent/utils/render-utils";

const ARTIFACT_URI = "artifact://88421";
const RECOVERY_FOOTER = `[raw output: ${ARTIFACT_URI}]`;

function bodyLine(index: number): string {
	return `consult-line#${index}#`;
}

function oversizedConsultOutput(bodyCount: number): string {
	const body = Array.from({ length: bodyCount }, (_, i) => bodyLine(i + 1)).join("\n");
	return `${body}\n${RECOVERY_FOOTER}`;
}

function presentConsult(text: string, expanded: boolean) {
	if (!consultPresenter.result) throw new Error("Expected consultPresenter.result");
	const view = consultPresenter.result(
		{
			content: [{ type: "text", text }],
			details: { model: "gpt-5.4", tokensOut: 48, truncated: true },
		},
		{ expanded, isPartial: false, argsComplete: true, executionStarted: true },
		{ focus: "lock the recovery path" },
	);
	if (!view) throw new Error("Expected consult result view");
	return view;
}

function serializeBody(body: unknown): string {
	const env = staticEnvironment(currentTheme());
	const nodes = Array.isArray(body) ? body : [body];
	return nodes
		.filter((node): node is NonNullable<typeof node> => node != null)
		.map(node => JSON.stringify(describeTree(node as never, env, 200)))
		.join("\n");
}

describe("consultPresenter recovery footer", () => {
	it("keeps the artifact URI as a separate body node in the expanded view", () => {
		const bodyCount = PREVIEW_LIMITS.OUTPUT_EXPANDED + 5;
		const view = presentConsult(oversizedConsultOutput(bodyCount), true);
		expect(view.preview).toEqual({ lines: PREVIEW_LIMITS.OUTPUT_EXPANDED });
		const serialized = serializeBody(view.body);
		expect(serialized).toContain(ARTIFACT_URI);
		expect(serialized).toContain(bodyLine(1));
		expect(serialized).toContain(bodyLine(bodyCount));
	});

	it("hides the recovery footer in the collapsed view", () => {
		const bodyCount = PREVIEW_LIMITS.OUTPUT_EXPANDED + 5;
		const view = presentConsult(oversizedConsultOutput(bodyCount), false);
		expect(view.preview).toEqual({ lines: PREVIEW_LIMITS.OUTPUT_COLLAPSED });
		const serialized = serializeBody(view.body);
		expect(serialized).toContain(bodyLine(1));
		expect(serialized).not.toContain(ARTIFACT_URI);
		expect(serialized).not.toContain(RECOVERY_FOOTER);
	});

	it("still surfaces the footer when the expanded body fits the line cap", () => {
		const view = presentConsult(`${bodyLine(1)}\n${RECOVERY_FOOTER}`, true);
		const serialized = serializeBody(view.body);
		expect(serialized).toContain(bodyLine(1));
		expect(serialized).toContain(ARTIFACT_URI);
	});
});
