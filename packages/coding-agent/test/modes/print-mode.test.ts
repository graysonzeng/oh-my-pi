/**
 * Contract: `--mode json` output stays linear in conversation size, print mode
 * fails loudly when `--max-time` expires before a final assistant reply exists,
 * and broken stdout pipes (`EPIPE`) during teardown do not escalate into a
 * fatal error.
 */
import { afterEach, describe, expect, it, vi } from "bun:test";
import { type } from "@oh-my-pi/omptype";
import { Agent, type AgentTool } from "@oh-my-pi/pi-agent-core";
import type { AssistantMessage } from "@oh-my-pi/pi-ai";
import { createMockModel } from "@oh-my-pi/pi-ai/providers/mock";
import { TempDir } from "@oh-my-pi/pi-utils";
import { ModelRegistry } from "../../src/config/model-registry";
import { Settings } from "../../src/config/settings";
import { PRINT_MODE_ERROR_ADVISOR_DRAIN_TIMEOUT_MS, printableEvent, runPrintMode } from "../../src/modes/print-mode";
import { AgentSession, type AgentSessionEvent } from "../../src/session/agent-session";
import { AuthStorage } from "../../src/session/auth-storage";
import { convertToLlm } from "../../src/session/messages";
import { SessionManager } from "../../src/session/session-manager";

const assistant: AssistantMessage = {
	role: "assistant",
	content: [{ type: "text", text: "hello" }],
	api: "openai-responses",
	provider: "openai",
	model: "gpt-test",
	usage: {} as AssistantMessage["usage"],
	stopReason: "stop",
	timestamp: 1,
	providerPayload: { type: "openaiResponsesHistory", provider: "openai", dt: true, items: [{ big: "blob" }] },
};

const wire = (event: AgentSessionEvent): unknown => JSON.parse(JSON.stringify(printableEvent(event)));

function createPrintSession(
	options: {
		lastAssistant?: AssistantMessage;
		onPrompt?: (emit: (event: AgentSessionEvent) => void) => void | Promise<void>;
		onTextOutput?: (mode: "buffered" | "discardable") => void;
		onAdvisorCatchup?: (timeoutMs: number) => void;
	} = {},
): AgentSession {
	let subscriber: ((event: AgentSessionEvent) => void) | undefined;
	return {
		extensionRunner: undefined,
		subscribe: (listener: (event: AgentSessionEvent) => void) => {
			subscriber = listener;
			return () => {};
		},
		settings: Settings.isolated(),
		sessionManager: {
			getHeader: () => undefined,
			buildSessionContext: () => ({ messages: [] }),
			getEntries: () => [],
			getCwd: () => process.cwd(),
			onPersistenceError: () => () => {},
			onPersistenceNotice: () => () => {},
		},
		disableStopTimeTodoReminders: () => {},
		prepareForHeadlessAdvisorDrain: () => {},
		waitForIdle: async () => {},
		waitForRunEnd: async () => {},
		isRunActive: false,
		setTextOutput: (mode: "buffered" | "discardable") => {
			options.onTextOutput?.(mode);
		},
		waitForAdvisorCatchup: async (timeoutMs: number) => {
			options.onAdvisorCatchup?.(timeoutMs);
			return true;
		},
		prompt: async () => {
			await options.onPrompt?.(event => subscriber?.(event));
		},
		getLastAssistantMessage: () => options.lastAssistant,
		dispose: async () => {},
	} as unknown as AgentSession;
}

