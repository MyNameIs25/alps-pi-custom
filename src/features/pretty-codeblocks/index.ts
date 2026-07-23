/**
 * Pretty Codeblocks rendering derived from vvv850/pi-pretty-codeblocks (MIT).
 * See THIRD_PARTY_NOTICES.md for the original copyright and license.
 */

import { Markdown, truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { recordSemanticCodeBlock, type SemanticCodeSegmentInput } from "../fixed-bottom-editor/semantic-selection.ts";

const PATCH_STATE_KEY = Symbol.for("alps-pi.pretty-codeblocks.state");
const BG = "\x1b[48;2;34;36;58m";
const RESET = "\x1b[0m";

export type PrettyCodeblocksOptions = {
	fullWidth?: boolean;
	boxStyle?: boolean;
	showLangLabel?: boolean;
};

export type PrettyCodeblocksRuntime = {
	setEnabled(enabled: boolean): boolean;
	isEnabled(): boolean;
	dispose(): void;
};

type PatchState = {
	enabled?: boolean;
	owner?: symbol;
	options?: Required<PrettyCodeblocksOptions>;
	originalRenderToken?: Function;
	installedRenderToken?: Function;
};

function getPatchState(): PatchState {
	const root = globalThis as typeof globalThis & { [PATCH_STATE_KEY]?: PatchState };
	return (root[PATCH_STATE_KEY] ??= {});
}

function repeat(char: string, count: number): string {
	return char.repeat(Math.max(0, count));
}

function applyBackground(line: string, width: number): string {
	const pad = repeat(" ", width - visibleWidth(line));
	return BG + line.replace(/\x1b\[0m/g, RESET + BG) + pad + RESET;
}

function applyInlineBackground(
	line: string,
	width: number,
	fullWidth: boolean,
	paddingX: number,
): string {
	const padding = repeat(" ", paddingX);
	const padded = padding + line + padding;
	if (fullWidth) return applyBackground(padded, width);
	return BG + padded.replace(/\x1b\[0m/g, RESET + BG) + RESET;
}

function styledBorder(theme: any, text: string): string {
	return theme?.codeBlockBorder ? theme.codeBlockBorder(text) : text;
}

function styledSeparator(theme: any, text: string): string {
	return theme?.quoteBorder ? theme.quoteBorder(text) : styledBorder(theme, text);
}

function styledLanguage(theme: any, text: string): string {
	return theme?.code ? theme.code(text) : styledBorder(theme, text);
}

function renderSeparator(theme: any, width: number, lang?: string): string {
	const lineWidth = Math.max(1, Math.floor(width));
	if (!lang || lineWidth < 4) return styledSeparator(theme, repeat("─", lineWidth));
	const label = truncateToWidth(` ${lang} `, Math.max(1, lineWidth - 2), "");
	const remainder = Math.max(0, lineWidth - 2 - visibleWidth(label));
	return styledSeparator(theme, "──") + styledLanguage(theme, label) + styledSeparator(theme, repeat("─", remainder));
}

function isShellLang(lang?: string): boolean {
	return /^(?:(?:ba)?sh|shell|zsh|fish|powershell|ps1)$/i.test(String(lang || ""));
}

function highlightShellLine(line: string): string {
	if (!line) return line;
	if (/^\s*#/.test(line)) return `\x1b[90m${line}\x1b[0m`;
	return line
		.replace(/(^|[|&;]\s*)([A-Za-z0-9_./-]+)/g, (_match, prefix, command) => `${prefix}\x1b[36m${command}\x1b[0m`)
		.replace(/(\s)(--?[A-Za-z0-9][A-Za-z0-9-_]*)/g, (_match, prefix, flag) => `${prefix}\x1b[33m${flag}\x1b[0m`);
}

function codeLines(theme: any, code: string, lang?: string): string[] {
	if (isShellLang(lang)) return code.split("\n").map(highlightShellLine);
	if (theme?.highlightCode) return theme.highlightCode(code, lang);
	const style = theme?.codeBlock ? theme.codeBlock.bind(theme) : (value: string) => value;
	return code.split("\n").map(style);
}

function stripSgr(line: string): string {
	return line.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "");
}

function semanticBreak(
	lineIndex: number,
	lineCount: number,
	partIndex: number,
	partCount: number,
): "soft" | "hard" | "none" {
	if (partIndex < partCount - 1) return "soft";
	return lineIndex < lineCount - 1 ? "hard" : "none";
}

function renderPrettyCodeBlock(
	markdown: any,
	token: any,
	width: number,
	nextTokenType: string | undefined,
	options: Required<PrettyCodeblocksOptions>,
): string[] {
	const theme = markdown.theme;
	const lang = String(token.lang || "").trim();
	const source = String(token.text || "");

	if (!options.boxStyle && !options.fullWidth) {
		const lineWidth = Math.max(1, Math.floor(width));
		const output: string[] = [renderSeparator(theme, lineWidth, options.showLangLabel ? lang : undefined)];
		const semanticSegments: SemanticCodeSegmentInput[] = [];
		const highlightedLines = codeLines(theme, source, lang || undefined);
		for (let lineIndex = 0; lineIndex < highlightedLines.length; lineIndex += 1) {
			const rawLine = highlightedLines[lineIndex] ?? "";
			const wrapped = wrapTextWithAnsi(rawLine, lineWidth);
			const parts = wrapped.length ? wrapped : [""];
			for (let partIndex = 0; partIndex < parts.length; partIndex += 1) {
				const part = parts[partIndex] ?? "";
				const renderedLine = `${RESET}${part}${RESET}`;
				output.push(renderedLine);
				semanticSegments.push({
					renderedLine,
					text: stripSgr(part),
					contentStart: 0,
					contentWidth: visibleWidth(part),
					breakAfter: semanticBreak(lineIndex, highlightedLines.length, partIndex, parts.length),
				});
			}
		}
		recordSemanticCodeBlock({ source, language: lang || undefined, segments: semanticSegments });
		output.push(renderSeparator(theme, lineWidth));
		if (nextTokenType && nextTokenType !== "space") output.push("");
		return output;
	}

	if (!options.boxStyle) {
		const output: string[] = [];
		const semanticSegments: SemanticCodeSegmentInput[] = [];
		const paddingX = width >= 3 ? 1 : 0;
		const contentWidth = Math.max(1, width - paddingX * 2);
		const highlightedLines = codeLines(theme, source, lang || undefined);
		if (options.showLangLabel && lang) output.push(styledBorder(theme, ` ${lang} `));
		for (let lineIndex = 0; lineIndex < highlightedLines.length; lineIndex += 1) {
			const rawLine = highlightedLines[lineIndex] ?? "";
			const wrapped = wrapTextWithAnsi(rawLine, contentWidth);
			const parts = wrapped.length ? wrapped : [""];
			for (let partIndex = 0; partIndex < parts.length; partIndex += 1) {
				const part = parts[partIndex] ?? "";
				const renderedLine = applyInlineBackground(part, width, options.fullWidth, paddingX);
				output.push(renderedLine);
				semanticSegments.push({
					renderedLine,
					text: stripSgr(part),
					contentStart: paddingX,
					contentWidth: visibleWidth(part),
					breakAfter: semanticBreak(lineIndex, highlightedLines.length, partIndex, parts.length),
				});
			}
		}
		recordSemanticCodeBlock({ source, language: lang || undefined, segments: semanticSegments });
		if (nextTokenType && nextTokenType !== "space") output.push("");
		return output;
	}

	if (width < 5) {
		return renderPrettyCodeBlock(markdown, token, width, nextTokenType, { ...options, boxStyle: false });
	}
	const blockWidth = Math.max(5, Math.floor(width));
	const innerWidth = Math.max(1, blockWidth - 4);
	const title = lang ? truncateToWidth(` ${lang} `, Math.max(0, blockWidth - 3), "") : "";
	const topVisible = "╭" + "─" + title;
	const top = styledBorder(theme, topVisible + repeat("─", blockWidth - visibleWidth(topVisible) - 1) + "╮");
	const bottom = styledBorder(theme, "╰" + repeat("─", blockWidth - 2) + "╯");
	const left = styledBorder(theme, "│ ");
	const right = styledBorder(theme, " │");
	const output: string[] = [applyBackground(top, blockWidth)];
	const semanticSegments: SemanticCodeSegmentInput[] = [];
	const highlightedLines = codeLines(theme, source, lang || undefined);

	for (let lineIndex = 0; lineIndex < highlightedLines.length; lineIndex += 1) {
		const rawLine = highlightedLines[lineIndex] ?? "";
		const wrapped = wrapTextWithAnsi(rawLine || " ", innerWidth);
		const parts = wrapped.length ? wrapped : [""];
		for (let partIndex = 0; partIndex < parts.length; partIndex += 1) {
			const part = parts[partIndex] ?? "";
			const padded = part + repeat(" ", innerWidth - visibleWidth(part));
			const renderedLine = applyBackground(left + padded + right, blockWidth);
			output.push(renderedLine);
			semanticSegments.push({
				renderedLine,
				text: rawLine ? stripSgr(part) : "",
				contentStart: visibleWidth(left),
				contentWidth: rawLine ? visibleWidth(part) : 0,
				breakAfter: semanticBreak(lineIndex, highlightedLines.length, partIndex, parts.length),
			});
		}
	}
	recordSemanticCodeBlock({ source, language: lang || undefined, segments: semanticSegments });
	output.push(applyBackground(bottom, blockWidth));
	if (nextTokenType && nextTokenType !== "space") output.push("");
	return output;
}

function resolveOptions(options: PrettyCodeblocksOptions): Required<PrettyCodeblocksOptions> {
	const fullWidthEnv = process.env.PI_PRETTY_CODEBLOCKS_FULL_WIDTH;
	const defaultFullWidth = fullWidthEnv === undefined
		? process.env.PI_PRETTY_CODEBLOCKS_COMPACT === "0"
		: fullWidthEnv === "1";
	return {
		fullWidth: options.fullWidth ?? defaultFullWidth,
		boxStyle: options.boxStyle ?? process.env.PI_PRETTY_CODEBLOCKS_BOX === "1",
		showLangLabel: options.showLangLabel ?? process.env.PI_PRETTY_CODEBLOCKS_LANG !== "0",
	};
}

export function createPrettyCodeblocksRuntime(options: PrettyCodeblocksOptions = {}): PrettyCodeblocksRuntime {
	const owner = Symbol("alps-pi.pretty-codeblocks.runtime");
	const resolvedOptions = resolveOptions(options);
	const proto = Markdown.prototype as any;

	const isEnabled = (): boolean => {
		const state = getPatchState();
		return state.enabled === true && state.owner === owner;
	};

	const setEnabled = (enabled: boolean): boolean => {
		const state = getPatchState();
		if (!enabled) {
			if (state.owner !== owner) return false;
			state.enabled = false;
			if (state.installedRenderToken && proto.renderToken === state.installedRenderToken) {
				proto.renderToken = state.originalRenderToken;
				state.owner = undefined;
				state.options = undefined;
				state.originalRenderToken = undefined;
				state.installedRenderToken = undefined;
			}
			return false;
		}

		if (state.installedRenderToken) {
			if (proto.renderToken === state.originalRenderToken) proto.renderToken = state.installedRenderToken;
			state.owner = owner;
			state.options = resolvedOptions;
			state.enabled = true;
			return true;
		}
		if (typeof proto.renderToken !== "function") return false;

		const originalRenderToken = proto.renderToken;
		const installedRenderToken = function (this: any, token: any, width: number, nextTokenType?: string, styleContext?: any) {
			const currentState = getPatchState();
			if (
				token?.type === "code"
				&& currentState.enabled
				&& currentState.installedRenderToken === installedRenderToken
				&& currentState.options
			) {
				return renderPrettyCodeBlock(this, token, width, nextTokenType, currentState.options);
			}
			return originalRenderToken.call(this, token, width, nextTokenType, styleContext);
		};
		state.enabled = true;
		state.owner = owner;
		state.options = resolvedOptions;
		state.originalRenderToken = originalRenderToken;
		state.installedRenderToken = installedRenderToken;
		proto.renderToken = installedRenderToken;
		return true;
	};

	return {
		setEnabled,
		isEnabled,
		dispose: () => {
			setEnabled(false);
		},
	};
}