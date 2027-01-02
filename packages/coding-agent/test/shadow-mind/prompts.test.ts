import { describe, expect, it } from "bun:test";
import { getBundledAgent } from "@oh-my-pi/pi-coding-agent/task/agents";

describe("shadow-review prompts", () => {
	it("bundled reviewer tells the model to consume evidence without waiting", () => {
		const reviewer = getBundledAgent("reviewer");
		expect(reviewer?.shadowReview).toBe("code");
		expect(reviewer?.systemPrompt).toMatch(/shadow-review/i);
		expect(reviewer?.systemPrompt).toMatch(/Never wait for a shadow-review report/);
		expect(reviewer?.systemPrompt).toMatch(/If no such message arrives, finish the review on your own/);
	});
});
