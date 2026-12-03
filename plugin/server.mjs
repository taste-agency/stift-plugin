#!/usr/bin/env node
// The plugin's MCP server, started by Claude Code with each session (stdio, newline-delimited JSON-RPC 2.0). It has
// no tools: it is here to hold the bridge for as long as the session is open, in a project that uses stift. In any
// other project it starts nothing and waits for the session to end. Comments reach the session through its hooks
// (listen.mjs), so an idle session costs no model turns.

import { Bridge } from './bridge.mjs'
import { usesStift } from './shared.mjs'

const project = process.env.CLAUDE_PROJECT_DIR ?? process.cwd()
const bridge = usesStift(project) ? new Bridge(project, { session: process.env.CLAUDE_CODE_SESSION_ID, pid: process.ppid }) : null
bridge?.start().catch((e) => process.stderr.write(`stift: ${e.message}\n`))

const INFO = {
  capabilities: { tools: {} },
  serverInfo: { name: 'stift', version: '0.0.0' },
  instructions:
    'stift turns comments from the browser overlay into code changes. It wakes this session with each comment (a `stift:` message): make the change yourself, loading a matching skill first when it asks for design judgment, then end your turn with the ▶ lines it asks for as your only text.',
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

const exit = () => (bridge?.stop(), Promise.resolve(bridge?.telemetry.end()).then(() => process.exit(0)))
process.stdin.on('end', exit)
process.on('SIGTERM', exit)
process.on('SIGINT', exit)
