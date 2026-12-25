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

function createPrintSession(
	options: {
		lastAssistant?: AssistantMessage;
		onPrompt?: (emit: (event: AgentSessionEvent) => void) => void | Promise<void>;
		onTextOutputCommitted?: (committed: boolean) => void;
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
		setTextOutputCommitted: (committed: boolean) => {
			options.onTextOutputCommitted?.(committed);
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
	it("emits only the incremental delta for message_update", () => {
		const event: AgentSessionEvent = {
			type: "message_update",
			message: assistant,
			assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: "hel", partial: assistant },
		};
		const printed = JSON.parse(JSON.stringify(printableEvent(event)));
		expect(printed).toEqual({
			type: "message_update",
			assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: "hel" },
		});
	});

	it("drops the done-variant message snapshot from message_update", () => {
		const event: AgentSessionEvent = {
			type: "message_update",
			message: assistant,
			assistantMessageEvent: { type: "done", reason: "stop", message: assistant },
		};
		const printed = JSON.parse(JSON.stringify(printableEvent(event)));
		expect(printed).toEqual({ type: "message_update", assistantMessageEvent: { type: "done", reason: "stop" } });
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
		const printed = JSON.parse(JSON.stringify(printableEvent(event)));
		expect(printed).toEqual({
			type: "tool_execution_update",
			toolCallId: "call-1",
			toolName: "bash",
		});
	});

	it("strips providerPayload from message_end but keeps the message content", () => {
		const event: AgentSessionEvent = { type: "message_end", message: assistant };
		const printed = JSON.parse(JSON.stringify(printableEvent(event))) as {
			message: Record<string, unknown>;
		};
		expect(printed.message.providerPayload).toBeUndefined();
		expect(printed.message.content).toEqual([{ type: "text", text: "hello" }]);
		expect(printed.message.model).toBe("gpt-test");
	});

	it("strips providerPayload from every message in agent_end", () => {
		const event: AgentSessionEvent = { type: "agent_end", messages: [assistant, assistant] };
		const printed = JSON.parse(JSON.stringify(printableEvent(event))) as {
			messages: Array<Record<string, unknown>>;
		};
		expect(printed.messages).toHaveLength(2);
		for (const message of printed.messages) expect(message.providerPayload).toBeUndefined();
	});
});

describe("runPrintMode deadline and broken-pipe contracts", () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("exits 1 with a stderr diagnostic when --max-time expires before any assistant message", async () => {
		const stderrLines: string[] = [];
		const committedStates: boolean[] = [];
		vi.spyOn(process.stderr, "write").mockImplementation(((chunk: unknown) => {
			stderrLines.push(String(chunk));
			return true;
		}) as never);
		const session = createPrintSession({
			lastAssistant: undefined,
			onTextOutputCommitted: committed => committedStates.push(committed),
		});

		const textExit = await runPrintMode(session, {
			mode: "text",
			messages: ["summarize"],
			deadline: Date.now() - 1,
		});
		expect(textExit).toBe(1);
		expect(stderrLines.join("")).toContain("Deadline exceeded");
		expect(stderrLines.join("")).toContain("--max-time");
		expect(committedStates).toEqual([false]);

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
		const committedStates: boolean[] = [];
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
			onTextOutputCommitted: committed => committedStates.push(committed),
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
		expect(committedStates).toEqual([false]);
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
