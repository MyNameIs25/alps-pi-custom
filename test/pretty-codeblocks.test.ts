/** 功能：验证 Pretty Codeblocks 渲染与可逆 patch 生命周期 */

import assert from "node:assert/strict";
import test from "node:test";
import { Markdown } from "@earendil-works/pi-tui";
import { createPrettyCodeblocksRuntime } from "../src/features/pretty-codeblocks/index.ts";
import { trimTrailingRenderPadding } from "../src/features/chrome-frame/chrome.ts";
import { stripAnsi } from "./helpers.test.ts";

function createMarkdown(text: string): Markdown {
	const plain = (value: string) => value;
	return new Markdown(text, 0, 0, {
		heading: plain,
		link: plain,
		linkUrl: plain,
		code: plain,
		codeBlock: plain,
		codeBlockBorder: plain,
		quote: plain,
		quoteBorder: plain,
		hr: plain,
		listBullet: plain,
		bold: plain,
		italic: plain,
		strikethrough: plain,
		underline: plain,
		highlightCode: (code: string) => code.split("\n").map((line) => `\x1b[36m${line}\x1b[0m`),
	});
}

test("启用后 fenced code block 显示语言标签、背景和语法高亮且隐藏反引号", () => {
	const runtime = createPrettyCodeblocksRuntime({ fullWidth: false, boxStyle: false, showLangLabel: true });
	try {
		assert.equal(runtime.setEnabled(true), true);
		const lines = createMarkdown("```ts\nconst value = 1;\n```").render(30);
		const plain = stripAnsi(lines.join("\n"));

		assert.match(plain, / ts /);
		assert.match(plain, /const value = 1;/);
		assert.doesNotMatch(plain, /```/);
		assert.ok(lines.some((line) => line.includes("\x1b[48;2;34;36;58m")));
		assert.ok(lines.some((line) => line.includes("\x1b[36m")));
	} finally {
		runtime.dispose();
	}
});

test("普通 code block 在背景内保留一格横向 padding", () => {
	const runtime = createPrettyCodeblocksRuntime({ fullWidth: false, boxStyle: false, showLangLabel: false });
	try {
		runtime.setEnabled(true);
		const line = createMarkdown("```ts\nvalue\n```").render(12)[0]!;
		const background = "\x1b[48;2;34;36;58m";
		const backgroundText = line.slice(background.length, line.lastIndexOf("\x1b[0m"));
		assert.equal(stripAnsi(backgroundText), " value ");
	} finally {
		runtime.dispose();
	}
});

test("默认 code block 背景只覆盖内容与一格 padding", () => {
	const runtime = createPrettyCodeblocksRuntime({ boxStyle: false, showLangLabel: false });
	try {
		runtime.setEnabled(true);
		const line = createMarkdown("```ts\nvalue\n```").render(12)[0]!;
		const background = "\x1b[48;2;34;36;58m";
		const backgroundText = line.slice(background.length, line.lastIndexOf("\x1b[0m"));
		assert.equal(stripAnsi(backgroundText), " value ");
	} finally {
		runtime.dispose();
	}
});

test("默认 code block 换行后不会留下整行宽度的可复制空格", () => {
	const runtime = createPrettyCodeblocksRuntime({ boxStyle: false, showLangLabel: false });
	try {
		runtime.setEnabled(true);
		const rendered = createMarkdown("```sh\nalpha beta gamma\n```").render(10);
		const copiedLines = trimTrailingRenderPadding(rendered).map(stripAnsi);
		assert.ok(copiedLines.length > 1);
		for (const line of copiedLines) {
			assert.ok(line.length - line.trimEnd().length <= 1, JSON.stringify(line));
		}
	} finally {
		runtime.dispose();
	}
});

test("显式 full-width code block 仍可补齐整行背景", () => {
	const runtime = createPrettyCodeblocksRuntime({ fullWidth: true, boxStyle: false, showLangLabel: false });
	try {
		runtime.setEnabled(true);
		const line = createMarkdown("```ts\nvalue\n```").render(12)[0]!;
		assert.equal(stripAnsi(line), " value      ");
	} finally {
		runtime.dispose();
	}
});

test("环境变量可恢复 full-width 并兼容旧 COMPACT 开关", () => {
	const previousFullWidth = process.env.PI_PRETTY_CODEBLOCKS_FULL_WIDTH;
	const previousCompact = process.env.PI_PRETTY_CODEBLOCKS_COMPACT;
	const renderBackgroundText = () => {
		const runtime = createPrettyCodeblocksRuntime({ boxStyle: false, showLangLabel: false });
		try {
			runtime.setEnabled(true);
			const line = createMarkdown("```ts\nvalue\n```").render(12)[0]!;
			const background = "\x1b[48;2;34;36;58m";
			return stripAnsi(line.slice(background.length, line.lastIndexOf("\x1b[0m")));
		} finally {
			runtime.dispose();
		}
	};
	try {
		process.env.PI_PRETTY_CODEBLOCKS_FULL_WIDTH = "1";
		process.env.PI_PRETTY_CODEBLOCKS_COMPACT = "1";
		assert.equal(renderBackgroundText(), " value      ");

		delete process.env.PI_PRETTY_CODEBLOCKS_FULL_WIDTH;
		process.env.PI_PRETTY_CODEBLOCKS_COMPACT = "0";
		assert.equal(renderBackgroundText(), " value      ");

		process.env.PI_PRETTY_CODEBLOCKS_FULL_WIDTH = "0";
		assert.equal(renderBackgroundText(), " value ");
	} finally {
		if (previousFullWidth === undefined) delete process.env.PI_PRETTY_CODEBLOCKS_FULL_WIDTH;
		else process.env.PI_PRETTY_CODEBLOCKS_FULL_WIDTH = previousFullWidth;
		if (previousCompact === undefined) delete process.env.PI_PRETTY_CODEBLOCKS_COMPACT;
		else process.env.PI_PRETTY_CODEBLOCKS_COMPACT = previousCompact;
	}
});

test("普通 code block 的 padding 在窄宽度下不会溢出", () => {
	const runtime = createPrettyCodeblocksRuntime({ fullWidth: false, boxStyle: false, showLangLabel: false });
	try {
		runtime.setEnabled(true);
		for (const width of [1, 2, 3]) {
			const lines = createMarkdown("```ts\nvalue\n```").render(width);
			assert.ok(lines.every((line) => stripAnsi(line).length <= width), `width=${width}`);
		}
	} finally {
		runtime.dispose();
	}
});

test("关闭后恢复 Pi 原始 fenced code block 渲染", () => {
	const runtime = createPrettyCodeblocksRuntime({ fullWidth: false });
	try {
		runtime.setEnabled(true);
		assert.equal(runtime.setEnabled(false), false);
		const plain = stripAnsi(createMarkdown("```ts\nconst value = 1;\n```").render(30).join("\n"));
		assert.match(plain, /```ts/);
		assert.match(plain, /```/);
	} finally {
		runtime.dispose();
	}
});

test("释放时不会覆盖后来安装的 Markdown patch", () => {
	const proto = Markdown.prototype as any;
	const originalRenderToken = proto.renderToken;
	const runtime = createPrettyCodeblocksRuntime();
	try {
		runtime.setEnabled(true);
		const alpsRenderToken = proto.renderToken;
		const externalRenderToken = function (this: any, ...args: any[]) {
			return alpsRenderToken.apply(this, args);
		};
		proto.renderToken = externalRenderToken;

		runtime.dispose();

		assert.equal(proto.renderToken, externalRenderToken);
		const plain = stripAnsi(createMarkdown("```ts\nconst value = 1;\n```").render(30).join("\n"));
		assert.match(plain, /```ts/);
	} finally {
		proto.renderToken = originalRenderToken;
	}
});

test("新 runtime 接管后旧 runtime dispose 不会卸载当前 patch", () => {
	const older = createPrettyCodeblocksRuntime({ fullWidth: false });
	const newer = createPrettyCodeblocksRuntime({ fullWidth: false });
	try {
		older.setEnabled(true);
		newer.setEnabled(true);
		older.dispose();

		assert.equal(newer.isEnabled(), true);
		const plain = stripAnsi(createMarkdown("```ts\nconst value = 1;\n```").render(30).join("\n"));
		assert.doesNotMatch(plain, /```/);
	} finally {
		newer.dispose();
		older.dispose();
	}
});

test("boxed mode 在窄宽度和长语言标签下不超过 render width", () => {
	const runtime = createPrettyCodeblocksRuntime({ boxStyle: true, showLangLabel: true });
	try {
		runtime.setEnabled(true);
		for (const width of [3, 8, 12]) {
			const lines = createMarkdown("```typescript-with-a-long-label\nconst value = 1;\n```").render(width);
			assert.ok(lines.every((line) => stripAnsi(line).length <= width), `width=${width}`);
			if (width >= 4) assert.match(stripAnsi(lines[0]!).trimEnd(), /^╭.*╮$/);
		}
	} finally {
		runtime.dispose();
	}
});