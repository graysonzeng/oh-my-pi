import { describe, expect, it } from "bun:test";
import {
	attributeSubagentError,
	isTerminalSubagentCredentialFailure,
	shouldKeepAliveSubagent,
} from "@oh-my-pi/pi-coding-agent/task/error-attribution";

describe("attributeSubagentError", () => {
	it.each([
		// Misrouted subagent failures name their transport.
		[
			"Connect error invalid_argument: Error",
			{ provider: "cursor", model: "cursor/default" },
			"[cursor/cursor/default] Connect error invalid_argument: Error",
		],
		[
			undefined,
			{ provider: "anthropic", model: "claude-sonnet-4-5" },
			"[anthropic/claude-sonnet-4-5] Subagent failed",
		],
		["   ", undefined, "Subagent failed"],
		// The provider's original text is preserved verbatim.
		["  first line\nsecond line  ", undefined, "  first line\nsecond line  "],
		["boom", undefined, "boom"],
		["boom", {}, "boom"],
		// No prefix when the message already names the provider.
		[
			"Cursor stream ended before turnEnded",
			{ provider: "cursor", model: "gpt-5" },
			"Cursor stream ended before turnEnded",
		],
		["boom", { model: "gpt-5" }, "[gpt-5] boom"],
		["boom", { provider: "openai" }, "[openai] boom"],
	])("%p with %p → %p", (message, identity, expected) => {
		expect(attributeSubagentError(message, identity)).toBe(expected);
	});
});

describe("isTerminalSubagentCredentialFailure", () => {
	it("treats auth_unavailable and prepaid billing as dead children", () => {
		expect(
			isTerminalSubagentCredentialFailure(
				"503 auth_unavailable: no auth available (providers=xai, model=grok-4.7; last upstream error: You have run out of credits or need a Grok subscription. Add credits at https://grok.com/?_s=usage or upgrade at https://grok.com/supergrok. [WKE=personal-team-blocked:spending-limit]) retry-after-ms=1683000",
			),
		).toBe(true);
		expect(isTerminalSubagentCredentialFailure("503 auth_unavailable: no auth available")).toBe(true);
		expect(isTerminalSubagentCredentialFailure("HTTP 402 Payment Required")).toBe(true);
	});

	it("does not treat a resettable rate limit as a dead child", () => {
		expect(isTerminalSubagentCredentialFailure("429 too many requests. retry-after-ms=2000")).toBe(false);
		expect(isTerminalSubagentCredentialFailure(undefined)).toBe(false);
	});

	it("drops keep-alive when the child cannot take another turn", () => {
		expect(
			shouldKeepAliveSubagent({
				requestedKeepAlive: true,
				errorMessage: "503 auth_unavailable: no auth available",
			}),
		).toBe(false);
		expect(shouldKeepAliveSubagent({ requestedKeepAlive: true, errorMessage: undefined })).toBe(true);
		expect(
			shouldKeepAliveSubagent({
				requestedKeepAlive: false,
				errorMessage: undefined,
			}),
		).toBe(false);
	});
});
