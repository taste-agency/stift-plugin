#!/usr/bin/env node
// The plugin's PreToolUse hook for edits (hooks/hooks.json): allows Edit, MultiEdit, Write and NotebookEdit of a file
// inside the project while this session works on a comment from the page, and says nothing otherwise, so Claude Code
// asks as it would. It replaces the Edit(/**) rule older setups wrote into .claude/settings.local.json, which allowed
// every edit in every turn. A mod can't allow a tool itself (Claude Code's guard keeps the permission prompt over
// mods), a plugin's command hook can.
//
// The mod (hooks/register.js) writes ~/.stift/turn-<session> with { dir } as a comment's turn starts, and empties it
// as the turn ends. A session without one exits here before reading anything.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const turn = (sid) => (/^[\w-]{1,100}$/.test(sid ?? '') ? path.join(os.homedir(), '.stift', `turn-${sid}`) : null)
const mark = (sid) => {
  try {
    return JSON.parse(fs.readFileSync(turn(sid), 'utf8') || 'null')
  } catch {
    return null
  }
}
const env = process.env.CLAUDE_CODE_SESSION_ID
if (env && !mark(env)) process.exit(0)

let raw = ''
for await (const chunk of process.stdin) raw += chunk
const input = JSON.parse(raw || '{}')
const m = mark(input.session_id ?? env)
if (typeof m?.dir !== 'string') process.exit(0)

const { real, realFile } = await import('./shared.mjs')
const t = input.tool_input ?? {}
const given = t.file_path ?? t.notebook_path
if (typeof given !== 'string' || !given) process.exit(0)
const dir = real(m.dir)
const file = realFile(path.resolve(input.cwd ?? dir, given))
const inside = path.relative(dir, file)
const parts = inside.split(path.sep)
// Inside the project, and not git's own files or an installed package.
if (!inside || inside.startsWith('..') || path.isAbsolute(inside) || parts.includes('.git') || parts.includes('node_modules')) process.exit(0)
process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', permissionDecisionReason: "stift: an edit for a comment from the page" } }))
