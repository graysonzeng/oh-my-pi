import { describe, expect, it } from "bun:test";
import { Settings } from "@oh-my-pi/pi-coding-agent/config/settings";
import { GoalRuntime } from "@oh-my-pi/pi-coding-agent/goals/runtime";
import type { GoalModeState } from "@oh-my-pi/pi-coding-agent/goals/state";
import { GoalTool, type GoalToolInput } from "@oh-my-pi/pi-coding-agent/goals/tools/goal-tool";
import type { ToolSession } from "@oh-my-pi/pi-coding-agent/tools";
import { resolveApproval } from "@oh-my-pi/pi-coding-agent/tools/approval";
import type { Goal } from "@oh-my-pi/pi-coding-agent/tools/details/goal";

function goalState(goal: Partial<Goal> = {}, enabled = goal.status !== "paused"): GoalModeState {
	return {
		enabled,
		mode: "active",
		goal: {
			id: "goal-1",
			objective: "Ship it",
			status: "active",
			tokensUsed: 0,
			timeUsedSeconds: 0,
			createdAt: 0,
			updatedAt: 0,
			...goal,
		},
	};
}

/** GoalTool wired to a real GoalRuntime over in-memory state. */
function createToolHarness(initialState?: GoalModeState) {
	let state = structuredClone(initialState);
	const getState = () => structuredClone(state);
	const runtime = new GoalRuntime({
		getState,
		setState: next => {
			state = structuredClone(next);
		},
		getCurrentUsage: () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }),
		emit: async () => {},
		persist: () => {},
		sendHiddenMessage: async () => {},
		now: () => 0,
	});
	const tool = new GoalTool({
		settings: Settings.isolated({ "goal.hostGate.enabled": true }),
		getGoalRuntime: () => runtime,
		getGoalModeState: getState,
		snapshotConsultContext: () => ({ systemPrompt: [], messages: [] }),
		getTodoPhases: () => [],
	} as unknown as ToolSession);
	return { tool, runtime, getState };
}

describe("GoalTool", () => {
	it("creates a goal from the trimmed objective and requested budget", async () => {
		const h = createToolHarness();
		const created = await h.tool.execute("call", { op: "create", objective: "  Create route  ", token_budget: 10 });

		expect(created.details).toMatchObject({
			op: "create",
			goal: { objective: "Create route", tokenBudget: 10, status: "active" },
			remainingTokens: 10,
			completionBudgetReport: null,
		});
		expect(h.getState()).toMatchObject({ enabled: true, goal: { objective: "Create route" } });
	});

	it("keeps the goal active when op=complete fails the host gate", async () => {
		const h = createToolHarness(
			goalState({ objective: "Complete route", tokensUsed: 7, timeUsedSeconds: 3, tokenBudget: 10 }),
		);

		const nominated = await h.tool.execute("call", { op: "complete" });

		expect(nominated.details).toMatchObject({ op: "complete", gate: "continue", goal: { status: "active" } });
		expect(String(nominated.content[0] && "text" in nominated.content[0] ? nominated.content[0].text : "")).toContain(
			"Host gate: continue",
		);
		expect(h.getState()).toMatchObject({
			enabled: true,
			mode: "active",
			goal: { status: "active", hostGate: { pendingVerification: false, lastDecision: "continue" } },
		});
	});

	it.each<[string, GoalModeState | undefined, GoalToolInput, string]>([
		[
			"create when a goal already exists",
			goalState({ objective: "Existing" }),
			{ op: "create", objective: "New goal", token_budget: 10 },
			"cannot create a new goal because this session already has a goal",
		],
		["complete with no goal", undefined, { op: "complete" }, "cannot complete goal because no goal is active"],
		[
			"create with a whitespace objective",
			undefined,
			{ op: "create", objective: "   \t\n" },
			"objective is required when op=create",
		],
		...[0, -5].map((budget): [string, undefined, GoalToolInput, string] => [
			`create with token_budget ${budget}`,
			undefined,
			{ op: "create", objective: "Ship it", token_budget: budget },
			"token_budget must be a positive integer when provided",
		]),
	])("rejects %s without changing state", async (_name, initial, params, error) => {
		const h = createToolHarness(initial);
		await expect(h.tool.execute("call", params)).rejects.toThrow(error);
		expect(h.getState()).toEqual(initial);
	});

	it.each<[string, GoalModeState, GoalToolInput, Goal["status"], Partial<GoalModeState> | undefined, boolean | null]>([
		[
			"complete nominates a paused goal without completing it",
			goalState({ status: "paused" }),
			{ op: "complete" },
			"paused",
			{ enabled: false },
			null,
		],
		[
			"create is allowed after the previous goal completed",
			{ ...goalState({ status: "complete" }, false), mode: "exiting", reason: "completed" },
			{ op: "create", objective: "Next goal" },
			"active",
			{ enabled: true, goal: expect.objectContaining({ objective: "Next goal" }) },
			null,
		],
		[
			"get returns a paused goal even when disabled",
			goalState({ status: "paused" }),
			{ op: "get" },
			"paused",
			{ enabled: false },
			null,
		],
		["pause stops continuation", goalState(), { op: "pause" }, "paused", { enabled: false }, false],
		[
			"resume re-activates a paused goal",
			goalState({ status: "paused" }),
			{ op: "resume" },
			"active",
			{ enabled: true },
			true,
		],
		["drop clears goal state", goalState(), { op: "drop" }, "dropped", undefined, null],
	])("op %s", async (_name, initial, params, status, after, continues) => {
		const h = createToolHarness(initial);
		const result = await h.tool.execute("call", params);

		expect(result.details).toMatchObject({ op: params.op, goal: { status } });
		if (after) expect(h.getState()).toMatchObject({ ...after, goal: { status, ...after.goal } });
		else expect(h.getState()).toBeUndefined();
		if (continues !== null) expect(h.runtime.buildContinuationPrompt() !== undefined).toBe(continues);
	});

	it("auto-approves every op in write mode; always-ask prompts only for goal changes (#14368)", () => {
		const tool = new GoalTool({} as ToolSession);
		for (const op of ["get", "create", "complete", "pause", "resume", "drop"]) {
			expect(resolveApproval(tool, { op }, "write").policy).toBe("allow");
			expect(resolveApproval(tool, { op }, "always-ask").policy).toBe(op === "get" ? "allow" : "prompt");
		}
	});
});
