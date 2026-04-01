import { complete } from "@mariozechner/pi-ai";
import type { ExtensionAPI, ExtensionContext } from "@mariozechner/pi-coding-agent";

type ToneMode = "professional" | "casual" | "both";
type SkipReason = "too_short" | "no_letters" | "command" | "code" | "too_few_words" | "not_enough_english";

type State = {
	enabled: boolean;
	tone: ToneMode;
	lastSuggestion: string[];
	requestId: number;
	pendingTimer?: ReturnType<typeof setTimeout>;
};

const state: State = {
	enabled: true,
	tone: "both",
	lastSuggestion: ["English Fluency is on. Type English text to see suggestions here."],
	requestId: 0,
};

function updateStatus(ctx: ExtensionContext) {
	if (!ctx.hasUI) return;
	const theme = ctx.ui.theme;
	const indicator = state.enabled ? theme.fg("success", "●") : theme.fg("warning", "●");
	const label = theme.fg("dim", ` English Fluency: ${state.enabled ? "ON" : "OFF"} · ${state.tone}`);
	ctx.ui.setStatus("english-fluency", `${indicator}${label}`);
}

function updateWidget(ctx: ExtensionContext, lines = state.lastSuggestion) {
	if (!ctx.hasUI) return;
	const theme = ctx.ui.theme;

	const styledLines = lines.map((line, index) => {
		if (line.startsWith("Professional:")) return theme.fg("accent", line);
		if (line.startsWith("Casual:")) return theme.fg("success", line);
		if (line.startsWith("English Fluency error:")) return theme.fg("error", line);
		if (line.startsWith("English Fluency skipped:")) return theme.fg("warning", line);
		if (line.startsWith("English Fluency superseded:")) return theme.fg("warning", line);
		if (line.includes("generating suggestion")) return theme.fg("dim", line);
		return index === 0 ? theme.fg("warning", line) : theme.fg("dim", line);
	});

	ctx.ui.setWidget("english-fluency-widget", styledLines, { placement: "belowEditor" });
}

function looksLikeCommand(text: string): boolean {
	return text.startsWith("/") || text.startsWith("!") || text.startsWith("?");
}

function looksLikeCode(text: string): boolean {
	const codeSignals = [
		"```",
		"{",
		"}",
		"=>",
		";",
		"const ",
		"let ",
		"function ",
		"class ",
		"import ",
		"export ",
		"<div",
		"</",
		"SELECT ",
		"INSERT ",
		"curl ",
		"npm ",
		"pnpm ",
		"yarn ",
		"git ",
	];

	return codeSignals.some((signal) => text.includes(signal));
}

function getEnglishEligibility(text: string): { ok: true } | { ok: false; reason: SkipReason } {
	const trimmed = text.trim();
	if (trimmed.length < 8) return { ok: false, reason: "too_short" };
	if (!/[A-Za-z]/.test(trimmed)) return { ok: false, reason: "no_letters" };
	if (looksLikeCommand(trimmed)) return { ok: false, reason: "command" };
	if (looksLikeCode(trimmed)) return { ok: false, reason: "code" };

	const words = trimmed.split(/\s+/).filter(Boolean);
	if (words.length < 3) return { ok: false, reason: "too_few_words" };

	const alphaWords = words.filter((word) => /[A-Za-z]{2,}/.test(word));
	if (alphaWords.length < Math.max(3, Math.floor(words.length * 0.6))) {
		return { ok: false, reason: "not_enough_english" };
	}

	return { ok: true };
}

function skipReasonMessage(reason: SkipReason): string {
	switch (reason) {
		case "too_short":
			return "English Fluency skipped: text is too short.";
		case "no_letters":
			return "English Fluency skipped: no English letters detected.";
		case "command":
			return "English Fluency skipped: input looks like a command.";
		case "code":
			return "English Fluency skipped: input looks like code or shell syntax.";
		case "too_few_words":
			return "English Fluency skipped: not enough words.";
		case "not_enough_english":
			return "English Fluency skipped: input does not look enough like normal English text.";
	}
}