describe("printableEvent", () => {
	it.each([
		[
			{ type: "text_delta", contentIndex: 0, delta: "hel", partial: assistant },
			{ type: "text_delta", contentIndex: 0, delta: "hel" },
		],
		[
			{ type: "done", reason: "stop", message: assistant },
			{ type: "done", reason: "stop" },
		],
	] as const)("does not repeat message history in %o", (assistantMessageEvent, expected) => {
		expect(wire({ type: "message_update", message: assistant, assistantMessageEvent })).toEqual({
			type: "message_update",
			assistantMessageEvent: expected,
		});
	});

	it("strips provider replay history from message_end and agent_end without dropping visible content", () => {
		const { providerPayload: _payload, ...visible } = assistant;
		expect(wire({ type: "message_end", message: assistant })).toEqual({ type: "message_end", message: visible });
		const terminal = wire({ type: "agent_end", messages: [assistant, assistant] }) as {
			type: string;
			messages: unknown[];
		};
		expect(terminal.type).toBe("agent_end");
		expect(terminal.messages).toEqual([visible, visible]);
	});

	it("strips args and partialResult from tool_execution_update while preserving call identity", () => {
		// Regression (BUG-02): streaming bash tool_execution_update snapshots
		// re-serialized cumulative output into NDJSON logs, causing multi-tens-of-MB bloat.
		const event: AgentSessionEvent = {
			type: "tool_execution_update",
			toolCallId: "call-1",
			toolName: "bash",
			args: { command: "pytest -vv" },
			partialResult: { content: [{ type: "text", text: "x".repeat(100_000) }] },
		};
		expect(wire(event)).toEqual({
			type: "tool_execution_update",
			toolCallId: "call-1",
			toolName: "bash",
		});
	});
});

