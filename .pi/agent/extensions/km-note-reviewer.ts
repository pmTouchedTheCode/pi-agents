/**
 * KM Note Reviewer Extension
 *
 * Reviews Obsidian notes against the Knowledge Management Practical Principles
 * for AI-native workflows.
 *
 * Usage:
 *   /review-note <path-to-note>   — Review a specific note
 *   /review-note                  — Review the last written/edited file in this session
 *
 * Principles evaluated:
 *   1. Write decisions, not just facts
 *   2. Use consistent structure & tags
 *   3. Keep notes atomic and linkable
 *   4. Separate evergreen from ephemeral
 *   5. Review and prune regularly
 */

import type { ExtensionAPI } from "@mariozechner/pi-coding-agent";
import * as fs from "node:fs";
import * as path from "node:path";

const PRINCIPLES = `
| Principle | Why It Matters for AI |
|---|---|
| Write decisions, not just facts | AI needs rationale to make consistent future decisions |
| Use consistent structure & tags | Enables reliable retrieval and context injection |
| Keep notes atomic and linkable | Smaller, focused notes are easier to include in prompts |
| Separate evergreen from ephemeral | Stable knowledge can be trusted by agents; dated context needs timestamps |
| Review and prune regularly | Stale knowledge misleads AI as much as it misleads humans |
`.trim();

const REVIEW_PROMPT = (fileName: string, content: string) => `
Please review the following note against the **Knowledge Management Practical Principles for AI-native workflows**.

For each of the 5 principles below, assess:
- ✅ How well the note follows it (with a specific quote or observation)
- 🔧 A concrete suggestion to improve it (if applicable)

Finish with a short **Overall Score** (1–5) and a **Priority Fix** — the single most impactful change the author should make.

## Practical Principles

${PRINCIPLES}

---

## Note to Review: \`${fileName}\`

${content}
`.trim();

export default function (pi: ExtensionAPI) {
	// Track the last file written or edited in this session
	let lastTouchedFile: string | undefined;

	pi.on("tool_result", async (event, _ctx) => {
		if ((event.toolName === "write" || event.toolName === "edit") && !event.isError) {
			const input = event.input as { path?: string };
			if (input?.path) {
				lastTouchedFile = input.path;
			}
		}
	});

	pi.registerCommand("review-note", {
		description: "Review a note against KM Practical Principles for AI-native workflows",
		handler: async (args, ctx) => {
			// Resolve target file
			let filePath = args?.trim();

			if (!filePath) {
				if (lastTouchedFile) {
					filePath = lastTouchedFile;
					ctx.ui.notify(`No path given — reviewing last touched file: ${path.basename(filePath)}`, "info");
				} else {
					ctx.ui.notify(
						"Usage: /review-note <path-to-note>  (or run after writing/editing a note)",
						"error"
					);
					return;
				}
			}

			const resolvedPath = path.isAbsolute(filePath) ? filePath : path.join(ctx.cwd, filePath);

			let content: string;
			try {
				content = fs.readFileSync(resolvedPath, "utf-8");
			} catch {
				ctx.ui.notify(`Could not read file: ${resolvedPath}`, "error");
				return;
			}

			const fileName = path.basename(resolvedPath);

			if (!ctx.isIdle()) {
				ctx.ui.notify("Agent is busy — review queued as follow-up", "info");
				pi.sendUserMessage(REVIEW_PROMPT(fileName, content), { deliverAs: "followUp" });
			} else {
				pi.sendUserMessage(REVIEW_PROMPT(fileName, content));
			}

			ctx.ui.notify(`📋 Reviewing "${fileName}" against KM Practical Principles…`, "info");
		},
	});
}
