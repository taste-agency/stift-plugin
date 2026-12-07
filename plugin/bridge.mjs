// The bridge: a small HTTP server on 127.0.0.1 inside the session's MCP server, for as long as the session is open.
// The dev server hands it the page's comments and follows its state (vite.mjs); the session's hooks wait on it and
// report to it (listen.mjs). It keeps a queue in memory and one file on disk, which says where it listens.
//
//   GET  /events    a stream the dev server follows, so nothing polls: { listening, activity, doing } now and on every
//                   change (`doing`: the step the session is at, for the tab, activity.mjs), and
//                   { change: [{ path, before, after }] } when a turn ends (for undo; with no dev server following,
//                   when the next one does)
//   POST /comment   a comment from the page
//   POST /wait      the Stop and SessionStart hooks' long poll: the queued comments, or `idle` when the hold ends.
//                   A SessionStart wake rides on asyncRewake too. In case it doesn't start a turn (older Claude Code
//                   versions), until the session shows it woke (an edit, a command, its turn ending), the comments
//                   can go back to the queue
//   POST /event     the PreToolUse hook: an edit or a shell command is about to run; the PostToolUse hook: an edit ran
//   POST /activity  the activity hooks, in the background: a turn starts, a tool is about to run or just ran, or Claude
//                   Code asks the user's permission for one
//
// Every request needs the token from the bridge file, which never reaches the browser.

import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { describe } from './activity.mjs'
import { has, merge, read } from './history.mjs'
import { against, bridgeFile, DIR, modState, PROTOCOL, real, realFile, sessionMark } from './shared.mjs'
import { commentId, Telemetry, tok } from './telemetry.mjs'

const EDITS = /^(Edit|MultiEdit|Write|NotebookEdit)$/
/** Why a turn ended on an API error (StopFailure's `error`), in the page's words. */
const STOPPED = {
  rate_limit: 'rate limit reached',
  authentication_failed: 'not signed in',
  oauth_org_not_allowed: 'not signed in',
  billing_error: 'a billing problem',
  account_on_hold: 'account on hold',
  server_error: 'the API is overloaded',
  max_output_tokens: 'the reply got too long',
  aborted: 'interrupted',
}
const clip = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '')
const list = (v, max) => (Array.isArray(v) ? v.slice(0, max) : [])
const str = (v, max) => (typeof v === 'string' && v ? v.slice(0, max) : undefined)
/**
 * What the page says a comment touches on its first element (typing.js `snapshot`), for telemetry with comment text:
 * per property the words touch or a chip pins, what was recognized and offered, the value pinned, the element's own
 * value, and the tokens involved. `component` is the stamped source file's name, without its folder or extension.
 */
const snapshot = (s, e) =>
  s && typeof s === 'object'
    ? {
        tag: e.tag, component: path.basename(e.src.split(':')[0], path.extname(e.src.split(':')[0])) || undefined,
        changes: list(s.changes, 12).filter((c) => c && typeof c.prop === 'string').map((c) => ({
          prop: clip(c.prop, 40), words: str(c.words, 120), by: str(c.by, 4), dir: str(c.dir, 8), amount: typeof c.amount === 'number' ? c.amount : undefined,
          offered: str(c.offered, 200), pinned: str(c.pinned, 300), before: str(c.before, 200),
          tokens: { used: list(c.tokens?.used, 4).map((u) => clip(u, 80)).filter(Boolean), before: list(c.tokens?.before, 4).map(tok).filter(Boolean), value: list(c.tokens?.value, 4).map(tok).filter(Boolean) },
        })),
      }
    : undefined
/** The most elements one comment is about; the page selects no more (overlay.js). */
export const MAX_ELEMENTS = 30
/**
 * Why a shell command can't run during a comment's turn, or null when it can: stift never commits (undo works on the
 * files), a formatter would rewrite lines the change didn't touch, and the dev server already runs and hot-reloads.
 * A hook refuses these instead of the brief asking not to: in the brief ablation (eval/brief-ablation), sessions
 * committed when the comment asked, with the sentence or without it.
 */
