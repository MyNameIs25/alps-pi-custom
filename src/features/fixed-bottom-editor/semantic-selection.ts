/** 功能：在 fixed viewport render pass 中保存代码块语义文本映射 实现者：alps 实现日期：2026-07-23 */

import { visibleWidth } from "@earendil-works/pi-tui";

const CAPTURE_STATE_KEY = Symbol.for("alps-pi.semantic-selection.capture-state.v1");

export type SemanticBreak = "soft" | "hard" | "none";

export type SemanticCodeSegmentInput = {
  /** 包含背景、padding 与 ANSI 的 Pretty Codeblocks 完整视觉行。 */
  renderedLine: string;
  /** 当前视觉片段对应的原始代码文本，不含 ANSI 与布局 padding。 */
  text: string;
  /** 代码正文在 renderedLine 中的 cell 起点。 */
  contentStart: number;
  /** 代码正文占用的 cell 数。 */
  contentWidth: number;
  /** 当前片段之后是视觉软换行、源码换行或代码块结束。 */
  breakAfter: SemanticBreak;
};

export type SemanticCodeBlockInput = {
  source: string;
  language?: string;
  segments: readonly SemanticCodeSegmentInput[];
};

export type CapturedSemanticCodeBlock = SemanticCodeBlockInput & {
  id: string;
};

export type LocatedSemanticCodeSegment = {
  line: number;
  startCol: number;
  endCol: number;
  text: string;
  breakAfter: SemanticBreak;
};

export type LocatedSemanticCodeBlock = {
  id: string;
  source: string;
  language?: string;
  segments: LocatedSemanticCodeSegment[];
};

export type SemanticSelectionPoint = {
  line: number;
  col: number;
};

type CaptureFrame = {
  nextBlockId: number;
  blocks: CapturedSemanticCodeBlock[];
};

type CaptureState = {
  stack: CaptureFrame[];
};

function getCaptureState(): CaptureState {
  const root = globalThis as typeof globalThis & { [CAPTURE_STATE_KEY]?: CaptureState };
  return (root[CAPTURE_STATE_KEY] ??= { stack: [] });
}

/** 在一次同步 TUI render 中收集 Pretty Codeblocks 产生的语义代码行。 */
export function captureSemanticRender<T>(render: () => T): { value: T; blocks: CapturedSemanticCodeBlock[] } {
  const state = getCaptureState();
  const frame: CaptureFrame = { nextBlockId: 1, blocks: [] };
  state.stack.push(frame);
  try {
    return { value: render(), blocks: frame.blocks };
  } finally {
    const removed = state.stack.pop();
    if (removed !== frame) {
      state.stack.length = 0;
    }
  }
}

/** Pretty Codeblocks producer seam；没有 active viewport render 时为 no-op。 */
export function recordSemanticCodeBlock(block: SemanticCodeBlockInput): void {
  const frame = getCaptureState().stack.at(-1);
  if (!frame) return;
  frame.blocks.push({
    ...block,
    id: `code-${frame.nextBlockId++}`,
    segments: block.segments.map((segment) => ({ ...segment })),
  });
}

/**
 * 在最终 rootLines 中定位 producer 的完整视觉行。
 * 顺序匹配避免内容相同的多个代码片段互相抢占位置；匹配失败时仅忽略该 block。
 */
export function locateSemanticCodeBlocks(
  lines: readonly string[],
  blocks: readonly CapturedSemanticCodeBlock[],
): LocatedSemanticCodeBlock[] {
  const located: LocatedSemanticCodeBlock[] = [];
  let searchLine = 0;

  for (const block of blocks) {
    const segments: LocatedSemanticCodeSegment[] = [];
    let nextLine = searchLine;
    let matched = true;

    for (let segmentIndex = 0; segmentIndex < block.segments.length; segmentIndex += 1) {
      const segment = block.segments[segmentIndex]!;
      let matchLine = -1;
      let matchIndex = -1;
      const searchEnd = segmentIndex === 0 ? lines.length : Math.min(lines.length, nextLine + 1);
      for (let lineIndex = nextLine; lineIndex < searchEnd; lineIndex += 1) {
        const index = String(lines[lineIndex] ?? "").indexOf(segment.renderedLine);
        if (index < 0) continue;
        matchLine = lineIndex;
        matchIndex = index;
        break;
      }
      if (matchLine < 0) {
        matched = false;
        break;
      }

      const prefix = String(lines[matchLine] ?? "").slice(0, matchIndex);
      const startCol = visibleWidth(prefix) + Math.max(0, segment.contentStart);
      segments.push({
        line: matchLine,
        startCol,
        endCol: startCol + Math.max(0, segment.contentWidth),
        text: segment.text,
        breakAfter: segment.breakAfter,
      });
      nextLine = matchLine + 1;
    }

    if (!matched || segments.length !== block.segments.length) continue;
    located.push({ id: block.id, source: block.source, language: block.language, segments });
    searchLine = nextLine;
  }

  return located;
}

