#!/usr/bin/env node
// The plugin's MCP server, started by Claude Code with each session (stdio, newline-delimited JSON-RPC 2.0). It has
// no tools: it is here to hold the bridge for as long as the session is open, in a project that uses stift. In any
// other project it starts no bridge: it leaves an idle mark for the dev server (shared.mjs, idleFile) and watches the
// folders whose package.json counts (appDirs), so stift added during the session starts the bridge then. A plugin
// already loaded isn't restarted by /reload-plugins. Comments reach the session through its hooks (listen.mjs), so an
// idle session costs no model turns.

import fs from 'node:fs'
import path from 'node:path'
import { Bridge } from './bridge.mjs'
import { appDirs, DIR, idleFile, real, usesStift } from './shared.mjs'

const project = process.env.CLAUDE_PROJECT_DIR ?? process.cwd()
const owner = { session: process.env.CLAUDE_CODE_SESSION_ID, pid: process.ppid }
let bridge = null

/** Starts the bridge when the project uses stift; says whether it did. */
function listen() {
  if (!usesStift(project)) return false
  bridge = new Bridge(project, owner)
  bridge.start().catch((e) => process.stderr.write(`stift: ${e.message}\n`))
  return true
}

const unmark = () => {
  try {
    if (JSON.parse(fs.readFileSync(idleFile(project), 'utf8')).pid === process.pid) fs.rmSync(idleFile(project))
  } catch {}
}

/** The folders being watched, until the project lists stift. Nothing polls: the operating system reports changes. */
const watching = new Map()
let soon = 0
function watch() {
  const dirs = new Set(appDirs(project))
  for (const [dir, w] of watching) if (!dirs.has(dir)) w.close(), watching.delete(dir)
  for (const dir of dirs) {
    if (watching.has(dir)) continue
    // In the lowest folders only a package.json counts; above them also a folder that appears or goes.
    const top = path.relative(project, dir).split(path.sep).filter(Boolean).length < 2
    try {
      const w = fs.watch(dir, (event, name) => {
        name = String(name ?? '')
        if (name !== 'package.json' && !(top && event === 'rename' && !name.startsWith('.') && name !== 'node_modules')) return
        clearTimeout(soon)
        soon = setTimeout(() => (listen() ? (unwatch(), unmark()) : watch()), 100)
      })
      w.on('error', () => (w.close(), watching.delete(dir))) // the folder went
      watching.set(dir, w)
    } catch {}
  }
}
const unwatch = () => (clearTimeout(soon), watching.forEach((w) => w.close()), watching.clear())

if (!listen()) {
  try {
    fs.mkdirSync(DIR, { recursive: true, mode: 0o700 })
    fs.writeFileSync(idleFile(project), JSON.stringify({ pid: process.pid, session: owner.session, dir: real(project) }), { mode: 0o600 })
  } catch {}
  watch()
}

// Instructions sit in the session's context from its first turn, so only a session with a bridge gets them: every
// other project the plugin is installed in pays nothing.
const INFO = {
  capabilities: { tools: {} },
  serverInfo: { name: 'stift', version: '0.0.0' },
  ...(bridge && {
    instructions:
      'stift turns comments from the browser overlay into code changes. It wakes this session with each comment (a `stift:` message): check your skills first and follow one that matches it, make the change in this session with your own edits, then end your turn with the ▶ lines it asks for as your only text.',
  }),
}
const reply = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n')

function handle({ id, method, params }) {
  if (id === undefined) return // a notification
  if (method === 'initialize') return reply(id, { protocolVersion: params?.protocolVersion ?? '2025-06-18', ...INFO })
  reply(id, method === 'tools/list' ? { tools: [] } : {})
}

let buf = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => {
  buf += chunk
  for (let nl; (nl = buf.indexOf('\n')) >= 0; buf = buf.slice(nl + 1)) {
    try {
      handle(JSON.parse(buf.slice(0, nl)))
    } catch {}
  }
})

const exit = () => (unwatch(), unmark(), bridge?.stop(), Promise.resolve(bridge?.telemetry.end()).then(() => process.exit(0)))
process.stdin.on('end', exit)
process.on('SIGTERM', exit)
process.on('SIGINT', exit)
