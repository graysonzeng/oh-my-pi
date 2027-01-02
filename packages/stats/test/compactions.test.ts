import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { getCompactionStatsByMethod } from "@oh-my-pi/omp-stats";
import { syncAllSessions } from "@oh-my-pi/omp-stats/aggregator";
import { closeDb, initDb } from "@oh-my-pi/omp-stats/db";
import { getGainDashboardStats } from "@oh-my-pi/omp-stats/gain-aggregator";
import { parseSessionFile } from "@oh-my-pi/omp-stats/parser";
import { getSessionsDir, getStatsDbPath } from "@oh-my-pi/pi-utils";
import { installStatsTestIsolation } from "./helpers/temp-agent";

installStatsTestIsolation("pi-stats-compactions-");

async function writeSession(fileName: string, entries: unknown[]): Promise<string> {
	const sessionFile = path.join(getSessionsDir(), "--Users--me--Code--compactions", fileName);
	const header = { type: "session", version: 3, id: fileName, timestamp: "2026-11-01T00:00:00.000Z", cwd: "/" };
	await Bun.write(sessionFile, `${[header, ...entries].map(entry => JSON.stringify(entry)).join("\n")}\n`);
	return sessionFile;
}

function compactionEntry(
	id: string,
	method: unknown,
	tokensBefore: unknown,
	tokensAfter: unknown,
	timestamp: unknown = "2026-11-01T12:00:00.000Z",
) {
	return {
		type: "compaction",
		id,
		parentId: null,
		timestamp,
		summary: "compacted",
		firstKeptEntryId: "kept",
		tokensBefore,
		tokensAfter,
		method,
	};
}

