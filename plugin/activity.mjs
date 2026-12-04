// What the session is doing, as the tab shows it (overlay.js): one hook input in, one frame out.
//
//   { top, note, label, state, file }   top: what it acts on ("Read Hero.tsx"), note: a number about it ("55 lines"),
//                                label: the step in words ("Reading file"), state: the tab's state (overlay.js:
//                                thinking, reading, searching, editing, running, working, waiting), file: the file it
//                                reads or edits, its name only and cut in the middle when long ("VeryLongCompo…nent.tsx"),
//                                else ''
//
// A field left out keeps what the tab has: a finished tool says "Thinking" under the file it just read.

import fs from 'node:fs'
import path from 'node:path'

const MAX = 36
const clip = (s, max = MAX) => {
  const one = String(s ?? '').replace(/\s+/g, ' ').trim()
  return one.length > max ? one.slice(0, max - 1) + '…' : one
}
const lines = (s) => (typeof s === 'string' && s ? s.replace(/\n$/, '').split('\n').length : 0)
const count = (n, one, many = one + 's') => (Number.isFinite(n) ? `${n} ${n === 1 ? one : many}` : '')
const base = (file) => (typeof file === 'string' && file ? path.basename(file) : '')
/** A file's name for the tab: at most `max` characters, the middle cut so its start and its extension stay. */
export function fileName(file, max = 22) {
  const name = base(file)
  if (name.length <= max) return name
  const ext = path.extname(name).length
  const tail = Math.min(max - 5, Math.max(Math.ceil((max - 1) * 0.4), ext + 3))
  return name.slice(0, max - 1 - tail) + '…' + name.slice(-tail)
}

/** The lines a Read call takes from the file: all of them, or the window `offset` and `limit` ask for. */
function readLines(t) {
  try {
    const file = t.file_path
    if (!/\.(png|jpe?g|gif|webp|pdf|ipynb)$/i.test(file) && fs.statSync(file).size < 8_000_000) {
      const all = lines(fs.readFileSync(file, 'utf8'))
      const from = Math.max(0, (Number(t.offset) || 1) - 1)
      return count(Math.max(0, Math.min(all - from, Number(t.limit) || Infinity)), 'line')
    }
  } catch {}
  return ''
}

/** The comment a stift wake hands the session ("stift #3: "make it darker""), else the prompt's first line. */
function prompt(p) {
  const text = String(p ?? '')
  const comments = [...text.matchAll(/^stift #\d+: (".*")$/gm)].map((m) => {
    try {
      return JSON.parse(m[1])
    } catch {
      return ''
    }
  })
  if (comments.length > 1) return { top: `${comments.length} comments`, note: '' }
  if (comments.length) return { top: `“${clip(comments[0], MAX - 2)}”`, note: '' }
  if (/stift: still listening/.test(text)) return { top: '', note: '' } // no comment in it
  return { top: `“${clip(text.split('\n').find((l) => l.trim()), MAX - 2)}”`, note: '' }
}

const THINKING = { label: 'Thinking', state: 'thinking' }

/** Before a tool runs: what it acts on, and the state. */
function before(name, t) {
  const file = t.file_path ?? t.notebook_path
  switch (name) {
    case 'Read':
      return { top: `Read ${base(file)}`, note: readLines(t), label: 'Reading file', state: 'reading', file: fileName(file) }
    case 'Edit':
    case 'MultiEdit': {
      const edits = Array.isArray(t.edits) ? t.edits : [t]
      const added = edits.reduce((n, e) => n + lines(e.new_string), 0)
      const removed = edits.reduce((n, e) => n + lines(e.old_string), 0)
      return { top: `Edit ${base(file)}`, note: `+${added} −${removed}`, label: 'Editing file', state: 'editing', file: fileName(file) }
    }
    case 'Write':
      return { top: `Write ${base(file)}`, note: count(lines(t.content), 'line'), label: fs.existsSync(file) ? 'Writing file' : 'Creating file', state: 'editing', file: fileName(file) }
    case 'NotebookEdit':
      return { top: `Edit ${base(file)}`, note: '', label: 'Editing notebook', state: 'editing', file: fileName(file) }
    case 'Bash':
    case 'PowerShell':
      return { top: `Run ${clip(t.command, MAX - 4)}`, note: '', label: 'Running command', state: 'running' }
    case 'Grep':
      return { top: `Search ${clip(t.pattern, MAX - 7)}`, note: '', label: 'Searching', state: 'searching' }
    case 'Glob':
      return { top: `Find ${clip(t.pattern, MAX - 5)}`, note: '', label: 'Searching', state: 'searching' }
    case 'WebSearch':
      return { top: `Search “${clip(t.query, MAX - 9)}”`, note: '', label: 'Searching the web', state: 'searching' }
    case 'WebFetch': {
      let host = ''
      try {
        host = new URL(t.url).host
      } catch {}
      return { top: `Fetch ${host}`, note: '', label: 'Fetching page', state: 'working' }
    }
    case 'Task':
    case 'Agent':
      return { top: clip(t.description), note: '', label: 'Delegating', state: 'working' }
    case 'TodoWrite':
      return { top: 'Update the plan', note: '', label: 'Planning', state: 'working' }
    case 'Skill':
      return { top: `Skill ${clip(t.skill ?? t.name)}`, note: '', label: 'Loading skill', state: 'working' }
  }
  const mcp = /^mcp__(.+?)__(.+)$/.exec(name)
  if (mcp) return { top: clip(`${mcp[1]} ${mcp[2].replace(/_/g, ' ')}`), note: '', label: 'Using a tool', state: 'working' }
  return { top: clip(name), note: '', label: 'Working', state: 'working' }
}

/** After a tool ran: back to thinking, with what came of it where that is a number worth showing. */
function after(name, r) {
  if (typeof r !== 'object' || !r) return THINKING
  if (name === 'Bash') return { ...THINKING, note: count(lines(r.stdout) + lines(r.stderr), 'line') }
  if (name === 'Grep') return { ...THINKING, note: r.mode === 'content' ? count(r.numLines, 'match', 'matches') : count(r.numFiles, 'file') }
  if (name === 'Glob') return { ...THINKING, note: count(r.numFiles, 'file') }
  return THINKING
}

/** The tab's frame for one hook input, or null when it says nothing the tab shows. */
export function describe(input) {
  const name = String(input?.tool_name ?? '')
  switch (input?.hook_event_name) {
    case 'UserPromptSubmit':
      return { ...prompt(input.prompt), ...THINKING, file: '' }
    case 'PreToolUse': // a tool without a file clears the last one's
      return { file: '', ...before(name, input.tool_input ?? {}) }
    case 'PostToolUse':
      return after(name, input.tool_response)
    case 'PostToolUseFailure':
      return { ...THINKING, note: 'failed' }
    case 'PermissionRequest': // Claude Code asks the user in the terminal; the tool's own end (or the turn's) follows
      return { ...before(name, input.tool_input ?? {}), label: 'Waiting for you', state: 'waiting' }
  }
  return null
}