/**
 * 选区只命中一个语义代码块时返回源码文本；否则让 compositor 使用原屏幕复制逻辑。
 */
export function getSemanticSelectedText(
  blocks: readonly LocatedSemanticCodeBlock[],
  anchor: SemanticSelectionPoint,
  focus: SemanticSelectionPoint,
): string | undefined {
  const [start, end] = comparePoints(anchor, focus) <= 0 ? [anchor, focus] : [focus, anchor];
  const candidates = blocks
    .filter((block) => selectionIsContainedByBlock(block, start, end))
    .map((block) => ({ block, parts: selectedParts(block, start, end) }))
    .filter((candidate) => candidate.parts.length > 0);
  if (candidates.length !== 1) return undefined;

  const { block, parts } = candidates[0]!;
  if (parts.length === block.segments.length && parts.every((part) => part.full)) {
    return block.source;
  }
  // Tab 的 cell 宽度依赖当前列；完整 block 可直接返回源码，部分选区则 fail closed。
  if (block.source.includes("\t")) return undefined;

  let text = "";
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index]!;
    text += part.text;
    if (index < parts.length - 1 && part.breakAfter === "hard") text += "\n";
  }
  return text;
}

type SelectedPart = {
  text: string;
  breakAfter: SemanticBreak;
  full: boolean;
};

function selectionIsContainedByBlock(
  block: LocatedSemanticCodeBlock,
  start: SemanticSelectionPoint,
  end: SemanticSelectionPoint,
): boolean {
  const first = block.segments[0];
  const last = block.segments.at(-1);
  if (!first || !last) return false;
  return start.line >= first.line && end.line <= last.line;
}

function selectedParts(
  block: LocatedSemanticCodeBlock,
  start: SemanticSelectionPoint,
  end: SemanticSelectionPoint,
): SelectedPart[] {
  const parts: SelectedPart[] = [];
  for (const segment of block.segments) {
    if (segment.line < start.line || segment.line > end.line) continue;
    const selectedStart = segment.line === start.line ? start.col : 0;
    const selectedEnd = segment.line === end.line ? end.col : Number.POSITIVE_INFINITY;
    const relativeStart = Math.max(0, selectedStart - segment.startCol);
    const relativeEnd = Math.min(segment.endCol - segment.startCol, selectedEnd - segment.startCol);
    const emptySelected = segment.startCol === segment.endCol
      && selectedStart <= segment.startCol
      && selectedEnd >= segment.endCol;
    const crossesHardBreak = segment.breakAfter === "hard" && segment.line < end.line;
    if (relativeEnd <= relativeStart && !emptySelected && !crossesHardBreak) continue;

    const width = Math.max(0, segment.endCol - segment.startCol);
    parts.push({
      text: sliceColumns(segment.text, relativeStart, relativeEnd),
      breakAfter: segment.breakAfter,
      full: relativeStart === 0 && relativeEnd >= width,
    });
  }
  return parts;
}

function comparePoints(a: SemanticSelectionPoint, b: SemanticSelectionPoint): number {
  return a.line === b.line ? a.col - b.col : a.line - b.line;
}

function sliceColumns(text: string, startCol: number, endCol: number): string {
  let result = "";
  let column = 0;
  const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  for (const { segment } of segmenter.segment(text)) {
    const width = visibleWidth(segment);
    const next = column + width;
    if (next > startCol && column < endCol) result += segment;
    column = next;
    if (column >= endCol) break;
  }
  return result;
}