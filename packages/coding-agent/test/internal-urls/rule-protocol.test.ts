import { afterEach, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import type { Rule } from "@oh-my-pi/pi-coding-agent/capability/rule";
import { resetActiveRulesForTests, setActiveRules } from "@oh-my-pi/pi-coding-agent/capability/rule";
import { parseInternalUrl } from "@oh-my-pi/pi-coding-agent/internal-urls/parse";
import { RuleProtocolHandler } from "@oh-my-pi/pi-coding-agent/internal-urls/rule-protocol";

function makeRule(name: string, content: string): Rule {
	return {
		name,
		path: `/tmp/${name}.md`,
		content,
		_source: { provider: "test", providerName: "test", path: `/tmp/${name}.md`, level: "user" },
	};
}

afterEach(resetActiveRulesForTests);

it("resolves and completes scoped subagent rules without leaking them to other callers (#10624)", async () => {
	setActiveRules([makeRule("main-only", "main body")]);
	const context = { rules: [makeRule("scout-only", "scout body")] };
	const handler = new RuleProtocolHandler();
	const scoped = parseInternalUrl("rule://scout-only");
	expect((await handler.resolve(scoped, context)).content.trim()).toBe("scout body");
	expect((await handler.complete(undefined, context)).map(c => c.value)).toEqual(["scout-only"]);
	await expect(handler.resolve(scoped)).rejects.toThrow("Unknown rule");
	expect((await handler.resolve(parseInternalUrl("rule://main-only"))).content.trim()).toBe("main body");
});

it("returns the on-disk body with frontmatter stripped when the cached snapshot is stale", async () => {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "rule-protocol-"));
	const filePath = path.join(dir, "live.md");
	try {
		await Bun.write(filePath, "stale seed\n");
		const rule: Rule = {
			name: "live",
			path: filePath,
			content: "stale cached body",
			_source: { provider: "test", providerName: "test", path: filePath, level: "user" },
		};
		await Bun.write(filePath, "---\nname: live\ndescription: ignored\n---\nupdated body\n");

		const resource = await new RuleProtocolHandler().resolve(parseInternalUrl("rule://live"), { rules: [rule] });
		expect(resource.content).toBe("updated body");
		expect(resource.size).toBe(Buffer.byteLength("updated body", "utf-8"));
		expect(resource.sourcePath).toBe(filePath);
	} finally {
		await fs.rm(dir, { recursive: true, force: true });
	}
});

it("keeps the cached body when the rule has no file or the file is missing", async () => {
	const missing = path.join(os.tmpdir(), `rule-protocol-missing-${process.pid}-${Date.now()}.md`);
	const rules: Rule[] = [
		{
			name: "virtual",
			path: "",
			content: "virtual body",
			_source: { provider: "test", providerName: "test", path: "", level: "user" },
		},
		{
			name: "missing",
			path: missing,
			content: "cached body",
			_source: { provider: "test", providerName: "test", path: missing, level: "user" },
		},
	];

	const virtual = await new RuleProtocolHandler().resolve(parseInternalUrl("rule://virtual"), { rules });
	expect(virtual.content).toBe("virtual body");
	expect(virtual.size).toBe(Buffer.byteLength("virtual body", "utf-8"));

	const absent = await new RuleProtocolHandler().resolve(parseInternalUrl("rule://missing"), { rules });
	expect(absent.content).toBe("cached body");
	expect(absent.size).toBe(Buffer.byteLength("cached body", "utf-8"));
});
