/** 功能：验证 viewport 语义代码选区映射 实现者：alps 实现日期：2026-07-23 */

import assert from "node:assert/strict";
import test from "node:test";
import { Markdown } from "@earendil-works/pi-tui";
import { createPrettyCodeblocksRuntime } from "../src/features/pretty-codeblocks/index.ts";
import {
  captureSemanticRender,
  getSemanticSelectedText,
  locateSemanticCodeBlocks,
  recordSemanticCodeBlock,
} from "../src/features/fixed-bottom-editor/semantic-selection.ts";

const plain = (value: string) => value;

function createMarkdown(text: string): Markdown {
  return new Markdown(text, 1, 0, {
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

test("render capture 只收集当前同步 render pass 的代码块", () => {
  recordSemanticCodeBlock({
    source: "outside",
    segments: [{ renderedLine: "outside", text: "outside", contentStart: 0, contentWidth: 7, breakAfter: "none" }],
  });

  const captured = captureSemanticRender(() => {
    recordSemanticCodeBlock({
      source: "inside",
      segments: [{ renderedLine: " inside ", text: "inside", contentStart: 1, contentWidth: 6, breakAfter: "none" }],
    });
    return ["  inside "];
  });

  assert.deepEqual(captured.value, ["  inside "]);
  assert.equal(captured.blocks.length, 1);
  assert.equal(captured.blocks[0]?.source, "inside");
});

test("定位代码片段时排除外层 frame 与代码块自身 padding", () => {
  const captured = captureSemanticRender(() => {
    recordSemanticCodeBlock({
      source: "alpha",
      segments: [{ renderedLine: " alpha ", text: "alpha", contentStart: 1, contentWidth: 5, breakAfter: "none" }],
    });
    return ["    alpha  "];
  });

  const blocks = locateSemanticCodeBlocks(["    alpha  "], captured.blocks);

  assert.equal(blocks.length, 1);
  assert.deepEqual(blocks[0]?.segments[0], {
    line: 0,
    startCol: 4,
    endCol: 9,
    text: "alpha",
    breakAfter: "none",
  });
});

test("完整拖选视觉换行代码时恢复源码换行且不复制布局空格", () => {
  const captured = captureSemanticRender(() => {
    recordSemanticCodeBlock({
      source: "alpha beta\n  gamma",
      segments: [
        { renderedLine: " alpha ", text: "alpha", contentStart: 1, contentWidth: 5, breakAfter: "soft" },
        { renderedLine: " beta ", text: " beta", contentStart: 1, contentWidth: 5, breakAfter: "hard" },
        { renderedLine: "   gamma ", text: "  gamma", contentStart: 1, contentWidth: 7, breakAfter: "none" },
      ],
    });
    return ["  alpha ", "  beta ", "    gamma "];
  });
  const blocks = locateSemanticCodeBlocks(captured.value, captured.blocks);

  assert.equal(
    getSemanticSelectedText(blocks, { line: 0, col: 0 }, { line: 2, col: 20 }),
    "alpha beta\n  gamma",
  );
});

test("部分拖选跨视觉软换行时不会插入物理换行", () => {
  const captured = captureSemanticRender(() => {
    recordSemanticCodeBlock({
      source: "alpha beta",
      segments: [
        { renderedLine: "alpha", text: "alpha", contentStart: 0, contentWidth: 5, breakAfter: "soft" },
        { renderedLine: " beta", text: " beta", contentStart: 0, contentWidth: 5, breakAfter: "none" },
      ],
    });
    return ["  alpha", "   beta"];
  });
  const blocks = locateSemanticCodeBlocks(captured.value, captured.blocks);

  assert.equal(
    getSemanticSelectedText(blocks, { line: 0, col: 4 }, { line: 1, col: 6 }),
    "pha bet",
  );
});

test("选区同时命中多个代码块时回退到普通屏幕复制", () => {
  const captured = captureSemanticRender(() => {
    recordSemanticCodeBlock({
      source: "first",
      segments: [{ renderedLine: "first", text: "first", contentStart: 0, contentWidth: 5, breakAfter: "none" }],
    });
    recordSemanticCodeBlock({
      source: "second",
      segments: [{ renderedLine: "second", text: "second", contentStart: 0, contentWidth: 6, breakAfter: "none" }],
    });
    return ["first", "second"];
  });
  const blocks = locateSemanticCodeBlocks(captured.value, captured.blocks);

  assert.equal(getSemanticSelectedText(blocks, { line: 0, col: 0 }, { line: 1, col: 6 }), undefined);
});

test("Pretty Codeblocks producer 在真实 Markdown wrap 后提供源码映射", () => {
  const runtime = createPrettyCodeblocksRuntime({ fullWidth: false, boxStyle: false, showLangLabel: true });
  try {
    runtime.setEnabled(true);
    const source = "alpha beta gamma\n  delta";
    const captured = captureSemanticRender(() => createMarkdown(`\`\`\`sh\n${source}\n\`\`\``).render(10));
    const blocks = locateSemanticCodeBlocks(captured.value, captured.blocks);

    assert.equal(blocks.length, 1);
    assert.ok((blocks[0]?.segments.length ?? 0) > 2);
    const firstLine = blocks[0]!.segments[0]!.line;
    const lastLine = blocks[0]!.segments.at(-1)!.line;
    assert.equal(
      getSemanticSelectedText(blocks, { line: firstLine, col: 0 }, { line: lastLine, col: 100 }),
      source,
    );
  } finally {
    runtime.dispose();
  }
});

test("包含代码块外普通文本的选区回退到屏幕复制", () => {
  const captured = captureSemanticRender(() => {
    recordSemanticCodeBlock({
      source: "code",
      segments: [{ renderedLine: " code ", text: "code", contentStart: 1, contentWidth: 4, breakAfter: "none" }],
    });
    return ["prose", " code "];
  });
  const blocks = locateSemanticCodeBlocks(captured.value, captured.blocks);

  assert.equal(getSemanticSelectedText(blocks, { line: 0, col: 0 }, { line: 1, col: 6 }), undefined);
});

test("代码片段视觉行不连续时 locator fail closed", () => {
  const captured = captureSemanticRender(() => {
    recordSemanticCodeBlock({
      source: "firstsecond",
      segments: [
        { renderedLine: "first", text: "first", contentStart: 0, contentWidth: 5, breakAfter: "soft" },
        { renderedLine: "second", text: "second", contentStart: 0, contentWidth: 6, breakAfter: "none" },
      ],
    });
    return ["first", "unrelated prose", "second"];
  });

  assert.deepEqual(locateSemanticCodeBlocks(captured.value, captured.blocks), []);
});

test("含 tab 的完整代码块保留源码，部分选区回退屏幕复制", () => {
  const captured = captureSemanticRender(() => {
    recordSemanticCodeBlock({
      source: "\tvalue",
      segments: [{ renderedLine: "\tvalue", text: "\tvalue", contentStart: 0, contentWidth: 6, breakAfter: "none" }],
    });
    return ["\tvalue"];
  });
  const blocks = locateSemanticCodeBlocks(captured.value, captured.blocks);

  assert.equal(getSemanticSelectedText(blocks, { line: 0, col: 0 }, { line: 0, col: 20 }), "\tvalue");
  assert.equal(getSemanticSelectedText(blocks, { line: 0, col: 1 }, { line: 0, col: 4 }), undefined);
});

test("boxed Pretty Codeblocks 同样提供语义源码映射", () => {
  const runtime = createPrettyCodeblocksRuntime({ fullWidth: true, boxStyle: true, showLangLabel: true });
  try {
    runtime.setEnabled(true);
    const source = "const value = 1;";
    const captured = captureSemanticRender(() => createMarkdown(`\`\`\`ts\n${source}\n\`\`\``).render(24));
    const blocks = locateSemanticCodeBlocks(captured.value, captured.blocks);

    assert.equal(blocks.length, 1);
    assert.equal(
      getSemanticSelectedText(blocks, { line: 1, col: 0 }, { line: captured.value.length - 2, col: 100 }),
      source,
    );
  } finally {
    runtime.dispose();
  }
});

test("跨源码行的部分选区保留起始行之后的换行", () => {
  for (const boxStyle of [false, true]) {
    const runtime = createPrettyCodeblocksRuntime({ fullWidth: boxStyle, boxStyle, showLangLabel: false });
    try {
      runtime.setEnabled(true);
      const captured = captureSemanticRender(() => createMarkdown("```txt\na\nb\n```").render(24));
      const blocks = locateSemanticCodeBlocks(captured.value, captured.blocks);
      const first = blocks[0]!.segments[0]!;
      const last = blocks[0]!.segments.at(-1)!;

      assert.equal(
        getSemanticSelectedText(blocks, { line: first.line, col: first.endCol }, { line: last.line, col: last.endCol }),
        "\nb",
        `boxStyle=${boxStyle}`,
      );
    } finally {
      runtime.dispose();
    }
  }
});