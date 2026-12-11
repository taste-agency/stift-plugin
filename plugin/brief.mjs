#!/usr/bin/env node
// The plugin's UserPromptSubmit command hook (hooks/hooks.json): hands Claude the brief of a comment from the page as
// context of its turn. The mod (hooks/register.js) submits only the comment's line, `stift #n: "…"`, which is all the
// conversation shows, and just before writes the whole brief (comments.mjs take) to ~/.stift/brief-<session> as
// { n, text }. For the prompt `stift #n: …` this hook answers with that text as additionalContext and empties the file,
// so the mod sees at the turn's start that it ran (register.js `turn.start`). A session without a brief waiting, which
// is every session in a project without stift, exits here before reading anything.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const file = (sid) => (/^[\w-]{1,100}$/.test(sid ?? '') ? path.join(os.homedir(), '.stift', `brief-${sid}`) : null)
const brief = (sid) => {
  try {
    return JSON.parse(fs.readFileSync(file(sid), 'utf8') || 'null')
  } catch {
    return null
  }
}
const env = process.env.CLAUDE_CODE_SESSION_ID
if (env && !brief(env)) process.exit(0)

let raw = ''
for await (const chunk of process.stdin) raw += chunk
const input = JSON.parse(raw || '{}')
const sid = input.session_id ?? env
const b = brief(sid)
const n = /^stift #(\d+):/.exec(String(input.prompt ?? ''))?.[1]
// Another prompt (the person's own) leaves the brief for the comment's.
if (typeof b?.text !== 'string' || String(b.n) !== n) process.exit(0)
fs.writeFileSync(file(sid), '')
process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: b.text } }))