describe("runPrintMode deadline and broken-pipe contracts", () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("exits 1 with a stderr diagnostic when --max-time expires before any assistant message", async () => {
		const stderrLines: string[] = [];
		const textOutputs: Array<"buffered" | "discardable"> = [];
		vi.spyOn(process.stderr, "write").mockImplementation(((chunk: unknown) => {
			stderrLines.push(String(chunk));
			return true;
		}) as never);
		const session = createPrintSession({
			lastAssistant: undefined,
			onTextOutput: mode => textOutputs.push(mode),
		});

		const textExit = await runPrintMode(session, {
			mode: "text",
			messages: ["summarize"],
			deadline: Date.now() - 1,
		});
		expect(textExit).toBe(1);
		expect(stderrLines.join("")).toContain("Deadline exceeded");
		expect(stderrLines.join("")).toContain("--max-time");
		expect(textOutputs).toEqual(["buffered"]);

		stderrLines.length = 0;
		const jsonExit = await runPrintMode(session, {
			mode: "json",
			messages: ["summarize"],
			deadline: Date.now() - 1,
		});
		expect(jsonExit).toBe(1);
		expect(stderrLines.join("")).toContain("Deadline exceeded");
	});

	it("keeps exit 0 for no-turn runs, tool-only stop turns, and unexpired deadlines", async () => {
		const stderrLines: string[] = [];
		vi.spyOn(process.stderr, "write").mockImplementation(((chunk: unknown) => {
			stderrLines.push(String(chunk));
			return true;
		}) as never);

		// No admitted agent turn (mirrors builtin-only commands)
		const noTurnExit = await runPrintMode(createPrintSession({ lastAssistant: undefined }), {
			mode: "text",
			messages: [],
			deadline: Date.now() - 1,
		});
		expect(noTurnExit).toBe(0);
		expect(stderrLines.join("")).not.toContain("Deadline exceeded");

		// Completed tool-only assistant message without text blocks
		const toolOnlyAssistant: AssistantMessage = {
			...assistant,
			content: [{ type: "toolCall", id: "call-edit", name: "edit", arguments: { path: "a.ts" } }],
			stopReason: "stop",
		};
		stderrLines.length = 0;
		const toolOnlyExit = await runPrintMode(createPrintSession({ lastAssistant: toolOnlyAssistant }), {
			mode: "text",
			messages: ["apply patch"],
			deadline: Date.now() - 1,
		});
		expect(toolOnlyExit).toBe(0);
		expect(stderrLines.join("")).not.toContain("Deadline exceeded");

		// Admitted turn without assistant message while deadline is still in the future
		stderrLines.length = 0;
		const futureDeadlineExit = await runPrintMode(createPrintSession({ lastAssistant: undefined }), {
			mode: "text",
			messages: ["work"],
			deadline: Date.now() + 60_000,
		});
		expect(futureDeadlineExit).toBe(0);
		expect(stderrLines.join("")).not.toContain("Deadline exceeded");
	});

	it("exits 1 when --max-time expires on an unfinished toolUse turn", async () => {
		const stderrLines: string[] = [];
		const stdoutLines: string[] = [];
		const textOutputs: Array<"buffered" | "discardable"> = [];
		const advisorTimeouts: number[] = [];
		vi.spyOn(process.stderr, "write").mockImplementation(((chunk: unknown) => {
			stderrLines.push(String(chunk));
			return true;
		}) as never);
		vi.spyOn(process.stdout, "write").mockImplementation(((chunk: unknown, cb?: (err?: Error | null) => void) => {
			stdoutLines.push(String(chunk));
			cb?.(null);
			return true;
		}) as never);

		const toolUseAssistant: AssistantMessage = {
			...assistant,
			content: [
				{ type: "text", text: "partial narration" },
				{ type: "toolCall", id: "call-edit", name: "edit", arguments: { path: "a.ts" } },
			],
			stopReason: "toolUse",
		};
		const session = createPrintSession({
			lastAssistant: toolUseAssistant,
			onTextOutput: mode => textOutputs.push(mode),
			onAdvisorCatchup: timeoutMs => advisorTimeouts.push(timeoutMs),
		});

		const textExit = await runPrintMode(session, {
			mode: "text",
			messages: ["apply patch"],
			deadline: Date.now() - 1,
		});
		expect(textExit).toBe(1);
		expect(stderrLines.join("")).toContain("Deadline exceeded");
		expect(stderrLines.join("")).toContain("--max-time");
		expect(stdoutLines.join("")).not.toContain("partial narration");
		expect(textOutputs).toEqual(["buffered"]);
		expect(advisorTimeouts).toEqual([PRINT_MODE_ERROR_ADVISOR_DRAIN_TIMEOUT_MS]);

		stderrLines.length = 0;
		advisorTimeouts.length = 0;
		const jsonExit = await runPrintMode(session, {
			mode: "json",
			messages: ["apply patch"],
			deadline: Date.now() - 1,
		});
		expect(jsonExit).toBe(1);
		expect(stderrLines.join("")).toContain("Deadline exceeded");
		expect(stderrLines.join("")).toContain("--max-time");
		expect(advisorTimeouts).toEqual([PRINT_MODE_ERROR_ADVISOR_DRAIN_TIMEOUT_MS]);
	});

	it("keeps exit 0 for an unfinished toolUse turn while the deadline is still in the future", async () => {
		const stderrLines: string[] = [];
		vi.spyOn(process.stderr, "write").mockImplementation(((chunk: unknown) => {
			stderrLines.push(String(chunk));
			return true;
		}) as never);

		const toolUseAssistant: AssistantMessage = {
			...assistant,
			content: [{ type: "toolCall", id: "call-edit", name: "edit", arguments: { path: "a.ts" } }],
			stopReason: "toolUse",
		};
		const exitCode = await runPrintMode(createPrintSession({ lastAssistant: toolUseAssistant }), {
			mode: "text",
			messages: ["apply patch"],
			deadline: Date.now() + 60_000,
		});
		expect(exitCode).toBe(0);
		expect(stderrLines.join("")).not.toContain("Deadline exceeded");
	});

	it("exits 1 when a live tool call is cut off by --max-time before a final reply", async () => {
		const stderrLines: string[] = [];
		const stdoutLines: string[] = [];
		vi.spyOn(process.stderr, "write").mockImplementation(((chunk: unknown) => {
			stderrLines.push(String(chunk));
			return true;
		}) as never);
		vi.spyOn(process.stdout, "write").mockImplementation(((chunk: unknown, cb?: (err?: Error | null) => void) => {
			stdoutLines.push(String(chunk));
			cb?.(null);
			return true;
		}) as never);

		const hangSchema = type({});
		const hangTool: AgentTool<typeof hangSchema, undefined> = {
			name: "hang",
			label: "Hang",
			description: "Block until the run abort signal fires",
			parameters: hangSchema,
			async execute(_toolCallId, _params, signal) {
				const { promise, resolve } = Promise.withResolvers<void>();
				if (signal?.aborted) resolve();
				else signal?.addEventListener("abort", () => resolve(), { once: true });
				await promise;
				return { content: [{ type: "text", text: "interrupted" }], details: undefined };
			},
		};
		const mock = createMockModel({
			responses: [{ content: [{ type: "toolCall", name: "hang", arguments: {} }] }],
		});
		const tempDir = await TempDir.create("@print-mode-tool-deadline-");
		const settings = Settings.isolated({
			"compaction.enabled": false,
			"retry.enabled": false,
			"todo.enabled": false,
		});
		const authStorage = await AuthStorage.create(":memory:");
		authStorage.keys.setRuntime("mock", "test-key");
		const deadline = Date.now() + 400;
		const session = new AgentSession({
			agent: new Agent({
				getApiKey: () => "test-key",
				initialState: { model: mock, systemPrompt: ["Test"], tools: [hangTool], messages: [] },
				convertToLlm,
				streamFn: mock.stream,
				deadline,
			}),
			sessionManager: SessionManager.inMemory(),
			settings,
			modelRegistry: new ModelRegistry(authStorage, tempDir.join("models.yml"), { settings }),
			toolRegistry: new Map([[hangTool.name, hangTool]]),
		});

		let toolStarted = false;
		let assistantStopReason: AssistantMessage["stopReason"] | undefined;
		session.subscribe(event => {
			if (event.type === "tool_execution_start") toolStarted = true;
			if (event.type === "message_end" && event.message.role === "assistant") {
				assistantStopReason = event.message.stopReason;
			}
		});

		try {
			const exitCode = await runPrintMode(session, {
				mode: "text",
				messages: ["run the hanging tool"],
				deadline,
			});
			expect(toolStarted).toBe(true);
			expect(assistantStopReason).toBe("toolUse");
			expect(mock.calls).toHaveLength(1);
			expect(exitCode).toBe(1);
			expect(stdoutLines.join("")).toBe("");
			expect(stderrLines.join("")).toContain("Deadline exceeded");
			expect(stderrLines.join("")).toContain("--max-time");
		} finally {
			await session.dispose();
			authStorage.close();
			await tempDir.remove();
		}
	});

	it("settles cleanly on stdout EPIPE and skips subsequent writes to the broken pipe", async () => {
		let writeCalls = 0;
		vi.spyOn(process.stdout, "write").mockImplementation(((_chunk: unknown, cb?: (err?: Error | null) => void) => {
			writeCalls++;
			const err = Object.assign(new Error("EPIPE: broken pipe, write"), { code: "EPIPE", syscall: "write" });
			cb?.(err);
			return false;
		}) as never);

		const session = createPrintSession({
			lastAssistant: assistant,
			onPrompt: emit => {
				emit({ type: "turn_start" });
				emit({ type: "message_start", message: assistant });
				emit({ type: "agent_end", messages: [assistant] });
			},
		});

		expect(await runPrintMode(session, { mode: "json", initialMessage: "hello" })).toBe(0);
		expect(writeCalls).toBe(1);
	});

	it("still rejects on non-EPIPE stdout write failures", async () => {
		vi.spyOn(process.stdout, "write").mockImplementation(((_chunk: unknown, cb?: (err?: Error | null) => void) => {
			const err = Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
			cb?.(err);
			return false;
		}) as never);

		const session = createPrintSession({
			lastAssistant: assistant,
			onPrompt: emit => {
				emit({ type: "turn_start" });
			},
		});

		await expect(runPrintMode(session, { mode: "json", initialMessage: "hello" })).rejects.toThrow("ENOSPC");
	});
});