function buildInstructions(tone: ToneMode): string {
	const base = [
		"You are an English writing assistant.",
		"Rewrite the user's full input in fluent, natural English while preserving the original meaning and intent.",
		"You should rewrite the entire input, not just fix isolated phrases.",
		"You may freely improve structure, sentence order, transitions, rhythm, and flow to make the writing sound natural and native.",
		"Even if the input is fragmented, awkward, repetitive, or out of sequence, produce a clean full rewrite that reads smoothly.",
		"Preserve the substance, nuance, and overall message, but make the wording more dynamic, polished, and human.",
		"Prefer idiomatic phrasing, familiar sentence patterns, and everyday expressions that native speakers commonly use.",
		"Avoid stiff, overly literal, textbook-like wording when a more natural native expression would work better.",
		"Make the writing sound like something an articulate native speaker would actually say or write regularly.",
		"Do not explain your edits. Do not add extra meaning that was not implied by the original.",
		"Keep the output concise, but prioritize a strong full rewrite over literal sentence-by-sentence correction.",
		"Aim for the voice of a smart, polished native English speaker living in San Francisco.",
	];

	const styleInstruction =
		tone === "professional"
			? "Return only one rewritten version in a professional but natural tone. Prefix it with 'Professional: '."
			: tone === "casual"
				? "Return only one rewritten version in a casual, friendly, natural tone. Prefix it with 'Casual: '."
				: "Return exactly two lines in this format: Professional: <full rewrite>\nCasual: <full rewrite>";

	return `${base.join(" ")} ${styleInstruction}`;
}

function normalizeSuggestion(raw: string, tone: ToneMode): string[] {
	const cleaned = raw.trim();
	if (!cleaned) return ["English Fluency error: no suggestion generated."];

	if (tone === "professional") return [`Professional: ${cleaned.replace(/^Professional:\s*/i, "")}`];
	if (tone === "casual") return [`Casual: ${cleaned.replace(/^Casual:\s*/i, "")}`];

	const lines = cleaned
		.split(/\n+/)
		.map((line) => line.trim())
		.filter(Boolean)
		.slice(0, 2);

	if (lines.length >= 2) return lines;
	return [cleaned];
}

function extractResponseText(response: unknown): string {
	if (!response || typeof response !== "object") return "";

	const candidate = response as {
		text?: string;
		errorMessage?: string;
		content?: Array<{ type?: string; text?: string; thinking?: string }>;
	};

	if (typeof candidate.text === "string" && candidate.text.trim()) {
		return candidate.text.trim();
	}

	if (Array.isArray(candidate.content)) {
		const textParts = candidate.content
			.map((part) => {
				if (!part || typeof part !== "object") return "";
				if (typeof part.text === "string" && part.text.trim()) return part.text.trim();
				return "";
			})
			.filter(Boolean)
			.join("\n")
			.trim();
		if (textParts) return textParts;

		const thinkingParts = candidate.content
			.map((part) => {
				if (!part || typeof part !== "object") return "";
				if (typeof part.thinking === "string" && part.thinking.trim()) return part.thinking.trim();
				return "";
			})
			.filter(Boolean)
			.join("\n")
			.trim();
		if (thinkingParts) return thinkingParts;
	}

	if (typeof candidate.errorMessage === "string" && candidate.errorMessage.trim()) {
		return candidate.errorMessage.trim();
	}

	return "";
}

function describeResponseIssue(response: unknown): string {
	if (!response || typeof response !== "object") {
		return "model returned an invalid response object.";
	}

	const candidate = response as {
		stopReason?: string;
		errorMessage?: string;
		content?: Array<{ type?: string }>;
	};

	if (candidate.stopReason === "error" && candidate.errorMessage) {
		return candidate.errorMessage;
	}
	if (candidate.stopReason === "aborted") {
		return "suggestion request was aborted before text was returned.";
	}
	if (Array.isArray(candidate.content) && candidate.content.length > 0) {
		const types = candidate.content.map((part) => part?.type ?? "unknown").join(", ");
		return `model returned content without text blocks (types: ${types}).`;
	}

	return "model returned no text content.";
}

