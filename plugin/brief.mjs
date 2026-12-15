#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
// protocol/agent.ts
/**
* The tag that opens a comment's part of a turn's prompt (comments.ts, take) and names it in the mod's note when it is
* cancelled: the mod knows a turn is the comment's by finding it in the turn's text (register.ts, turn.start).
*/
const commentTag = (n) => `stift #${n}`;
/**
* The prompt the mod submits for a comment: its line (NextAnswer `line`) after the pencil that stands in for stift
* (docs/voice.md), since Claude Code shows a plugin's prompt after its own ❯ like the person's.
*/
const commentPrompt = (line) => `✏️ ${line}`;
/** Whether `prompt` is comment `n`'s, to which the brief hook (agent/claude/brief.ts) adds its brief. */
const isCommentLine = (prompt, n) => prompt.startsWith(commentPrompt(`${commentTag(n)}:`));
// agent/claude/brief.ts
const file = (sid) => /^[\w-]{1,100}$/.test(sid ?? "") ? path.join(os.homedir(), ".stift", `brief-${sid}`) : null;
const brief = (f) => {
	try {
		return f ? JSON.parse(fs.readFileSync(f, "utf8") || "null") : null;
	} catch {
		return null;
	}
};
const env = process.env.CLAUDE_CODE_SESSION_ID;
if (env && !brief(file(env))) process.exit(0);
let raw = "";
for await (const chunk of process.stdin) raw += chunk;
const input = JSON.parse(raw || "{}");
const f = file(input.session_id ?? env);
const b = brief(f);
if (!f || typeof b?.text !== "string" || typeof b.n !== "number" || !isCommentLine(String(input.prompt ?? ""), b.n)) process.exit(0);
fs.writeFileSync(f, "");
process.stdout.write(JSON.stringify({ hookSpecificOutput: {
	hookEventName: "UserPromptSubmit",
	additionalContext: b.text
} }));
export {};
