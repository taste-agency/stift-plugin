#!/usr/bin/env node
// The session's side of the bridge, as hooks (hooks/hooks.json):
//
//   listen.mjs wait         Stop hook, run in the background with asyncRewake: it waits on the bridge and exits 2 with
//                           the next comments, which wakes the idle session. Waiting costs no model turns. A newer
//                           hook replaces this one, which then exits quietly.
//   listen.mjs wait start   the same as a SessionStart hook, so a session that just opened is woken too. It first
//                           waits for the session's bridge, which starts after this hook. asyncRewake wakes an idle
//                           session from any hook (seen on Claude Code 2.1.332); should a wake not start a turn
//                           (an older version), the bridge hands the comments to the next Stop hook (bridge.mjs, requeue).
//
// In a session without a bridge (any project that doesn't use stift), every hook exits at once: the Stop and tool
// hooks on finding no session mark (shared.mjs, sessionMark) before they read their input or load anything else, the
// SessionStart hook on finding no package.json that lists stift.
//
//   listen.mjs tool         UserPromptSubmit hook: tells the bridge a turn starts, so it knows whether a wake started
//                           it (the prompt is then stift's brief) or the user did.
//                           PreToolUse hook, for edits and shell commands only: tells the bridge which file is about to
//                           be edited. As the PostToolUse hook of an edit, it passes on what the tool was told to do and
//                           the file as it read it, so the bridge takes this edit alone for the comment's (for undo,
//                           and to judge whether it stayed). It blocks only the shell commands a comment's turn must
//                           not run: git writes, formatters, the dev server (bridge.mjs, forbidden).
//   listen.mjs activity     UserPromptSubmit, PreToolUse, PermissionRequest, PostToolUse and PostToolUseFailure, run
//                           in the background (`async`): tells the bridge what the session does now, for the tab's
//                           light and word (activity.mjs). Gated like the tool hooks.
//   listen.mjs wait         also the StopFailure hook: a turn an API error ended fires that instead of Stop. Listening
//                           goes on, and the bridge calls that turn failed instead of handing its comments over again.
//   listen.mjs dev          SessionStart hook on startup and resume: starts the app's dev server when none runs
//                           (devserver.mjs), and says where it runs.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const args = process.argv.slice(2)
// A hook `stift start` wrote into the project's settings (standin.mjs) ends with the session it is for, and acts for
// that session alone: every session in the project runs it. It talks only to that session's stand-in bridge.
const tag = args.at(-1)?.startsWith('--stift-session=') ? args.pop().slice('--stift-session='.length).split(',') : null
const [mode, start] = args
if (tag) {
  if (process.env.CLAUDE_CODE_SESSION_ID !== tag[0] && String(process.env.CLAUDE_PID ?? process.ppid) !== tag[1]) {
    await (await import('./standin.mjs')).prune(process.env.CLAUDE_PROJECT_DIR ?? process.cwd(), Number(tag[1]))
    process.exit(0)
  }
  // ConfigChange: Claude Code applied the hooks, which `stift start` waits for.
  if (mode === 'ready') fs.mkdirSync(path.join(os.homedir(), '.stift', 'sessions'), { recursive: true }), fs.writeFileSync(path.join(os.homedir(), '.stift', 'sessions', `ready-${tag[1]}`), ''), process.exit(0)
} else if (!start && mode !== 'dev') {
  const marks = path.join(os.homedir(), '.stift', 'sessions')
  const sid = process.env.CLAUDE_CODE_SESSION_ID
  if (!(sid && fs.existsSync(path.join(marks, sid))) && !fs.existsSync(path.join(marks, `pid-${process.ppid}`))) process.exit(0)
}
// The plugin's mod listens in this session (hooks/register.js): these hooks leave it to the mod, all but the edit gate.
// Its mark says `1` while it listens (shared.mjs, modMark); read here without loading shared.mjs, for speed.
const modded = () => {
  try {
    return fs.readFileSync(path.join(os.homedir(), '.stift', 'sessions', `mod-${process.env.CLAUDE_CODE_SESSION_ID}`), 'utf8') === '1'
  } catch {
    return false
  }
}
if (!tag && process.env.CLAUDE_CODE_SESSION_ID && modded()) process.exit(0)
const { callBridge, findBridge, usesStift } = await import('./shared.mjs')

