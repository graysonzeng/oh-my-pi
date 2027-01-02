/**
 * Contract tests for explicit MCP `lazy: true`:
 * - startup never opens a transport
 * - no cache → no fake tools; config retained for status/reconnect
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { removeSyncWithRetries } from "@oh-my-pi/pi-utils";
import { MCPManager } from "../src/mcp/manager";
import type { MCPStdioServerConfig } from "../src/mcp/types";
import { TOOL_NAME } from "./fixtures/instructions-mcp";

const FIXTURE_PATH = path.join(import.meta.dir, "fixtures", "instructions-mcp.ts");
const BUN_EXEC = process.execPath;

void TOOL_NAME;

function lazyStdioConfig(): MCPStdioServerConfig {
	return {
		type: "stdio",
		command: BUN_EXEC,
		args: [FIXTURE_PATH],
		lazy: true,
	};
}

describe("MCP lazy: true", () => {
	let workDir: string;

	beforeEach(() => {
		workDir = fs.mkdtempSync(path.join(os.tmpdir(), "omp-mcp-lazy-"));
	});

	afterEach(() => {
		vi.restoreAllMocks();
		removeSyncWithRetries(workDir);
	});

	it("does not connect at startup and keeps config for status without fabricating tools", async () => {
		const manager = new MCPManager(workDir);
		const config = lazyStdioConfig();
		const source = {
			provider: "builtin",
			providerName: "OMP",
			path: path.join(workDir, "mcp.json"),
			level: "project" as const,
		};

		try {
			const result = await manager.connectServers({ lazySrv: config }, { lazySrv: source });

			expect(result.tools).toEqual([]);
			expect(result.connectedServers).toEqual([]);
			expect(result.errors.size).toBe(0);
			expect(manager.getConnectedServers()).toEqual([]);
			expect(manager.getConnectionStatus("lazySrv")).toBe("disconnected");
			expect(manager.getServerConfig("lazySrv")).toEqual(config);
			expect(manager.getSource("lazySrv")).toEqual(source);
			expect(manager.getAllServerNames()).toContain("lazySrv");
		} finally {
			await manager.disconnectAll();
		}
	});
});
