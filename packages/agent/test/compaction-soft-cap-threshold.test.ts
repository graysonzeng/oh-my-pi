import { describe, expect, it } from "bun:test";
import type { CompactionSettings } from "@oh-my-pi/pi-agent-core/compaction/compaction";
import {
	resolveThresholdTokens,
	resolveUsableContextTokens,
	shouldCompact,
} from "@oh-my-pi/pi-agent-core/compaction/compaction";

/** Production soft-cap: percent of window with no fixed token default. */
const SOFT_CAP_PERCENT = 60;

function settings(overrides: Partial<CompactionSettings> = {}): CompactionSettings {
	return {
		enabled: true,
		thresholdPercent: SOFT_CAP_PERCENT,
		thresholdTokens: -1,
		keepRecentTokens: 20_000,
		...overrides,
	};
}

describe("resolveThresholdTokens soft-cap / usable-window clamp", () => {
	it("uses 60% of window on large contexts when tokens are unset", () => {
		const s = settings();
		const window = 1_000_000;
		const usable = resolveUsableContextTokens(window, s);
		expect(usable).toBe(850_000); // 1M − 15%
		expect(resolveThresholdTokens(window, s)).toBe(600_000);
		expect(shouldCompact(600_000, window, s)).toBe(false);
		expect(shouldCompact(600_000 + 1, window, s)).toBe(true);
	});

	it("compacts at the usable boundary when the default absolute reserve exceeds the remaining percent", () => {
		const s = settings();
		expect(resolveThresholdTokens(32_000, s)).toBe(15_616);
		expect(shouldCompact(15_616, 32_000, s)).toBe(false);
		expect(shouldCompact(15_617, 32_000, s)).toBe(true);
	});

	it("fixed-token path clamps to usable (= window − reserve), not window−1", () => {
		// Clamp correctness from #40: explicit fixed tokens must not bypass reserve.
		const s = settings({ thresholdTokens: 200_000, thresholdPercent: -1 });
		expect(resolveThresholdTokens(128_000, s)).toBe(108_800);
		expect(shouldCompact(108_801, 128_000, s)).toBe(true);
	});

	it("honors an explicit user token override below the percent soft-cap", () => {
		const s = settings({ thresholdTokens: 40_000 });
		expect(resolveThresholdTokens(1_000_000, s)).toBe(40_000);
	});

	it("legacy unset percent + tokens cap at DEFAULT_THRESHOLD_CEILING_TOKENS on wide windows", () => {
		const s = settings({ thresholdTokens: -1, thresholdPercent: -1 });
		const window = 1_000_000;
		expect(resolveThresholdTokens(window, s)).toBe(690_000);
	});

	it("honors a valid explicit reserve larger than the remaining percent", () => {
		const s = settings({ reserveTokens: 80_000 });
		expect(resolveThresholdTokens(128_000, s)).toBe(48_000);
		expect(shouldCompact(48_000, 128_000, s)).toBe(false);
		expect(shouldCompact(48_001, 128_000, s)).toBe(true);
	});
});
