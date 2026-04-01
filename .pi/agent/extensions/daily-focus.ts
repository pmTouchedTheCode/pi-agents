/**
 * Daily Focus Extension
 *
 * On session start, asks the user for the single most important topic of the day.
 * Displays it in the footer with a highlight. Mark it done with /done or /focus-done.
 *
 * Commands:
 *   /done     - Mark the current focus as done (shows ✓ in footer)
 *   /focus    - Set a new focus topic (or reset)
 */

import type { ExtensionAPI, ExtensionContext } from "@mariozechner/pi-coding-agent";

interface FocusState {
	topic: string;
	done: boolean;
}

function updateFooterStatus(ctx: ExtensionContext, state: FocusState | null) {
	if (!ctx.hasUI) return;
	const theme = ctx.ui.theme;

	if (!state) {
		ctx.ui.setStatus("daily-focus", undefined);
		return;
	}

	if (state.done) {
		// Dimmed with strikethrough-style done indicator
		const check = theme.fg("success", "✓");
		const label = theme.fg("dim", ` ${state.topic}`);
		ctx.ui.setStatus("daily-focus", `${check}${label}`);
	} else {
		// Highlighted, accent color, star to draw attention
		const star = theme.fg("accent", "★");
		const label = theme.bold(theme.fg("accent", ` ${state.topic}`));
		ctx.ui.setStatus("daily-focus", `${star}${label}`);
	}
}

export default function (pi: ExtensionAPI) {
	let focusState: FocusState | null = null;

	// Reconstruct state from session entries
	function reconstructState(ctx: ExtensionContext) {
		focusState = null;
		for (const entry of ctx.sessionManager.getBranch()) {
			if (entry.type === "custom" && entry.customType === "daily-focus") {
				focusState = entry.data as FocusState;
			}
		}
	}

	async function askForFocus(ctx: ExtensionContext): Promise<void> {
		if (!ctx.hasUI) return;

		const topic = await ctx.ui.input(
			"🎯 What's your most important focus for today?",
			"e.g. Finish the Q3 roadmap review"
		);

		if (topic && topic.trim()) {
			focusState = { topic: topic.trim(), done: false };
			pi.appendEntry("daily-focus", focusState);
			updateFooterStatus(ctx, focusState);
			ctx.ui.notify(`Focus set: "${focusState.topic}"`, "info");
		} else {
			// User skipped — no focus set this session
			ctx.ui.notify("No focus set. Use /focus to set one anytime.", "info");
		}
	}

	// ── Session start ──────────────────────────────────────────────
	pi.on("session_start", async (_event, ctx) => {
		reconstructState(ctx);
		updateFooterStatus(ctx, focusState);
	});

	// Restore footer after session switch or fork
	pi.on("session_switch", async (_event, ctx) => {
		reconstructState(ctx);
		updateFooterStatus(ctx, focusState);
	});

	pi.on("session_fork", async (_event, ctx) => {
		reconstructState(ctx);
		updateFooterStatus(ctx, focusState);
	});

	pi.on("session_tree", async (_event, ctx) => {
		reconstructState(ctx);
		updateFooterStatus(ctx, focusState);
	});

	// ── /done command ──────────────────────────────────────────────
	pi.registerCommand("done", {
		description: "Mark today's focus topic as done ✓",
		handler: async (_args, ctx) => {
			if (!focusState) {
				ctx.ui.notify("No focus set. Use /focus to set one.", "warning");
				return;
			}
			if (focusState.done) {
				ctx.ui.notify(`"${focusState.topic}" is already marked done.`, "info");
				return;
			}

			focusState = { ...focusState, done: true };
			pi.appendEntry("daily-focus", focusState);
			updateFooterStatus(ctx, focusState);
			ctx.ui.notify(`✓ Done! Great work on: "${focusState.topic}"`, "info");
		},
	});

	// ── /focus command ─────────────────────────────────────────────
	pi.registerCommand("focus", {
		description: "Set or change today's focus topic",
		handler: async (_args, ctx) => {
			const topic = await ctx.ui.input(
				"🎯 What's your most important focus for today?",
				focusState?.topic ?? "e.g. Finish the Q3 roadmap review"
			);

			if (topic && topic.trim()) {
				focusState = { topic: topic.trim(), done: false };
				pi.appendEntry("daily-focus", focusState);
				updateFooterStatus(ctx, focusState);
				ctx.ui.notify(`Focus updated: "${focusState.topic}"`, "info");
			}
		},
	});
}
