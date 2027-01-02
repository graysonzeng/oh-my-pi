import { describe, expect, it } from "bun:test";
import type { ToolResultMessage } from "@oh-my-pi/pi-ai";
import * as snapcompact from "@oh-my-pi/snapcompact";
import { validateCompactionEvidenceFidelity } from "../src/compaction/compaction";
import { extractFileOpsFromMessage, formatFileOperations } from "../src/compaction/utils";
import { createAssistantMessage } from "./helpers";

const call = (name: string, path: string) => ({
	type: "toolCall" as const,
	id: `${name}-${path}`,
	name,
	arguments: { path },
});

/** Extracts file ops from one assistant message issuing `calls` ([tool, path] pairs). */
function fileListsOf(...calls: [string, string][]) {
	const fileOps = snapcompact.createFileOps();
	extractFileOpsFromMessage(createAssistantMessage(calls.map(([name, path]) => call(name, path))), fileOps, new Map());
	return { fileOps, ...snapcompact.computeFileLists(fileOps) };
}

describe("extractFileOpsFromMessage", () => {
	it.each([
		...[
			"50",
			"50-",
			"50-200",
			"50+150",
			"5-16,960-973",
			"2724..2727",
			"raw",
			"conflicts",
			"100-170:raw",
			"raw:2-4",
			"-60",
			"1-12,-15",
			"raw:-60",
			"-60:raw",
			"img",
			"1-3:raw,9:raw",
			"20:40,85:100",
		].map(selector => [`src/foo.ts:${selector}`, "src/foo.ts"]),
		// Archive members keep their path; only the trailing selector goes.
		["archive.zip:dir/file.ts:50-60", "archive.zip:dir/file.ts"],
		// Non-selector colons stay.
		...["archive.zip:dir/file.ts", "db.sqlite:users", "src/foo.ts"].map(path => [path, path]),
	])("lists a read of %s as %s", (input, expected) => {
		expect(fileListsOf(["read", input]).readFiles).toEqual([expected]);
	});

	it("dedupes the same file read through different selectors to one entry", () => {
		const { fileOps } = fileListsOf(
			["read", "docs/compaction.md:100-170:raw"],
			["read", "docs/compaction.md:8-16,128-139,384-388"],
			["read", "docs/compaction.md:raw"],
			["read", "docs/compaction.md"],
		);
		expect([...fileOps.read]).toEqual(["docs/compaction.md"]);
	});

	it("matches selector-suffixed reads against modified paths", () => {
		const { readFiles, modifiedFiles } = fileListsOf(["read", "src/login.ts:30-80"], ["write", "src/login.ts"]);
		expect(readFiles).toEqual([]);
		expect(modifiedFiles).toEqual(["src/login.ts"]);
	});

	it("skips internal URLs and web URLs so they never enter <files>", () => {
		const { readFiles, modifiedFiles } = fileListsOf(
			["read", "src/keep.ts"],
			["read", "local://ctx.md"],
			["read", "https://example.com/page"],
			["write", "conflict://1"],
			["write", "conflict://*"],
			// Tolerated `<file>:conflict://N` prefix typo form the write tool accepts.
			["write", "src/login.ts:conflict://3"],
			["edit", "agent://abc"],
		);
		expect(readFiles).toEqual(["src/keep.ts"]);
		expect(modifiedFiles).toEqual([]);
	});

	it("uses the read-time target so an existing colon-suffixed file stays distinct from its prefix", () => {
		const calls = [
			call("read", "notes:-60"),
			call("read", "notes"),
			call("read", "src/app.ts:-60"),
			call("read", "logo.svg:img"),
		];
		const results = new Map<string, ToolResultMessage>([
			[
				calls[0].id,
				{
					role: "toolResult",
					toolCallId: calls[0].id,
					toolName: "read",
					content: [{ type: "text", text: "literal colon file" }],
					details: { readTarget: { path: "notes:-60" } },
					isError: false,
					timestamp: 1,
				},
			],
			[
				calls[1].id,
				{
					role: "toolResult",
					toolCallId: calls[1].id,
					toolName: "read",
					content: [{ type: "text", text: "plain notes" }],
					details: { readTarget: { path: "notes" } },
					isError: false,
					timestamp: 2,
				},
			],
			[
				calls[2].id,
				{
					role: "toolResult",
					toolCallId: calls[2].id,
					toolName: "read",
					content: [{ type: "text", text: "app tail" }],
					details: { readTarget: { path: "src/app.ts", sel: "-60" } },
					isError: false,
					timestamp: 3,
				},
			],
			[
				calls[3].id,
				{
					role: "toolResult",
					toolCallId: calls[3].id,
					toolName: "read",
					content: [{ type: "text", text: "svg image" }],
					details: { readTarget: { path: "logo.svg", sel: "img" } },
					isError: false,
					timestamp: 4,
				},
			],
		]);
		const fileOps = snapcompact.createFileOps();
		extractFileOpsFromMessage(createAssistantMessage(calls), fileOps, results);
		expect([...fileOps.read].sort()).toEqual(["logo.svg", "notes", "notes:-60", "src/app.ts"]);
	});
});

