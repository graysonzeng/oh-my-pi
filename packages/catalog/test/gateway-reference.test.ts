import { describe, expect, test } from "bun:test";
import { buildModel } from "../src/build";
import { getBundledModelReferenceIndex } from "../src/identity/bundled";
import { buildModelReferenceIndex, inheritReferenceThinking, resolveModelReference } from "../src/identity/reference";
import type { Model, Provider } from "../src/types";
import { spec } from "./helpers/ucatalog2";

const index = getBundledModelReferenceIndex();

describe("Bundled model references", () => {
	test("excludes providers isolated from cross-provider bare-id enrichment", () => {
		const reference = resolveModelReference("glm-5.3-flash", index);
		expect(reference).toBeDefined();
		expect(reference?.provider).not.toBe("cline-pass");
	});

	test("Portkey @modal ids do not fuzzy-match bundled catalog entries", () => {
		expect(resolveModelReference("@modal/GLM-5-2-FP8", index)).toBeUndefined();
	});

	test.each(["fp8", "search", "thinking", "free"])("strips the compiled -%s marker for proxy recovery", marker => {
		expect(resolveModelReference(`claude-opus-4-6-${marker}`, index)?.id).toBe("claude-opus-4-6");
	});

	test("cross-provider references do not inherit wire routing thinking", () => {
		const kiloGigaPotato = resolveModelReference("giga-potato", index);
		expect(kiloGigaPotato?.provider).toBe("kilo");
		expect(kiloGigaPotato?.thinking?.effortRouting).toBeDefined();
		expect(inheritReferenceThinking(undefined, kiloGigaPotato, "gateway")).toBeUndefined();
	});
});

test.each(["openai-completions", "openai-responses"] as const)(
	"resolves %s Vercel cache controls only for the Vercel endpoint",
	api => {
		const routing = { only: ["anthropic"], caching: "auto" as const, cacheAnchorItems: 1, cacheTtl: "1h" as const };
		const build = (provider: string, baseUrl: string) =>
			buildModel(
				spec(api, provider, "anthropic/claude-sonnet-4.6", { baseUrl, compat: { vercelGatewayRouting: routing } }),
			);
		const vercel = build("vercel-ai-gateway", "https://ai-gateway.vercel.sh/v1");
		expect(vercel.compat.isVercelGatewayHost).toBe(true);
		expect(vercel.compat.vercelGatewayRouting).toEqual(routing);
		expect(build("custom", "https://api.example.com/v1").compat.isVercelGatewayHost).toBe(false);
	},
);

describe("generic proxy metadata references", () => {
	const referenceModel = (overrides: {
		id: string;
		provider: Provider;
		contextWindow: number;
		maxTokens: number;
		cost?: Model<"openai-completions">["cost"];
	}): Model<"openai-completions"> =>
		buildModel({
			id: overrides.id,
			name: overrides.id,
			api: "openai-completions",
			provider: overrides.provider,
			baseUrl: "https://example.invalid/v1",
			reasoning: false,
			input: ["text"],
			cost: overrides.cost ?? { input: 1, output: 1, cacheRead: 0.1, cacheWrite: 0.1 },
			contextWindow: overrides.contextWindow,
			maxTokens: overrides.maxTokens,
		});

	test("prefers larger context window over provider identity", () => {
		const firstParty = referenceModel({
			id: "reference-fixture",
			provider: "zai",
			contextWindow: 8_000,
			maxTokens: 4_000,
		});
		const relay = referenceModel({
			id: "reference-fixture",
			provider: "openrouter",
			contextWindow: 1_000_000,
			maxTokens: 4_000,
		});
		const index = buildModelReferenceIndex([firstParty, relay]);
		expect(resolveModelReference("reference-fixture", index)?.provider).toBe("openrouter");
	});

	test("prefers complete cache pricing when limits match", () => {
		const unpaid = referenceModel({
			id: "reference-cache-fixture",
			provider: "moonshot",
			contextWindow: 128_000,
			maxTokens: 32_000,
			cost: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
		});
		const pricedRelay = referenceModel({
			id: "reference-cache-fixture",
			provider: "openrouter",
			contextWindow: 128_000,
			maxTokens: 32_000,
		});
		const index = buildModelReferenceIndex([unpaid, pricedRelay]);
		expect(resolveModelReference("reference-cache-fixture", index)?.provider).toBe("openrouter");
	});

	test("prefers openai over a relay when limits and cache pricing match", () => {
		const openai = referenceModel({
			id: "gpt-5.6-sol",
			provider: "openai",
			contextWindow: 272_000,
			maxTokens: 128_000,
		});
		const relay = referenceModel({
			id: "gpt-5.6-sol",
			provider: "openrouter",
			contextWindow: 272_000,
			maxTokens: 128_000,
		});
		const index = buildModelReferenceIndex([relay, openai]);
		expect(resolveModelReference("gpt-5.6-sol", index)?.provider).toBe("openai");
		expect(resolveModelReference("gpt-5.6-sol", index)?.contextWindow).toBe(272_000);
	});

	test("does not let zero-cost xai-oauth outrank a paid Grok reference", () => {
		const oauth = referenceModel({
			id: "grok-4.6",
			provider: "xai-oauth",
			contextWindow: 2_000_000,
			maxTokens: 2_000_000,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		});
		const xai = referenceModel({
			id: "grok-4.6",
			provider: "xai",
			contextWindow: 128_000,
			maxTokens: 32_000,
		});
		const index = buildModelReferenceIndex([oauth, xai]);
		expect(resolveModelReference("grok-4.6", index)?.provider).toBe("xai");
	});
});
