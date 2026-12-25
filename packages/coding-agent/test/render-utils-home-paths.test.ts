import { afterEach, describe, expect, it, spyOn } from "bun:test";
import * as os from "node:os";
import { HomeTextMemo, shortenEmbeddedPaths } from "@oh-my-pi/pi-coding-agent/utils/render-utils";

describe("shortenEmbeddedPaths", () => {
	it("shortens home paths wrapped in punctuation and keeps look-alike directories", () => {
		expect(shortenEmbeddedPaths("see /home/me/a.ts, then (/home/me/b) and /home/me.", "/home/me")).toBe(
			"see ~/a.ts, then (~/b) and ~.",
		);
		expect(shortenEmbeddedPaths("/home/meow and /home/me_old stay", "/home/me")).toBe(
			"/home/meow and /home/me_old stay",
		);
	});

	it("normalises separators of tilde paths in text that names no home", () => {
		expect(shortenEmbeddedPaths("cd ~\\proj\\src now", "/home/me")).toBe("cd ~/proj/src now");
	});

	it("matches a Windows home in any case and either separator", () => {
		expect(shortenEmbeddedPaths('open c:\\users\\me\\x.ts or "C:/Users/Me/y"', "C:\\Users\\Me")).toBe(
			'open ~/x.ts or "~/y"',
		);
	});

	it("shortens a home path when it is not the first token", () => {
		expect(shortenEmbeddedPaths("cat /home/me/app/file.ts", "/home/me")).toBe("cat ~/app/file.ts");
	});

	it("shortens multiple home paths inside compact JSON args", () => {
		expect(shortenEmbeddedPaths('{"a":"/home/me/one.ts","b":"/home/me/two.ts"}', "/home/me")).toBe(
			'{"a":"~/one.ts","b":"~/two.ts"}',
		);
	});

	it("keeps a Windows sibling directory sharing the home prefix", () => {
		expect(shortenEmbeddedPaths("open C:\\Users\\Me2\\x.ts", "C:\\Users\\Me")).toBe("open C:\\Users\\Me2\\x.ts");
	});
});

describe("HomeTextMemo", () => {
	afterEach(() => {
		spyOn(os, "homedir").mockRestore();
	});

	it("derives again once the home directory changes", () => {
		const memo = new HomeTextMemo(text => shortenEmbeddedPaths(text));
		spyOn(os, "homedir").mockReturnValue("/home/a");
		expect(memo.get("/home/a/x.ts")).toBe("~/x.ts");
		spyOn(os, "homedir").mockRestore();
		spyOn(os, "homedir").mockReturnValue("/home/b");
		expect(memo.get("/home/a/x.ts")).toBe("/home/a/x.ts");
	});
});