describe("computeFileLists", () => {
	it("drops scheme:// URLs rehydrated from legacy compaction details", () => {
		const fileOps = snapcompact.createFileOps();
		// Simulate a pre-fix summary's details.readFiles/modifiedFiles fed straight
		// into fileOps without going through extractFileOpsFromMessage.
		fileOps.read.add("src/read-only.ts");
		fileOps.read.add("artifact://7");
		fileOps.edited.add("src/edited.ts");
		fileOps.edited.add("conflict://1");
		fileOps.written.add("local://ctx.md");
		const { readFiles, modifiedFiles } = snapcompact.computeFileLists(fileOps);
		expect(readFiles).toEqual(["src/read-only.ts"]);
		expect(modifiedFiles).toEqual(["src/edited.ts"]);
	});
});

describe("formatFileOperations", () => {
	it("renders one grouped <files> tree with Read/Write/RW markers", () => {
		const rendered = formatFileOperations(
			["src/a.ts", "src/b.ts"],
			["src/c.ts", "src/d.ts"],
			new Set(["src/a.ts", "src/b.ts", "src/c.ts"]),
		);
		expect(rendered).toBe(
			["<files>", "# src/", "a.ts (Read)", "b.ts (Read)", "c.ts (RW)", "d.ts (Write)", "</files>"].join("\n"),
		);
	});

	it("marks modified files Write when no read set is provided", () => {
		const rendered = formatFileOperations([], ["c.ts"]);
		expect(rendered).toBe(["<files>", "c.ts (Write)", "</files>"].join("\n"));
	});
});

describe("isUrlSchemePath", () => {
	it("flags internal URIs and web URLs", () => {
		expect(snapcompact.isUrlSchemePath("conflict://1")).toBe(true);
		expect(snapcompact.isUrlSchemePath("conflict://*")).toBe(true);
		expect(snapcompact.isUrlSchemePath("artifact://7")).toBe(true);
		expect(snapcompact.isUrlSchemePath("local://ctx.md")).toBe(true);
		expect(snapcompact.isUrlSchemePath("history://AuthLoader")).toBe(true);
		expect(snapcompact.isUrlSchemePath("https://example.com/page")).toBe(true);
		// Prefixed conflict typo form — scheme appears after a colon, not at start.
		expect(snapcompact.isUrlSchemePath("src/login.ts:conflict://3")).toBe(true);
	});

	it("leaves real filesystem paths untouched", () => {
		expect(snapcompact.isUrlSchemePath("src/foo.ts")).toBe(false);
		expect(snapcompact.isUrlSchemePath("C:/Users/me/file.ts")).toBe(false);
		expect(snapcompact.isUrlSchemePath("db.sqlite:users")).toBe(false);
		expect(snapcompact.isUrlSchemePath("archive.zip:dir/file.ts")).toBe(false);
		expect(snapcompact.isUrlSchemePath("docs/compaction.md:100-170:raw")).toBe(false);
	});
});

describe("compaction evidence fidelity", () => {
	it("reports omitted file, artifact, and unresolved-failure anchors", () => {
		const receipt = validateCompactionEvidenceFidelity({
			summary: "Implementation continued after compaction.",
			filePaths: ["src/session.ts"],
			artifactReferences: ["artifact://failure-log"],
			unresolvedFailureAnchors: ["TS2322"],
		});

		expect(receipt.status).toBe("fail");
		expect(receipt.missing).toEqual({
			file_paths: ["src/session.ts"],
			artifact_references: ["artifact://failure-log"],
			unresolved_failures: ["TS2322"],
		});
		expect(receipt.checked).toEqual({ file_paths: 1, artifact_references: 1, unresolved_failures: 1 });
		expect(receipt.summarySha256).toMatch(/^[a-f0-9]{64}$/);
	});

	it("fails open as unavailable when unresolved task state cannot be proven", () => {
		const receipt = validateCompactionEvidenceFidelity({
			summary: "Read src/session.ts; recover artifact://failure-log.",
			filePaths: ["src/session.ts"],
			artifactReferences: ["artifact://failure-log"],
		});

		expect(receipt.status).toBe("unavailable");
		expect(receipt.missing.file_paths).toEqual([]);
		expect(receipt.missing.artifact_references).toEqual([]);
		expect(receipt.unavailableKinds).toEqual(["unresolved_failures"]);
	});
});