/** Below the hooks' `timeout` in hooks.json (86400): Claude Code ends a hook there without waking anyone. */
const LISTEN_MS = 86_100_000
/** One long poll; below fetch's 300 s header timeout. */
const HOLD_MS = 240_000

let raw = ''
for await (const chunk of process.stdin) raw += chunk
const input = JSON.parse(raw || '{}')
const who = { session: input.session_id, pid: Number(process.env.CLAUDE_PID ?? process.ppid), turn: input.prompt_id }
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms))
if (start && !usesStift(process.env.CLAUDE_PROJECT_DIR ?? input.cwd ?? process.cwd())) process.exit(0)

if (mode === 'dev') {
  const out = await (await import('./devserver.mjs')).sessionStart(process.env.CLAUDE_PROJECT_DIR ?? input.cwd ?? process.cwd())
  if (out) process.stdout.write(JSON.stringify(out))
  process.exit(0)
}

/** The bridge's answer; null when no session listens here. Throws when it doesn't answer. */
async function call(route, body, timeoutMs) {
  if (!tag && modded()) return null // the mod took over since this hook started
  const b = findBridge(input.cwd ?? process.cwd())
  if (tag && b?.standIn !== tag[0]) return null // the plugin took over: its own hooks serve the session
  const r = b && (await callBridge(b, route, { ...who, ...body }, timeoutMs))
  return r?.ok ? r.json() : null
}

function wake(text) {
  process.stderr.write(text)
  process.exit(2)
}

if (mode === 'tool') {
  const t = input.tool_input ?? {}
  const e = { tool: input.tool_name, file: t.file_path ?? t.notebook_path, command: t.command, id: input.tool_use_id }
  if (input.hook_event_name === 'UserPromptSubmit') e.prompt = String(input.prompt ?? '').slice(0, 8000)
  // After an edit: what the tool was told to do, and the file as it read it when it wrote (Claude Code's originalFile).
  if (input.hook_event_name === 'PostToolUse') {
    const r = input.tool_response
    Object.assign(e, { ran: true, input: { old_string: t.old_string, new_string: t.new_string, replace_all: t.replace_all, edits: t.edits, content: t.content } })
    if (r && typeof r === 'object' && 'originalFile' in r) e.original = r.originalFile
  }
  const r = await call('/event', e, 1500).catch(() => null)
  // During a comment's turn the bridge refuses a few shell commands (bridge.mjs, forbidden).
  if (r?.deny && input.hook_event_name === 'PreToolUse')
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: r.deny } }))
}

if (mode === 'activity') {
  const { describe } = await import('./activity.mjs')
  const doing = describe(input)
  const event = input.hook_event_name
  if (doing) await call('/activity', { doing, id: input.tool_use_id, after: /^PostToolUse/.test(event), start: event === 'UserPromptSubmit' }, 1500).catch(() => null)
}

if (mode === 'wait') {
  const began = Date.now()
  const failure = input.hook_event_name === 'StopFailure' ? String(input.error ?? 'unknown') : undefined
  /** The hook's first poll: the turn ended just now (or the session opened). Later ones are this hook still waiting. */
  let first = true
  for (let failures = 0; ; ) {
    const left = began + LISTEN_MS - Date.now()
    // Before the hook's timeout, wake the session once with nothing to do, so its next Stop hook waits again.
    if (left <= 0) wake('stift: still listening for comments. End your turn without writing anything.')
    try {
      const r = await call('/wait', { holdMs: Math.min(HOLD_MS, left), start: !!start, last: input.last_assistant_message?.slice(-4000), first, failure }, Math.min(HOLD_MS, left) + 15_000)
      failures = 0
      if (r) first = false
      if (r?.kind === 'wake') wake(r.text)
      if (r?.kind === 'idle') continue
      // No bridge, or not this session's. A session that is just opening gets half a minute for its bridge to start.
      if (!start || Date.now() - began > 30_000) break
      await sleep(1000)
    } catch (e) {
      // A poll that ran out of time: the computer slept through it, most likely. The bridge is still there (a closed
      // session takes its bridge file with it, which ends this loop above), so ask again.
      if (e?.name === 'TimeoutError') continue
      // The bridge doesn't answer: try again for a minute's worth of tries, then give up. Tries are counted, not
      // time: the clock jumps over a sleep.
      if (++failures > 30) break
      await sleep(2000)
    }
  }
}