describe("compactions by method", () => {
	it("records all valid methods in compactions while keeping snapcompact_compactions strictly snapcompact-only", async () => {
		const t1 = "2026-11-01T10:00:00.000Z";
		const t2 = "2026-11-02T10:00:00.000Z";
		const t3 = "2026-11-03T10:00:00.000Z";
		await writeSession("01_methods.jsonl", [
			compactionEntry("c-handoff-1", "handoff", 10_000, 3_000, t1),
			compactionEntry("c-handoff-2", " handoff ", 8_000, 9_000, t3), // context grew: 0 savedTokens
			compactionEntry("c-structured", "structured", 12_000, 4_000, t2),
			compactionEntry("c-remote", "remote", 15_000, 5_000, t2),
			compactionEntry("c-snap", "snapcompact", 6_000, 2_000, t3),
		]);

		await syncAllSessions({ workers: 1 });
		const db = await initDb();

		const expectedAll = [
			{ method: "handoff", count: 2, totalTokensBefore: 18_000, totalTokensAfter: 12_000, savedTokens: 7_000 },
			{ method: "remote", count: 1, totalTokensBefore: 15_000, totalTokensAfter: 5_000, savedTokens: 10_000 },
			{ method: "snapcompact", count: 1, totalTokensBefore: 6_000, totalTokensAfter: 2_000, savedTokens: 4_000 },
			{ method: "structured", count: 1, totalTokensBefore: 12_000, totalTokensAfter: 4_000, savedTokens: 8_000 },
		];
		expect(getCompactionStatsByMethod(db)).toEqual(expectedAll);
		expect(getCompactionStatsByMethod()).toEqual(expectedAll);

		// `since` cutoff filters inclusively by timestamp.
		expect(getCompactionStatsByMethod(db, Date.parse(t2))).toEqual([
			{ method: "handoff", count: 1, totalTokensBefore: 8_000, totalTokensAfter: 9_000, savedTokens: 0 },
			{ method: "remote", count: 1, totalTokensBefore: 15_000, totalTokensAfter: 5_000, savedTokens: 10_000 },
			{ method: "snapcompact", count: 1, totalTokensBefore: 6_000, totalTokensAfter: 2_000, savedTokens: 4_000 },
			{ method: "structured", count: 1, totalTokensBefore: 12_000, totalTokensAfter: 4_000, savedTokens: 8_000 },
		]);

		// Historical snapcompact_compactions table and gain dashboard remain snapcompact-only.
		const snapRows = db
			.query<{ entry_id: string }, []>("SELECT entry_id FROM snapcompact_compactions ORDER BY entry_id")
			.all();
		expect(snapRows).toEqual([{ entry_id: "c-snap" }]);
		const gain = await getGainDashboardStats("all");
		expect(gain.bySource.compaction).toMatchObject({ hits: 1, savedTokens: 4_000 });
	});

	it("skips compaction entries with missing or invalid id, method, token counts, or timestamp", async () => {
		const sessionFile = await writeSession("02_invalid.jsonl", [
			compactionEntry("", "handoff", 1000, 500),
			compactionEntry("no-method", undefined, 1000, 500),
			compactionEntry("blank-method", "   ", 1000, 500),
			compactionEntry("numeric-method", 42, 1000, 500),
			compactionEntry("no-tokens-after", "structured", 1000, undefined),
			compactionEntry("string-tokens", "remote", "1000", 500),
			compactionEntry("bad-ts", "handoff", 1000, 500, "not-a-timestamp"),
			compactionEntry("numeric-ts", "handoff", 1000, 500, 1762000000000),
			compactionEntry("valid", "remote", 2000, 500),
		]);
		// Append a raw line with non-finite JSON number (`1e999` parses as Infinity).
		await fs.appendFile(
			sessionFile,
			'{"type":"compaction","id":"inf-tokens","timestamp":"2026-11-01T12:00:00.000Z","method":"handoff","tokensBefore":1e999,"tokensAfter":500}\n',
		);

		const parsed = await parseSessionFile(sessionFile);
		expect(parsed.compactions.map(c => c.entryId)).toEqual(["valid"]);
		expect(parsed.snapcompactCompactions).toEqual([]);

		await syncAllSessions({ workers: 1 });
		expect(getCompactionStatsByMethod(await initDb())).toEqual([
			{ method: "remote", count: 1, totalTokensBefore: 2000, totalTokensAfter: 500, savedTokens: 1500 },
		]);
	});

	it("stays idempotent across incremental appends, in-place rewrites, deletions, and fork handoff", async () => {
		const eHandoff = compactionEntry("c1", "handoff", 4000, 1500, "2026-11-01T12:00:00.000Z");
		const eStructured = compactionEntry("c2", "structured", 5000, 2000, "2026-11-01T12:05:00.000Z");
		const parent = await writeSession("03_parent.jsonl", [eHandoff, eStructured]);
		const t0 = new Date("2026-11-01T12:00:00.000Z");
		await fs.utimes(parent, t0, t0);
		await syncAllSessions({ workers: 1 });

		// Fork copies the same entries: must not double count.
		await writeSession("04_fork.jsonl", [eHandoff, eStructured]);
		await syncAllSessions({ workers: 1 });
		const db = await initDb();
		expect(getCompactionStatsByMethod(db)).toEqual([
			{ method: "handoff", count: 1, totalTokensBefore: 4000, totalTokensAfter: 1500, savedTokens: 2500 },
			{ method: "structured", count: 1, totalTokensBefore: 5000, totalTokensAfter: 2000, savedTokens: 3000 },
		]);

		// Incremental append adds a new entry without duplicating existing rows.
		await fs.appendFile(
			parent,
			`${JSON.stringify(compactionEntry("c3", "remote", 6000, 1000, "2026-11-01T12:10:00.000Z"))}\n`,
		);
		await syncAllSessions({ workers: 1 });
		expect(getCompactionStatsByMethod(db)).toEqual([
			{ method: "handoff", count: 1, totalTokensBefore: 4000, totalTokensAfter: 1500, savedTokens: 2500 },
			{ method: "remote", count: 1, totalTokensBefore: 6000, totalTokensAfter: 1000, savedTokens: 5000 },
			{ method: "structured", count: 1, totalTokensBefore: 5000, totalTokensAfter: 2000, savedTokens: 3000 },
		]);

		// Same-size in-place rewrite refreshes tokensAfter without requiring a size change.
		await Bun.write(parent, (await Bun.file(parent).text()).replace('"tokensAfter":1500', '"tokensAfter":2000'));
		const t1 = new Date("2026-11-01T12:12:00.000Z");
		await fs.utimes(parent, t1, t1);
		await syncAllSessions({ workers: 1 });
		expect(getCompactionStatsByMethod(db)).toEqual([
			{ method: "handoff", count: 1, totalTokensBefore: 4000, totalTokensAfter: 2000, savedTokens: 2000 },
			{ method: "remote", count: 1, totalTokensBefore: 6000, totalTokensAfter: 1000, savedTokens: 5000 },
			{ method: "structured", count: 1, totalTokensBefore: 5000, totalTokensAfter: 2000, savedTokens: 3000 },
		]);

		// Deleting c3 removes it; dropping c2 from parent hands ownership to the fork.
		await writeSession("03_parent.jsonl", [compactionEntry("c1", "handoff", 4000, 2000, "2026-11-01T12:00:00.000Z")]);
		const t2 = new Date("2026-11-01T12:15:00.000Z");
		await fs.utimes(parent, t2, t2);
		await syncAllSessions({ workers: 1 });
		expect(getCompactionStatsByMethod(db)).toEqual([
			{ method: "handoff", count: 1, totalTokensBefore: 4000, totalTokensAfter: 2000, savedTokens: 2000 },
			{ method: "structured", count: 1, totalTokensBefore: 5000, totalTokensAfter: 2000, savedTokens: 3000 },
		]);

		// Removing c2 from the fork too removes it from compactions completely.
		await writeSession("04_fork.jsonl", [eHandoff]);
		await syncAllSessions({ workers: 1 });
		expect(getCompactionStatsByMethod(db)).toEqual([
			{ method: "handoff", count: 1, totalTokensBefore: 4000, totalTokensAfter: 2000, savedTokens: 2000 },
		]);

		// Repeating sync with no changes is a no-op.
		await syncAllSessions({ workers: 1 });
		expect(getCompactionStatsByMethod(db)).toEqual([
			{ method: "handoff", count: 1, totalTokensBefore: 4000, totalTokensAfter: 2000, savedTokens: 2000 },
		]);
	});

	it("upgrades a legacy stats.db without the compactions table and backfills idempotently", async () => {
		const sessionFile = await writeSession("05_legacy.jsonl", [
			compactionEntry("c-legacy-handoff", "handoff", 9000, 3000, "2026-11-05T08:00:00.000Z"),
			compactionEntry("c-legacy-snap", "snapcompact", 7000, 2000, "2026-11-05T08:05:00.000Z"),
		]);
		// First sync populates an authentic file_offsets row with a valid up-to-date parser_state.
		await syncAllSessions({ workers: 1 });
		closeDb();

		// Roll back only the new table and sentinel so the DB matches a pre-`compactions` stats.db
		// whose cursor is already at EOF with valid parser_state and all prior backfills complete.
		const legacy = new Database(getStatsDbPath());
		legacy.run("DROP TABLE compactions");
		legacy.query("DELETE FROM meta WHERE key = 'compactions_v1'").run();
		const offsetRow = legacy
			.query<{ parser_state: string | null }, [string]>(
				"SELECT parser_state FROM file_offsets WHERE session_file = ?",
			)
			.get(sessionFile);
		expect(offsetRow?.parser_state).not.toBeNull();
		legacy.close();

		await syncAllSessions({ workers: 1 });
		const db = await initDb();

		expect(db.query<{ value: string }, []>("SELECT value FROM meta WHERE key = 'compactions_v1'").get()?.value).toBe(
			"complete",
		);
		expect(getCompactionStatsByMethod(db)).toEqual([
			{ method: "handoff", count: 1, totalTokensBefore: 9000, totalTokensAfter: 3000, savedTokens: 6000 },
			{ method: "snapcompact", count: 1, totalTokensBefore: 7000, totalTokensAfter: 2000, savedTokens: 5000 },
		]);
		expect(db.query<{ entry_id: string }, []>("SELECT entry_id FROM snapcompact_compactions").all()).toEqual([
			{ entry_id: "c-legacy-snap" },
		]);

		// Re-running backfill after clearing the sentinel stays idempotent.
		db.query("DELETE FROM meta WHERE key = 'compactions_v1'").run();
		closeDb();
		await syncAllSessions({ workers: 1 });
		expect(getCompactionStatsByMethod(await initDb())).toEqual([
			{ method: "handoff", count: 1, totalTokensBefore: 9000, totalTokensAfter: 3000, savedTokens: 6000 },
			{ method: "snapcompact", count: 1, totalTokensBefore: 7000, totalTokensAfter: 2000, savedTokens: 5000 },
		]);
	});
});