async function generateSuggestion(text: string, ctx: ExtensionContext) {
	const requestId = ++state.requestId;
	state.lastSuggestion = ["English Fluency: generating suggestion..."];
	updateWidget(ctx);

	const model = ctx.model;
	if (!model) {
		state.lastSuggestion = ["English Fluency error: no active model selected."];
		updateWidget(ctx);
		return;
	}

	const auth = await ctx.modelRegistry.getApiKeyAndHeaders(model);
	if (!auth.ok || !auth.apiKey) {
		state.lastSuggestion = ["English Fluency error: no API key available for the current model."];
		updateWidget(ctx);
		return;
	}

	try {
		const response = await complete(
			model,
			{
				systemPrompt: buildInstructions(state.tone),
				messages: [
					{
						role: "user",
						content: [{ type: "text", text: `Original text:\n${text}` }],
						timestamp: Date.now(),
					},
				],
			},
			{
				apiKey: auth.apiKey,
				headers: auth.headers,
				reasoningEffort: "minimal",
			},
		);

		if (requestId !== state.requestId) {
			state.lastSuggestion = ["English Fluency superseded: a newer input replaced this suggestion request."];
			updateWidget(ctx);
			return;
		}

		const output = extractResponseText(response);
		if (!output) {
			state.lastSuggestion = [`English Fluency error: ${describeResponseIssue(response)}`];
			updateWidget(ctx);
			return;
		}

		state.lastSuggestion = normalizeSuggestion(output, state.tone);
		updateWidget(ctx);
	} catch (error) {
		if (requestId !== state.requestId) {
			state.lastSuggestion = ["English Fluency superseded: a newer input replaced this suggestion request."];
			updateWidget(ctx);
			return;
		}
		const message = error instanceof Error ? error.message : String(error);
		state.lastSuggestion = [`English Fluency error: ${message}`];
		updateWidget(ctx);
	}
}

export default function englishFluencyExtension(pi: ExtensionAPI) {
	pi.on("session_start", async (_event, ctx) => {
		updateStatus(ctx);
		updateWidget(ctx);
	});

	pi.on("session_switch", async (_event, ctx) => {
		updateStatus(ctx);
		updateWidget(ctx);
	});

	pi.registerCommand("english-fluency", {
		description:
			"Control English fluency mode: /english-fluency on|off|professional|casual|both|status|clear",
		handler: async (args, ctx) => {
			const value = args.trim().toLowerCase();

			if (!value || value === "status") {
				updateStatus(ctx);
				updateWidget(ctx);
				ctx.ui.notify(`English fluency: ${state.enabled ? "on" : "off"}, tone: ${state.tone}`, "info");
				return;
			}

			if (value === "on") {
				state.enabled = true;
				updateStatus(ctx);
				ctx.ui.notify("English fluency suggestions enabled", "success");
				return;
			}

			if (value === "off") {
				state.enabled = false;
				updateStatus(ctx);
				ctx.ui.notify("English fluency suggestions disabled", "warning");
				return;
			}

			if (value === "clear") {
				state.lastSuggestion = ["English Fluency cleared."];
				updateWidget(ctx);
				ctx.ui.notify("English fluency widget cleared", "info");
				return;
			}

			if (value === "professional" || value === "casual" || value === "both") {
				state.tone = value;
				state.enabled = true;
				updateStatus(ctx);
				ctx.ui.notify(`English fluency tone set to ${value}`, "success");
				return;
			}

			ctx.ui.notify("Usage: /english-fluency on|off|professional|casual|both|status|clear", "warning");
		},
	});

	pi.on("input", async (event, ctx) => {
		if (event.source === "extension") return { action: "continue" };
		if (!ctx.hasUI) return { action: "continue" };
		if (!state.enabled) {
			state.lastSuggestion = ["English Fluency skipped: extension is turned off."];
			updateWidget(ctx);
			return { action: "continue" };
		}

		const eligibility = getEnglishEligibility(event.text);
		if (!eligibility.ok) {
			state.lastSuggestion = [skipReasonMessage(eligibility.reason)];
			updateWidget(ctx);
			return { action: "continue" };
		}

		if (state.pendingTimer) clearTimeout(state.pendingTimer);
		state.pendingTimer = setTimeout(() => {
			void generateSuggestion(event.text.trim(), ctx);
		}, 250);

		return { action: "continue" };
	});
}
