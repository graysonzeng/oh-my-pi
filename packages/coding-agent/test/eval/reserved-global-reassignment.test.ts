import { describe, expect, it } from "bun:test";
import { JsRuntime } from "../../src/eval/js/shared/runtime";
import { collectHooks, sharedJsRuntime } from "../helpers/codingagen-11";

describe("JsRuntime reserved global reassignment", () => {
	const rt = sharedJsRuntime("reserved-global-reassignment");

	it("retains a user reassignment of a reserved global across cells", async () => {
		await rt().run('var fs = await import("node:fs/promises");', undefined, collectHooks().hooks);
		expect(await rt().run("typeof fs.readFileSync;", undefined, collectHooks().hooks)).toBe("undefined");
	});

	it("isolates fs reassignment per runtime and restores default fs for fresh runtimes after dispose", async () => {
		const first = new JsRuntime({ initialCwd: process.cwd(), sessionId: "reserved-fs-owner-a" });
		try {
			await first.run('var fs = await import("node:fs/promises");', undefined, collectHooks().hooks);
			expect(await first.run("typeof fs.readFileSync;", undefined, collectHooks().hooks)).toBe("undefined");
		} finally {
			first.dispose();
		}
		const second = new JsRuntime({ initialCwd: process.cwd(), sessionId: "reserved-fs-owner-b" });
		try {
			expect(await second.run("typeof fs.readFileSync;", undefined, collectHooks().hooks)).toBe("function");
		} finally {
			second.dispose();
		}
	});
});