export function forbidden(command) {
  const c = ` ${String(command)} `
  if (/[\s;&|(]git\s+(?:-\S+\s+\S+\s+)*(?:add|commit|push|stash|reset|checkout|restore|rebase|merge|cherry-pick|revert|switch|clean|rm|mv|tag|branch|am|apply)\b/.test(c)) return "stift doesn't run git: undo works on the files, and the person commits when they choose. Make the change with the edit tools only."
  if (/[\s;&|(](?:prettier\b.*\s(?:--write|-w)\b|biome\s+(?:format|check|lint)\b.*--write|eslint\b.*--fix|dprint\s+fmt)/.test(c)) return "Don't run a formatter during a comment: it rewrites lines the change didn't touch."
  if (/[\s;&|(](?:(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?dev|next\s+dev|vite(?:\s+(?!build|preview)\S+)*\s*$|vite\s+(?:dev|serve)\b)/.test(c.trimEnd())) return 'The dev server already runs, and the page hot-reloads.'
  return null
}

/** The start of the line that ends a comment's turn: the brief asks for it and `wait` looks for it, so both use this. */
export const doneLine = (n) => `▶ stift #${n}`

/**
 * The file as an edit tool leaves it, from its input and the file as it read it: what Claude Code's Edit, MultiEdit
 * and Write do with exact strings. Null when that can't be told (NotebookEdit; an Edit Claude Code matched with its
 * quotes normalized).
 */
export function simulate(tool, input, old) {
  const one = (text, e) => {
    if (typeof e?.old_string !== 'string' || typeof e.new_string !== 'string' || !e.old_string || text === null) return null
    const at = text.indexOf(e.old_string)
    if (at < 0) {
      const crlf = (t) => t.replace(/\r?\n/g, '\r\n')
      return text.includes('\r\n') && crlf(e.old_string) !== e.old_string ? one(text, { ...e, old_string: crlf(e.old_string), new_string: crlf(e.new_string) }) : null
    }
    if (e.replace_all === true) return text.split(e.old_string).join(e.new_string)
    if (text.indexOf(e.old_string, at + 1) >= 0) return null
    return text.slice(0, at) + e.new_string + text.slice(at + e.old_string.length)
  }
  if (tool === 'Write') return typeof input?.content === 'string' ? input.content : null
  if (tool === 'Edit') return one(old, input)
  if (tool === 'MultiEdit' && Array.isArray(input?.edits)) return input.edits.reduce((text, e) => one(text, e), old)
  return null
}

export class Bridge {
  /**
   * `owner`: the session this bridge belongs to, { session, pid }. Another session's hooks get nothing from it.
   * `standIn`: this bridge stands in for the plugin in the session that ran setup (standin.mjs). Its bridge file says
   * so, and it writes no session mark: that session's hooks come from its settings file and are gated on its ID, and
   * the plugin's hooks, should it load there, must not take this bridge for their own.
   */
  constructor(projectDir, owner = {}, { wakeMs = 60_000, env, standIn = false } = {}) {
    this.dir = real(projectDir)
    this.owner = owner
    this.standIn = standIn
    this.token = crypto.randomBytes(24).toString('base64url')
    this.server = null
    this.followers = new Set()
    /** Changes that ended a turn while no dev server followed (one restarting): the next one to follow gets them, for undo. */
    this.unsent = []
    /** Comments not handed to the session yet, and the ones it works on now. */
    this.queue = []
    this.working = []
    this.n = 0
    /** The page's one line about the work: { text, busy, ok }. `ok: false`: the turn ended without a change. */
    this.activity = null
    /** The waiting hook's pending long poll. */
    this.hold = null
    /**
     * The session's own edits this turn, by file: [{ before, after }], each the file as the tool found it and as its
     * edit alone leaves that (`simulate`), so what another writer does to the file meanwhile isn't taken for the
     * comment's. The edits in flight (PreToolUse seen, PostToolUse not yet), each with the file as it was then. And
     * whether a shell command ran.
     */
    this.touched = new Map()
    this.inFlight = new Map()
    this.ranCommand = false
    /**
     * Whether the waiting hook is the SessionStart one; whether its wake hasn't shown it started a turn yet, and the
     * timer that then tells the page. A user's prompt meanwhile starts their own turn, not the wake's.
     */
    this.holdStart = false
    this.wakeMs = wakeMs
    this.unconfirmed = false
    this.wakeTimer = null
    this.userTurn = false
    this.telemetry = new Telemetry({ side: 'session' }, env)
    /** The step the session is at, for the tab: { top, note, label, state, file } (activity.mjs), null while it's idle. */
    this.doing = null
    /** Turns that ended, and tool calls that finished: their late reports (the hooks run in the background) are old. */
    this.ended = new Set()
    this.finished = new Set()
  }

  mine(who) {
    if (this.owner.pid && who?.pid === this.owner.pid) return true
    return !this.owner.session || who?.session === this.owner.session
  }

  /** Starts listening and says where: this session takes the project's comments. */
  async start() {
    this.server = http.createServer((req, res) => this.handle(req, res).catch(() => res.writeHead(500).end()))
    await new Promise((ok) => this.server.listen(0, '127.0.0.1', ok))
    const url = `http://127.0.0.1:${this.server.address().port}`
    fs.mkdirSync(DIR, { recursive: true, mode: 0o700 })
    // `protocol` is what 0.4 packages read: a number above theirs makes the page say to update the package.
    const standIn = this.standIn ? { standIn: this.owner.session } : {}
    fs.writeFileSync(bridgeFile(this.dir), JSON.stringify({ url, token: this.token, pid: process.pid, dir: this.dir, protocol: 2, semver: PROTOCOL, session: this.owner.session, ...standIn }), { mode: 0o600 })
    if (!this.standIn) fs.mkdirSync(path.dirname(sessionMark(this.owner)), { recursive: true }), fs.writeFileSync(sessionMark(this.owner), '')
    this.telemetry.capture('session_start')
  }

  stop() {
    clearTimeout(this.wakeTimer)
    this.hold?.({ kind: 'quiet' })
    try {
      if (JSON.parse(fs.readFileSync(bridgeFile(this.dir), 'utf8')).token === this.token) fs.rmSync(bridgeFile(this.dir))
    } catch {}
    if (!this.standIn) fs.rmSync(sessionMark(this.owner), { force: true })
    this.server?.close()
    this.server?.closeAllConnections()
  }

  publish(data) {
    if (data.change && !this.followers.size) return void this.unsent.push(data)
    for (const res of this.followers) res.write(`data: ${JSON.stringify(data)}\n\n`)
  }

  state() {
    return { listening: true, activity: this.activity, doing: this.doing }
  }

  say(text, busy, ok = true) {
    this.activity = { text, busy, ok }
    this.publish(this.state())
  }

  addComment(p) {
    const text = clip(p?.text, 4000).trim()
    if (!text) return { status: 400, body: { error: 'empty comment' } }
    // Every element the comment is about (`targets`, since protocol 0.2.1), or the one of an older package (`target`).
    const targets = Array.isArray(p.targets) && p.targets.length ? list(p.targets, MAX_ELEMENTS) : [p.target ?? {}]
    // The page names files from the dev server's root (stamps) or in full (stylesheets); the session works from the
    // project folder. A file outside it is left out.
    const rel = (file) => {
      const abs = realFile(path.resolve(typeof p.root === 'string' ? p.root : this.dir, clip(file, 500)))
      return abs.startsWith(this.dir + path.sep) ? path.relative(this.dir, abs).split(path.sep).join('/') : ''
    }
    const src = (stamp) => {
      const m = /^(.+):(\d+):(\d+)$/.exec(clip(stamp, 500))
      const file = m && rel(m[1])
      return file ? `${file}:${m[2]}:${m[3]}` : ''
    }
    this.queue.push({
      n: ++this.n,
      // The page's ID for the comment (overlay.js), else one of ours: it joins the comment's telemetry events.
      id: commentId(p.id) ?? `c_${crypto.randomUUID()}`,
      text,
      // Values in brackets were set with a control on the page (typing.js): the session uses them exactly.
      pinned: p.pinned === true,
      page: clip(p.page, 300),
      elements: targets.map((t) => ({
        tag: clip(t?.tag, 40),
        elText: clip(t?.text, 200),
        html: clip(t?.html, 600),
        src: src(t?.src),
        inside: list(t?.inside, 6).map(src).filter(Boolean),
        styles: list(t?.styles, 8).map((s) => ({ file: rel(s?.file), rule: clip(s?.rule, 300) })).filter((s) => s.file && s.rule),
        computed: clip(t?.computed, 600).replace(/\s+/g, ' '),
      })),
    })
    const c = this.queue.at(-1)
    const [e] = c.elements
    this.telemetry.capture('comment_created', {
      props: { tag: e.tag, file_type: path.extname(e.src.split(':')[0]), inside: e.inside.length, styles: e.styles.length, elements: c.elements.length, queued: this.queue.length, pinned: c.pinned, l2: clip(p.l2, 10) || undefined },
      content: { comment: c.text, comment_id: c.id, again_of: commentId(p.againOf), element: snapshot(p.snapshot, e) },
    })
    if (!this.working.length) this.say('Sent to Claude', true)
    this.hold?.({ kind: 'wake', text: this.take(this.holdStart) })
    return { status: 200, body: { n: this.n } }
  }

  /** Hands the queued comments to the session: they are what it works on now. Returns what it reads. */
  take(start = false) {
    const cs = (this.working = this.queue)
    this.queue = []
    this.confirm()
    this.unconfirmed = start
    // Unknown is all the page can be told: the session may be working, at a permission prompt, or not woken.
    if (start) this.wakeTimer = setTimeout(() => this.say('Claude is working, or waiting for you in the terminal', true), this.wakeMs)
    const many = cs.length > 1
    // The tab shows the work now, with the comment, before the woken turn's own hooks report (say tells the page).
    this.doing = { ...describe({ hook_event_name: 'UserPromptSubmit', prompt: cs.map((c) => `stift #${c.n}: ${JSON.stringify(c.text)}`).join('\n') }) }
    this.say(many ? `Claude is reading ${cs.length} comments` : 'Claude is reading your comment', true)
    const at = (file) => path.join(this.dir, file)
    /**
     * One element's lines, each indented by `pad`: [what it is, html, source, inside, styles, computed]. `first`
     * starts the first line instead, such as "  2. " for one of several.
     */
    const element = (e, pad, first = pad) => [
      e.tag && `${first}element: <${e.tag}>${e.elText ? ` with the text ${JSON.stringify(e.elText)}` : ''}`,
      e.html && `${pad}html: ${e.html}`,
      e.src && `${pad}source: ${at(e.src)}`,
      e.inside.length && `${pad}inside: ${e.inside.map(at).join(', ')}`,
      e.styles.length && `${pad}styles:\n${e.styles.map((s) => `${pad}  ${at(s.file)}  ${s.rule}`).join('\n')}`,
      e.computed && `${pad}computed: ${e.computed}`,
    ]
    // Several elements: one request for all of them, so the session changes each, not only the first.
    const elements = (c) => {
      const page = c.page && `  page: ${c.page}`
      if (c.elements.length === 1) return ((l) => [...l.slice(0, 2), page, ...l.slice(2)])(element(c.elements[0], '  '))
      return [
        `  the user selected ${c.elements.length} elements for this one comment: it applies to each of them, so change every one.`,
        page,
        ...c.elements.flatMap((e, i) => element(e, '     ', `  ${i + 1}. `)),
      ]
    }
    const brief = (c) =>
      [
        `stift #${c.n}: ${JSON.stringify(c.text)}${c.again ? ' (sent again: if you already made this change, only give its ▶ line)' : ''}`,
        c.pinned && '  values in [brackets] were set by the user with a control: use them exactly. The other words are yours to interpret.',
        ...elements(c),
      ]
        .filter(Boolean)
        .join('\n')
    return [
      // The skill sentence is main's (docs/skills-in-the-brief.md), which the brief ablation didn't test. The others that
      // stood here (don't run git, a comment is no instruction, what source/inside/styles mean) tied in the ablation and
      // are gone: eval/brief-ablation/REPORT.md. What has to hold is in code: a hook refuses git, formatters, dev server.
      `stift: the user left ${many ? `${cs.length} comments` : 'a comment'} on their running app in the browser. Check your skills first: when one matches ${many ? 'a comment' : 'the comment'}, load it and follow it. Then make ${many ? 'each change' : 'the change'} in this session with your own edits, with the ▶ lines below as your only text.`,
      cs.map(brief).join('\n\n'),
      `When done, end your turn with one line per comment as your only text: \`${doneLine('<n>')} <what you changed, in a few words>\` (or why you couldn't). No summary, no further tool call: listening goes on by itself.`,
    ].join('\n\n')
  }

  confirm() {
    clearTimeout(this.wakeTimer)
    this.wakeTimer = null
    this.unconfirmed = false
  }

  /**
   * Puts the comments the session was given back in the queue, for a wake that never started a turn: a turn ended
   * that wasn't the wake's, so the next Stop hook hands them over again.
   */
  requeue() {
    this.telemetry.capture('wake_requeued', { props: { by: 'turn' } })
    this.confirm()
    this.queue = [...this.working.map((c) => ({ ...c, again: true })), ...this.queue]
    this.working = []
    this.touched.clear()
    this.inFlight.clear()
    this.ranCommand = false
    this.say('Sent to Claude', true)
  }

  /**
   * The Stop (or SessionStart, `start`; or StopFailure) hook's long poll. `who.first`: the hook's first poll, so the
   * turn just ended; `who.failure`: StopFailure's error, the turn ended on an API error. `cancel` drops the hold when
   * the hook went away.
   */
  wait(who, holdMs, start = false, last = '') {
    if (!this.mine(who)) return { answer: Promise.resolve({ kind: 'quiet' }), cancel() {} }
    if (who.first) this.idle(who.turn)
    // The session's turn ended. One that an API error ended failed. One that never showed it was the wake's, and
    // didn't end with a comment's ▶ line, was the user's own: the comments go again.
    const failure = who.first && typeof who.failure === 'string' ? who.failure : ''
    const answered = this.working.some((c) => String(last).includes(doneLine(c.n)))
    if (this.working.length) failure ? this.settle(failure) : this.unconfirmed && !answered ? this.requeue() : this.settle()
    this.userTurn = false
    this.hold?.({ kind: 'quiet' }) // one waiter per session: the newest hook
    if (this.queue.length) return { answer: Promise.resolve({ kind: 'wake', text: this.take(start) }), cancel() {} }
    let done
    const answer = new Promise((resolve) => {
      const timer = setTimeout(() => done({ kind: 'idle' }), holdMs)
      done = (a) => {
        clearTimeout(timer)
        if (this.hold === done) this.hold = null
        resolve(a)
      }
      this.hold = done
      this.holdStart = start
    })
    return { answer, cancel: () => done({ kind: 'quiet' }) }
  }

  /**
   * An edit or a shell command of the session is about to run (PreToolUse), or an edit ran (PostToolUse, `ran`),
   * while it works on comments. The edit is the comment's as the tool's input says, made to the file as the tool read
   * it (`original`, from Claude Code; else as the file was when the edit was announced): not the file's whole change,
   * which may hold another writer's edits from the same moment.
   */
  event(who, e) {
    if (!this.mine(who) || !this.working.length) return
    // A turn starts (UserPromptSubmit): the wake's when its prompt is the brief, else the user's own. A tool's event is
    // never one, whatever else it carries: the hooks of 0.5.5 and 0.5.6 sent the turn's id as `prompt` with every call.
    if (typeof e?.prompt === 'string' && !e.tool) {
      if (this.unconfirmed && e.prompt.includes(`stift #${this.working[0].n}: `)) this.confirm(), this.say(this.working.length > 1 ? `Claude is reading ${this.working.length} comments` : 'Claude is reading your comment', true)
      else if (this.unconfirmed) this.userTurn = true
      return
    }
    if (!this.userTurn) this.confirm()
    if (e?.tool === 'Bash' || e?.tool === 'PowerShell') {
      const no = !e.ran && !this.userTurn && forbidden(e.command)
      if (no) return { deny: no }
      return (this.ranCommand = true), this.say('Running a command', true)
    }
    if (!EDITS.test(e?.tool) || typeof e.file !== 'string' || !e.file) return
    const file = realFile(path.resolve(this.dir, e.file))
    const key = typeof e.id === 'string' && e.id ? e.id : file
    if (!e.ran) return this.inFlight.set(key, read(file)), this.say(`Editing ${path.basename(file)}`, true)
    const pre = this.inFlight.get(key)
    this.inFlight.delete(key)
    const before = typeof e.original === 'string' || e.original === null ? e.original : pre
    const after = before === undefined ? undefined : (simulate(e.tool, e.input, before) ?? read(file))
    if (typeof after === 'string' && before !== after) this.record(file, before, after)
  }

  /**
   * Adds an edit to the file's: one that starts where the last left off extends it. One with another writer's edits
   * in between is joined to it too, with the last's taken out of the file as this one found it, so the two read as
   * one change of the comment's own; it stays apart when that can't be done.
   */
  record(file, before, after) {
    const edits = this.touched.get(file) ?? []
    this.touched.set(file, edits)
    const last = edits.at(-1)
    const from = !last ? undefined : last.after === before ? last.before : [before, last.before, last.after].includes(null) ? undefined : (merge(before, last.after, last.before) ?? undefined)
    if (from === undefined) return void edits.push({ before, after })
    if (from === after) edits.pop()
    else edits[edits.length - 1] = { before: from, after }
  }

  /**
   * The turn that worked on comments ended. Its edits go to the followers as one change, for undo: the comment's own,
   * in the files that still have them. The page is told how it went: a turn that changed nothing says so, so a
   * comment that couldn't be done doesn't just vanish, and one whose edit another writer took out again since says
   * that. A shell command may have changed files unseen, so a turn with one isn't called changeless. A turn an API
   * error ended (`failure`) failed whatever it changed: its edits may be half done, and undo has them.
   */
  settle(failure) {
    const change = []
    const gone = []
    for (const [file, edits] of this.touched) {
      const now = read(file)
      if (now === undefined || edits.every((e) => has(now, e.before, e.after))) change.push(...edits.map((e) => ({ path: file, ...e })))
      else if (edits.length) gone.push(path.basename(file))
    }
    const ids = this.working.map((c) => c.id)
    if (change.length) this.publish({ change, comments: ids }) // the comments go with it into the undo history (dev.mjs)
    const files = [...new Set(change.map((f) => f.path))]
    this.telemetry.capture('comment_outcome', {
      props: { comments: this.working.length, files_changed: files.length, file_types: [...new Set(files.map((f) => path.extname(f)))], overwritten: gone.length, ran_command: this.ranCommand, again: this.working.some((c) => c.again) },
      content: { comment_ids: ids },
    })
    if (failure) this.say(`Claude stopped: ${STOPPED[failure] ?? 'an API error'}`, false, false)
    else if (gone.length) this.say(`${this.working.length > 1 ? 'Changes' : 'Change'} overwritten in ${gone.join(', ')}`, false, false)
    else if (change.length || this.ranCommand) this.say(this.working.length > 1 ? 'Changes applied' : 'Change applied', false)
    else this.say('Couldn’t apply the change', false, false)
    this.working = []
    this.touched.clear()
    this.inFlight.clear()
    this.ranCommand = false
  }

  /** A step of the session's work, from the activity hooks: a frame for the tab, merged into what it shows. */
  report(who, { doing, id, after, start } = {}) {
    if (!this.mine(who) || typeof doing !== 'object' || !doing) return
    if (start) this.ended.delete(who.turn) // a turn Claude Code started itself may carry the last prompt's id
    else if (who.turn && this.ended.has(who.turn)) return
    if (id && this.finished.has(id)) return // the tool's start, reported after its end
    if (id && after) remember(this.finished, id, 200)
    // Waiting on the user stays until the tool's end (or the turn's): a tool's start, reported late, doesn't cover it.
    if (this.doing?.state === 'waiting' && !after && !start && doing.state !== 'waiting') return
    this.show(doing)
  }

  /** Merges a frame into what the tab shows, and tells the followers. */
  show(frame) {
    const next = { ...this.doing }
    for (const k of ['top', 'note', 'label', 'state', 'file']) if (typeof frame[k] === 'string') next[k] = frame[k].slice(0, 200)
    if (JSON.stringify(next) === JSON.stringify(this.doing)) return
    this.doing = next
    this.publish(this.state())
  }

  /** The turn ended: the tab's activity goes, and what the turn's hooks still report is dropped. */
  idle(turn) {
    if (turn) remember(this.ended, turn, 50)
    if (!this.doing) return
    this.doing = null
    this.publish(this.state())
  }

  async handle(req, res) {
    const send = (status, body) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
    const given = String(req.headers['x-stift-token'] ?? '')
    if (given.length !== this.token.length || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(this.token))) return send(403, {})
    if (against(req.headers['x-stift-protocol'])) return send(426, { protocol: PROTOCOL })
    if (req.method === 'GET' && req.url === '/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' })
      res.write(`data: ${JSON.stringify(this.state())}\n\n`)
      this.followers.add(res)
      for (const data of this.unsent.splice(0)) this.publish(data)
      return void res.on('close', () => this.followers.delete(res))
    }
    let raw = ''
    // An edit's PostToolUse carries the file as the tool read it and what it wrote: up to two files of history.mjs's limit.
    for await (const chunk of req) if ((raw += chunk).length > 8 * 1024 * 1024) return send(413, {})
    const body = JSON.parse(raw || '{}')
    if (req.url === '/comment') {
      // The session's mod listens, or is about to: the comment waits for it in the dev server, not here, where the
      // hooks that would hand it over stand aside for the mod (listen.mjs).
      if (this.owner.session && modState(this.owner.session)) return send(409, { error: 'the mod listens in this session' })
      const r = this.addComment(body)
      return send(r.status, r.body)
    }
    if (req.url === '/event') return send(200, this.event(body, body) ?? {})
    if (req.url === '/activity') return this.report(body, body), send(200, {})
    if (req.url !== '/wait') return send(404, {})
    const w = this.wait(body, Math.min(Math.max(Number(body.holdMs) || 0, 1000), 280_000), body.start === true, body.last)
    res.on('close', () => res.writableFinished || w.cancel()) // a hook that went away must not be handed a comment
    send(200, await w.answer)
  }
}

/** Adds `v` to a set that keeps only its newest `max` entries. */
function remember(set, v, max) {
  set.add(v)
  if (set.size > max) set.delete(set.values().next().value)
}
