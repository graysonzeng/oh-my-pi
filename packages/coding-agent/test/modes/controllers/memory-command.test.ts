import { describe, expect, it, vi } from "bun:test";
import { Settings } from "@oh-my-pi/pi-coding-agent/config/settings";
import { CommandController } from "@oh-my-pi/pi-coding-agent/modes/controllers/command-controller";
import type { InteractiveModeContext } from "@oh-my-pi/pi-coding-agent/modes/types";

function createMemoryContext(backend: string) {
	const showWarning = vi.fn();
	const showError = vi.fn();
	const presentCommandOutput = vi.fn();
	const session = {
		settings: Settings.isolated({ "memory.backend": backend }),
		sessionManager: { getCwd: () => "/tmp/project" },
	};
	const ctx = {
		commandSession: () => session,
		showWarning,
		showError,
		presentCommandOutput,
	} as unknown as InteractiveModeContext;
	return { ctx, showWarning, showError, presentCommandOutput };
}
describe("CommandController /memory stats and /memory diagnose", () => {
	it.each([
		["off", "/memory stats", "Memory backend is off — there is nothing to show."],
		["off", "/memory diagnose", "Memory backend is off — there is nothing to show."],
		["local", "/memory stats", "Memory stats is not available for the local backend."],
	])("backend %p: %s warns %p", async (backend, command, warning) => {
		const showWarning = vi.fn();
		const session = {
			settings: Settings.isolated({ "memory.backend": backend }),
			sessionManager: { getCwd: () => "/tmp/project" },
		};
		const ctx = { commandSession: () => session, showWarning } as unknown as InteractiveModeContext;
		await new CommandController(ctx).handleMemoryCommand(command);
		expect(showWarning).toHaveBeenCalledWith(warning);
	});

	it("surfaces unsupported export on the off backend instead of inventing a package", async () => {
		const { ctx, showWarning, presentCommandOutput } = createMemoryContext("off");
		const controller = new CommandController(ctx);

		await controller.handleMemoryCommand("/memory export");

		expect(presentCommandOutput).not.toHaveBeenCalled();
		expect(showWarning).toHaveBeenCalledWith(
			"Memory export is unsupported for the off backend (search results are never a full export).",
		);
	});

	it("requires a path for import-preview and lists transfer verbs in unknown usage", async () => {
		const { ctx, showError } = createMemoryContext("off");
		const controller = new CommandController(ctx);

		await controller.handleMemoryCommand("/memory import-preview");
		expect(showError).toHaveBeenCalledWith("Usage: /memory import-preview <path>");

		await controller.handleMemoryCommand("/memory unknownverb");
		expect(showError).toHaveBeenCalledWith(
			"Usage: /memory <view|stats|diagnose|clear|reset|enqueue|rebuild|queue|sync|export|import-preview|import-apply|mm ...>",
		);
	});
});
