// stift's plugin as a Claude Code mod (Claude Code 2.1.287 and later; hooks.json lists it under "modules"). It runs
// inside Claude Code, so it needs no restart: installed in a running session, it listens at once.
//
//   session.start   finds the app (mod.mjs find, in Node), starts its dev server when none runs, and long-polls the
//                   dev server for comments (GET /@stift/next). The dev server writes each comment's prompt text,
//                   so the wording and the rules update with the npm package, not with this plugin.
//   a comment       becomes a turn of its own ($.prompt.submit) whose prompt is its one line, `stift #n: "…"`, all the
//                   conversation shows of it. The brief reaches Claude as that turn's context: the mod leaves it in
//                   ~/.stift/brief-<session>, and the plugin's UserPromptSubmit hook (brief.mjs) hands it over. A session
//                   whose command hooks predate that hook (the plugin updated while it ran, until /reload-plugins; the
//                   mark an older mod left says so) gets the whole brief as its prompt (`hookless`). While that turn
//                   runs, ~/.stift/turn-<session> says so, and the plugin's PreToolUse hook (allow.mjs) allows its edits
//                   inside the project, no others.
//   tool.call       tells the dev server what the session does (the page's tab, undo), and refuses the shell commands
//                   the dev server refuses during a comment's turn (git writes, formatters, the dev server).
//   turn.complete   tells the dev server the turn ended, and hands over a comment Claude Code dropped (Esc). A
//                   comment's turn the person interrupted (Esc) isn't over: in Claude Code their next message goes on
//                   with it, so the next turn, whoever starts it, is that comment's (the edit gate, undo, the page).
//   a cancel        ⌘Z on the page cancels a comment that isn't done: the dev server asks on the poll, and the mod
//                   stops that comment's turn ($.turn.abort, that turn only), or, when Claude Code still holds it,
//                   ends its turn before the model is asked anything (turn.step). Claude is told it was cancelled
//                   ($.session.append). Never when a message the person sent may be part of that turn (prompt.submit).
//   /stift          sets stift up in this project with code, not a model turn: `stift init` (package, config, dev
//                   server) while Claude Code's own dialog asks the one question, telemetry. Then the page opens.
//   /stift:hide     and /stift:show hide or show stift's UI on the app's page (mod.mjs hide, show), in code too: the
//                   plugin's commands/hide.md and show.md give them their names, and the mod answers them before any
//                   turn. Claude can't run them (disable-model-invocation): it ran /stift:hide for a comment that said
//                   to remove an element from the page (docs/skills-in-the-brief.md). The dev server and this session go on as before, so showing it again is instant.
//   after an agent  an agent that follows INSTALL.md runs `stift init` itself, in the turn that installed the plugin.
//                   The first session that then listens to the app asks the telemetry question and opens the page,
//                   as /stift would have (welcome()).
//   a teammate      whose session loaded stift only because the project's .claude/settings.json turns it on (Claude
//                   Code does that in the session that trusts the folder, and not again until they install it) sees the
//                   install command in the band, in place of its usual line, in that session only (NOT_INSTALLED).
//   the band        a dim line above the prompt: what stift does here, always starting `stift · ` (band()).
//
// A package older than PACKAGE_MIN has a dev server without /@stift/next: the band says to update it (/stift) or to
// restart the dev server that still runs it. A Claude Code without mods (older than 2.1.287) never loads this file:
// the plugin's SessionStart hook (sessionstart.mjs) says to update Claude Code there.

import { NEXT, readNext, SESSION, TOKEN_HEADER } from '../messages.mjs'

const POLL_FAIL_MS = 3000
/** How long after an agent's `stift init` the first listening session still opens the page (welcome()). */
const FRESH_MS = 60 * 60_000
/** How long a comment the person interrupted (Esc) waits for their next message before it is given up. */
const INTERRUPTED_MS = 10 * 60_000
/**
 * The oldest npm package this plugin works with (its dev server has /@stift/next). /stift runs init from the package
 * of the plugin's own version, and init adds >=this to the app, not that version: a package manager that holds new
 * releases back for a day (pnpm 11 and later) then picks the newest it allows, a release of today needs no
 * exception, and updates reach every later release. Raise it only when the mod needs something newer.
 */
export const PACKAGE_MIN = '0.6.0'
let state = null // the band's text, or null for none
let loop = 0 // the current listening loop; a newer one ends the older at its next turn
let target = null // { api, token, url, project }
let sid = ''
let home = ''
let cwd = ''
let pending = null // the comment handed over, until its turn starts: { n: [numbers], text, line?, typed?, cancelled? }
let commentTurn = null // { turnId, n, typed } while a comment's turn runs; `typed`: a message of the person's may be part of it
let stopping = null // the turn a cancel stops ($.turn.abort): its end is the cancel's, not an Esc
let skipping = null // the turn of a comment cancelled before it started: it asks the model nothing (turn.step)
const ended = [] // the numbers of the last comments whose turn ended: a cancel of one is too late (cancel())
let unsent = [] // comments Claude Code dropped (after Esc, a Stop stands until the person types): tried again
let retrying = false
let settingUp = false
let interrupted = null // a comment's numbers whose turn the person interrupted: the next turn goes on with it
let restartAt = null // /stift updated the package, and the dev server the person runs still has the older one
let hidden = false // stift's UI is hidden on the page (the dev server says, messages.mjs PageState)
/** The mod's mark (modFile) in a session whose command hooks include the brief hook (brief.mjs). */
const BRIEF_HOOK = 'brief'
let hookless = false // this session's command hooks have no brief hook: each comment's prompt is its whole brief

/**
 * The band while this copy of the plugin runs without an install (mod.mjs find, `unkept`), in place of what it says
 * otherwise: the whole command fits 80 columns.
 */
const NOT_INSTALLED = 'not installed: claude plugin install stift@stift --scope user'
let unkept = false
/** The band's one line: `stift · <text>`, or nothing. Every line it shows comes through here. */
const band = ($, text) => {
  state = text ? `stift · ${unkept ? NOT_INSTALLED : text}` : null
  $.ui.invalidate('ui.render')
}
const debug = ($, text) => $.ui.log(`stift: ${text}`, { to: 'debug' })

/** Runs mod.mjs (Node) with `args`: its one JSON line, or null. */
async function node($, args, timeoutMs = 30_000) {
  try {
    const r = await $.process.run(['node', `${$.plugin.root}/mod.mjs`, ...args], { timeoutMs })
    return JSON.parse(r.stdout.trim().split('\n').at(-1) || 'null')
  } catch (err) {
    debug($, `mod.mjs ${args[0]} failed: ${String(err)}`)
    return null
  }
}

const turnFile = () => `${home}/.stift/turn-${sid}`
/** The brief of the comment handed over, for the plugin's UserPromptSubmit hook (brief.mjs), which empties it. */
const briefFile = () => `${home}/.stift/brief-${sid}`
/** The mod's mark (shared.mjs, modMark): this Claude Code runs mods. The SessionStart hook looks for it. */
const modFile = () => `${home}/.stift/sessions/mod-${sid}`

/**
 * Reports to the dev server what the session does (messages.mjs).
 * @param {import('../messages.mjs').SessionEvent} body
 * @returns {Promise<import('../messages.mjs').SessionAnswer>}
 */
async function post($, body) {
  if (!target) return {}
  try {
    const r = await $.http.fetch(`${target.api}${SESSION}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [TOKEN_HEADER]: target.token },
      body: JSON.stringify({ session: sid, ...body }),
    })
    return r.ok ? JSON.parse(r.text || '{}') : {}
  } catch {
    return {}
  }
}

/**
 * Finds the app and its dev server (starting one with `start`), then listens; says in the band what it found. While
 * it doesn't listen it looks again: every 10 s where the project uses stift (a dev server started or restarted later),
 * and after each turn anywhere (a turn may have set stift up).
 */
async function find($, start) {
  const f = await node($, ['find', cwd, ...(start ? ['--start'] : [])], 60_000)
  if (!f) return band($, null), null
  noticeAutoUpdate($, f)
  unkept = !!(f.stift && f.unkept)
  if (!f.stift) return band($, f.candidate ? 'type /stift to add it to this app' : null), f
  if (!f.api) {
    target = null
    loop += 1
    const mine = loop
    $.clock.after(10_000, () => void (mine === loop && find($, false)))
    // A dev server running a package older than this plugin needs. Restarted after an update, it has the new one.
    const updated = restartAt || (f.installed && !older(f.installed, PACKAGE_MIN))
    if (f.url) band($, updated ? `restart the dev server at ${f.url}: it still runs a stift older than ${PACKAGE_MIN}` : `the dev server at ${f.url} runs a stift older than ${PACKAGE_MIN}, which this plugin needs: type /stift to update it`)
    else band($, f.failed ? `the dev server didn't start (${f.failed}): ${f.cli} dev log` : 'no dev server runs')
    return f
  }
  restartAt = null
  target = { api: f.api, token: f.token, url: f.url, project: f.project }
  // Said before the band says it listens: from here on the dev server counts this session as listening, so a comment
  // the person sends after reading the band reaches it, even before the first poll arrives.
  hidden = (await post($, { kind: 'hello' })).hidden === true
  band($, listeningLine({}))
  loop += 1
  const mine = loop
  $.clock.after(0, () => void listen($, mine, 0))
  if (f.fresh && !settingUp) void welcome($, f)
  return f
}

/**
 * An agent's `stift init` set this app up (INSTALL.md), and the plugin listens to it now: it does what /stift does
 * after init, once, in the one session that settles the mark. The telemetry question in Claude Code's own dialog when
 * it was never answered, then the page, unless that setup is over an hour old.
 */
async function welcome($, f) {
  if (!(await node($, ['settle', f.app]))?.settled) return
  if (f.telemetry === null && !f.telemetryOff) await askTelemetry($, f)
  if (f.url && Date.now() - Date.parse(f.fresh) < FRESH_MS) await node($, ['open', f.url])
}

/** Whether version `a` is older than `b`, by major.minor.patch. */
function older(a, b) {
  const [x, y] = [a, b].map((v) => (/^(\d+)\.(\d+)\.(\d+)/.exec(v ?? '') ?? []).slice(1).map(Number))
  const i = x.findIndex((n, k) => n !== y[k])
  return i >= 0 && x[i] < y[i]
}

/** One long poll at a time; each ends with comments or after 20 s, and the next starts at once. */
async function listen($, mine, failures) {
  if (mine !== loop || !target) return
  let r
  try {
    // `cancel=1`: this mod stops a comment's turn when the page's ⌘Z cancels it (cancel()). A Claude Code without
    // $.turn.abort rejects the call, and the cancel is refused then. ($.turn can't be tested for: Claude Code loads no
    // mod that reads a `$` member other than at a call.)
    r = await $.http.fetch(`${target.api}${NEXT}?session=${encodeURIComponent(sid)}&dir=${encodeURIComponent(target.project)}&cancel=1`, {
      headers: { [TOKEN_HEADER]: target.token },
    })
  } catch {
    r = null
  }
  if (mine !== loop) return
  if (!r || r.status !== 200) {
    // The dev server stopped, or restarted with a new token: find it again, without starting one.
    band($, 'the dev server stopped')
    if (failures >= 2) return void $.clock.after(POLL_FAIL_MS * 2, () => void find($, false))
    return void $.clock.after(POLL_FAIL_MS, () => void listen($, mine, failures + 1))
  }
  const a = readNext(JSON.parse(r.text || '{}'))
  hidden = a.hidden
  if (!unsent.length && (failures || state !== `stift · ${listeningLine(a)}`)) band($, listeningLine(a))
  if (a.cancel !== undefined) void cancel($, a.cancel)
  // Not awaited: $.prompt.submit resolves only once the comment's turn starts, and a cancel from the page may come
  // meanwhile, on the next poll. The dev server hands nothing more until that turn ends.
  if (a.text) void hand($, { n: a.n, text: a.text, line: a.line })
  $.clock.after(0, () => void listen($, mine, 0))
}

const listeningLine = (a) =>
  a.other
    ? 'another session has stift'
    : interrupted
      ? `#${interrupted[0]} was interrupted: your next message goes on with it`
      : `${hidden ? 'hidden on the page · /stift:show brings it back' : 'listening'} · ${target?.url ?? ''}`.replace(/ · $/, '')
/** The band's line while listening, unless a comment waits. */
const listened = ($) => !unsent.length && band($, listeningLine({}))

/**
 * Hands a comment to the session as a turn of its own. Its prompt is the comment's line (NextAnswer `line`), and its
 * brief waits in the brief file for the plugin's UserPromptSubmit hook (brief.mjs), which gives it to Claude with that
 * prompt. The prompt is the brief itself without a line (an older dev server), in a session without that hook
 * (`hookless`), or when the file can't be written.
 * Claude Code drops a plugin's prompt while the person's Esc stands (until they send something): the comment is kept,
 * the page is told why it waits, and it is tried again every ten seconds and at the next turn's end; the band says what
 * it waits for.
 */
async function hand($, c) {
  pending = c
  const hook = !!c.line && !hookless && (await $.fs.write(briefFile(), JSON.stringify({ n: c.n[0], text: c.text })).then(() => true, () => false))
  c.briefed = !hook // the prompt carries the brief: nothing to check as its turn starts
  const sent = await $.prompt.submit({ text: hook ? c.line : c.text }).catch((err) => ({ drop: String(err) }))
  if (sent.drop === undefined) return void (target && listened($))
  debug($, `comment dropped: ${sent.drop}`)
  pending = null
  unsent.push(c)
  void post($, { kind: 'dropped' })
  band($, `${unsent.length > 1 ? `${unsent.length} comments wait` : 'a comment waits'}: Claude Code holds it after Esc until you send a message`)
  if (!retrying) (retrying = true), $.clock.after(10_000, () => void retry($))
}

function retry($) {
  retrying = false
  for (const c of unsent.splice(0)) void hand($, c)
}

/**
 * Tells Claude that comment `n` was cancelled, so no later turn goes on with it: a note it reads with its next request,
 * which starts no turn. `ran`: its turn had started, and stift put its files back.
 */
async function told($, n, ran) {
  const text = `stift: the user cancelled comment stift #${n} from the page${ran ? ', and stift put the files back as they were before it' : ''}. It is no longer asked for: don't make or continue that change, and don't mention it.`
  await $.session.append({ message: { type: 'user', content: [{ type: 'text', text }] } }).catch((err) => debug($, `cancel note: ${err}`))
}

/**
 * The page cancelled comment `n` (⌘Z), and nothing of it may run on: reported to the dev server, which then takes
 * what its turn changed back out of the files. Its turn running, it is stopped ($.turn.abort), that turn only, with its
 * tools and subagents; handed to Claude Code but not started yet, its turn is ended as it starts (`turn.start`);
 * dropped after Esc, it isn't tried again. Refused when a message the person sent Claude Code may be part of that turn:
 * stopping it would stop theirs.
 */
async function cancel($, n) {
  const has = (c) => !!c?.n.includes(n)
  const answer = (a) => post($, { kind: 'cancel', n, ...a })
  if (has(commentTurn) || has(pending)) {
    const c = has(commentTurn) ? commentTurn : pending
    if (c.typed) return answer({ ok: false, reason: 'typed' })
    // Claude Code holds its prompt: its turn ends before the model is asked anything (turn.start, turn.step).
    if (c === pending) return (pending.cancelled = true), await told($, n, false), answer({ ok: true, started: false })
    const { turnId } = c
    stopping = turnId
    try {
      await $.turn.abort({ turnId })
    } catch (err) {
      stopping = null
      debug($, `cancel #${n}: ${err}`)
      // A Claude Code from before turn.abort throws a TypeError: the same answer as an older plugin's, which says to
      // update. (Claude Code loads a mod only where `$` is spelled $.noun.event(…), so it can't be looked up first.)
      return answer({ ok: false, reason: err instanceof TypeError ? 'plugin' : 'refused' })
    }
    stopping = null
    if (commentTurn?.turnId === turnId) commentTurn = null
    await $.fs.write(turnFile(), '').catch(() => {})
    await told($, n, true)
    return answer({ ok: true, started: true })
  }
  const i = unsent.findIndex(has)
  if (i >= 0) return unsent.splice(i, 1), listened($), answer({ ok: true, started: false })
  // After Esc, the comment's turn ran and stopped; the person's next message no longer goes on with it.
  if (interrupted?.includes(n)) return (interrupted = null), listened($), await told($, n, true), answer({ ok: true, started: true })
  // Its turn ended, and its report may still be on its way: undo takes its change out instead.
  if (ended.includes(n)) return answer({ ok: false, reason: 'ended' })
  return answer({ ok: true })
}

export function register(on) {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    loop += 1 // a reload of the module starts over
    target = null
    commentTurn = null
    pending = null
    state = null
    sid = await $.session.id()
    home = (await $.env.get('HOME')) ?? (await $.env.get('USERPROFILE')) ?? ''
    // No comment's turn runs yet. A session that ended mid-turn without session.end (a crash, a closed terminal) left
    // its turn file, and `claude --resume` keeps the session's ID: the edit gate must not allow every edit there.
    if (await $.fs.read(turnFile()).catch(() => '')) await $.fs.write(turnFile(), '').catch(() => {})
    // For the SessionStart hook: this Claude Code runs mods, so it needn't tell the person to update it. The mark also
    // says which command hooks the session started with: a plugin update reloads this mod with the same session (it
    // starts here again) but keeps the command hooks it started with until /reload-plugins. A mark an older plugin
    // left has no brief hook behind it: comments go with their whole brief as the prompt (hand()).
    const mark = await $.fs.read(modFile()).catch(() => '')
    hookless = !!mark && mark !== BRIEF_HOOK
    if (!mark) await $.fs.write(modFile(), BRIEF_HOOK).catch(() => {})
    // The desktop app runs Claude Code as an SDK host, which tells the mod it isn't interactive; a person still types
    // there, so stift listens and offers /stift as in a terminal. Other SDK hosts and `claude -p` runs stay passive.
    if (!e.isInteractive && (await $.env.get('CLAUDE_CODE_ENTRYPOINT')) !== 'claude-desktop') return started
    cwd = e.cwd
    void noticeUpdate($)
    await $.command.register({ name: 'stift', description: 'Set stift up in this app: comment on the running page, this session makes each change' }).catch((err) => debug($, `register /stift: ${err}`))
    $.clock.after(0, () => void find($, true))
    return started
  })

  on('session.end', async ($, e, next) => {
    loop += 1
    // Said, not left to a timeout: a comment sent from now on waits for the next session, and the page says so.
    await post($, { kind: 'bye' })
    target = null
    if (sid) {
      await $.fs.write(turnFile(), '').catch(() => {})
      await node($, ['forget', sid], 5000)
    }
    return next(e)
  })

  on('command.run', { command: 'stift' }, async ($) => setup($))
  on('command.run', { command: 'stift:hide' }, async ($) => hideShow($, 'hide'))
  on('command.run', { command: 'stift:show' }, async ($) => hideShow($, 'show'))

  on('turn.start', async ($, e, next) => {
    const main = e.agentId === undefined && !!target
    const c = main && pending && (pending.n.length === 0 || e.text.includes(`stift #${pending.n[0]}`)) ? pending : null
    if (c && !c.cancelled && !c.briefed) await brief($, c)
    const out = await next(e)
    if (!main) return out
    if (c && c === pending) {
      pending = null
      // Cancelled on the page while Claude Code held it: its turn asks the model nothing (turn.step) and ends.
      if (c.cancelled) return (skipping = e.turnId), out
      await own($, e.turnId, c.n, c.typed)
    } else if (interrupted) {
      // The person's message after Esc during a comment: Claude Code goes on with the comment, so this turn is its,
      // and theirs too: the page can't cancel it.
      const n = interrupted
      interrupted = null
      await own($, e.turnId, n, true)
      listened($)
    } else void post($, { kind: 'turn', comment: false, turn: e.turnId, prompt: e.text.slice(0, 8000) })
    return out
  })

  // The turn of a comment cancelled before it started: no request goes to the model, and the turn ends with no answer.
  on('turn.step', async function* ($, e, next) {
    if (e.agentId === undefined && e.turnId === skipping) return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage: null }
    return yield* next(e)
  })

  on('tool.call', async ($, e, next) => {
    if (!target) return next(e)
    const { tool, tool_use_id: id, agentId, ...input } = e
    const comment = !!commentTurn
    // Main loop only for the tab; a comment's turn counts its subagents' edits too.
    if (agentId !== undefined && !comment) return next(e)
    const pre = { kind: 'tool', phase: 'pre', tool, id, input, comment }
    if (comment) {
      const r = await post($, pre)
      if (typeof r.deny === 'string') return { deny: r.deny }
    } else void post($, pre)
    const out = await next(e)
    const res = out?.result && typeof out.result === 'object' ? out.result : {}
    const response = { stdout: res.stdout, stderr: res.stderr, mode: res.mode, numLines: res.numLines, numFiles: res.numFiles }
    const failed = out?.deny !== undefined || out?.isError === true
    void post($, { kind: 'tool', phase: 'post', tool, id, input, comment, failed, response })
    return out
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (e.agentId !== undefined) return done
    if (skipping === e.turnId) skipping = null
    if (commentTurn && commentTurn.turnId === e.turnId) {
      const { n } = commentTurn
      commentTurn = null
      const finished = stopping !== e.turnId && e.reason !== 'aborted'
      // Before any await: a cancel heard meanwhile finds it ended, so the page's ⌘Z undoes its change instead.
      if (finished) ended.push(...n), ended.splice(0, ended.length - 20)
      await $.fs.write(turnFile(), '').catch(() => {})
      // Stopped by the page's cancel, which reports it (cancel()).
      if (stopping === e.turnId) stopping = null
      else if (e.reason === 'aborted') {
        // Esc: the comment isn't over. The person's next message goes on with it, in a turn that is the comment's.
        interrupted = n
        void post($, { kind: 'end', comment: true, turn: e.turnId, interrupted: true })
        band($, listeningLine({}))
        // Not forever: the comments sent meanwhile wait behind it. Given up, what it changed stays (undo has it).
        $.clock.after(INTERRUPTED_MS, () => {
          if (interrupted !== n) return
          interrupted = null
          ended.push(...n), ended.splice(0, ended.length - 20)
          void post($, { kind: 'end', comment: true, turn: e.turnId, stale: true })
          listened($)
        })
      } else void post($, { kind: 'end', comment: true, turn: e.turnId, failed: e.reason === 'error', last: e.answer?.slice(-4000) })
    } else if (target) void post($, { kind: 'end', comment: false, turn: e.turnId })
    if (unsent.length) $.clock.after(0, () => retry($))
    // Not listening: this turn may have set stift up, or started the dev server.
    if (!target && state && !settingUp) $.clock.after(0, () => void find($, false))
    return done
  })

  // A message the person (or another plugin) sends while a comment waits in Claude Code or its turn runs may become
  // part of that turn: the page's cancel then can't stop the turn without stopping theirs (cancel()). The mod's own
  // prompts don't come through its own hook.
  on('prompt.submit', async ($, e, next) => {
    for (const c of [pending, commentTurn]) if (c) c.typed = true
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (!state || e.props?.hasSurvey) return next(e)
    const { Text } = $.ui.resolve(e)
    return Text({ dimColor: true, children: state })
  })
}

/**
 * Makes the turn `turnId` the work on comments `n`: the edit gate allows its edits, the dev server records them.
 * `typed`: a message of the person's may be part of the turn.
 */
async function own($, turnId, n, typed = false) {
  commentTurn = { turnId, n, typed }
  await $.fs.write(turnFile(), JSON.stringify({ dir: target.project, n })).catch(() => {})
  void post($, { kind: 'turn', comment: true, turn: turnId })
}

/**
 * The comment `c` was submitted as its line alone, and its turn starts: the plugin's UserPromptSubmit hook (brief.mjs)
 * has handed Claude the brief and emptied the brief file. A brief still there means the hook didn't run, though the
 * mod's mark said it would (session.start): Claude then reads the brief as a message ($.session.append, which starts no
 * turn) with this turn's next request, and the session's later comments go with their whole brief as the prompt.
 */
async function brief($, c) {
  const left = await $.fs.read(briefFile()).catch(() => '')
  if (!left) return
  hookless = true
  await $.fs.write(briefFile(), '').catch(() => {})
  debug($, `#${c.n[0]}: the brief hook didn't run, so the brief goes as a message`)
  await $.session.append({ message: { type: 'user', content: [{ type: 'text', text: c.text }] } }).catch((err) => debug($, `brief: ${err}`))
}

/** The plugin updated itself since the last session: said once. */
async function noticeUpdate($) {
  try {
    const { version } = JSON.parse(await $.fs.read(`${$.plugin.root}/.claude-plugin/plugin.json`))
    const was = await $.store.get('version')
    if (was !== version) await $.store.set('version', version)
    if (was && was !== version) await $.ui.toast(`stift updated to ${version}`)
  } catch (err) {
    debug($, `update notice: ${err}`)
  }
}

/**
 * Claude Code drops `autoUpdate` from the stift marketplace's entry in the user's settings when a command declares the
 * marketplace again (`claude plugin install … --marketplace`, `claude plugin marketplace add`). The person had it on,
 * and nothing they did turned it off: they are told once, with where to turn it back on.
 */
async function noticeAutoUpdate($, f) {
  try {
    if (f.autoUpdate === undefined) return
    const was = await $.store.get('autoUpdate')
    if (was !== f.autoUpdate) await $.store.set('autoUpdate', f.autoUpdate)
    if (was === true && f.autoUpdate === null) await $.ui.toast("stift: auto-update for its marketplace went off. Turn it on again in /plugin, Marketplaces, stift.", { timeoutMs: 12_000 })
  } catch (err) {
    debug($, `auto-update notice: ${err}`)
  }
}

/** /stift:hide and /stift:show: the switch for the app (mod.mjs), which a running dev server hears at once. A command's answer, shown to the person alone. */
async function hideShow($, verb) {
  cwd ||= await $.session.cwd()
  const r = await node($, [verb, cwd])
  if (!r) return { text: `couldn't ${verb} stift in this app`, isTextDisplayOnly: true }
  if (r.stift === false) return { text: "stift isn't set up in this project: /stift adds it.", isTextDisplayOnly: true }
  if (r.older) return { text: r.said, isTextDisplayOnly: true }
  hidden = verb === 'hide'
  if (target) listened($)
  return { text: r.said, isTextDisplayOnly: true }
}

/** /stift: `stift init` in the project, the telemetry question beside it, then the page. A command's answer, shown to the person alone. */
async function setup($) {
  if (settingUp) return { text: 'stift is being set up already.', isTextDisplayOnly: true }
  settingUp = true
  try {
    cwd ||= await $.session.cwd()
    const f = await node($, ['find', cwd])
    // Asked while the install runs: the person's own answer, never Claude's.
    const asked = f && f.telemetry === null && !f.telemetryOff ? askTelemetry($, f) : Promise.resolve()
    // init runs from the package of this plugin's own version, never a range: npx would take a range from the app's
    // own node_modules, whose older init doesn't print the RESULT line this plugin reads. init then adds >=PACKAGE_MIN.
    const { version } = JSON.parse(await $.fs.read(`${$.plugin.root}/.claude-plugin/plugin.json`))
    const spec = (await $.env.get('STIFT_PACKAGE')) || `@taste-agency/stift@${version}`
    band($, 'setting up…')
    const lines = []
    const run = $.process.spawn({ argv: ['npx', '-y', '--package', spec, 'stift', 'init', '--min', PACKAGE_MIN], cwd, env: { npm_config_yes: 'true', FORCE_COLOR: '0', STIFT_FROM_PLUGIN: '1' } })
    let buf = ''
    for await (const chunk of run) {
      buf += chunk.text
      for (let nl; (nl = buf.indexOf('\n')) >= 0; buf = buf.slice(nl + 1)) {
        const line = buf.slice(0, nl).trim()
        if (!line) continue
        lines.push(line)
        if (/…$/.test(line)) band($, `${line[0].toLowerCase()}${line.slice(1)}`)
      }
    }
    if (buf.trim()) lines.push(buf.trim())
    const { code } = await run.result
    await asked
    const r = result(lines)
    if (code === 1 || code === null || !r) {
      await find($, false)
      const said = lines.filter((l) => !/…$/.test(l) && !/^RESULT /.test(l) && !/^npm (warn|notice)/i.test(l))
      return { text: `couldn't set stift up in this app:\n${said.slice(-10).join('\n')}`, isTextDisplayOnly: true }
    }
    restartAt = r.restart
    const found = await find($, !r.restart)
    // An agent's earlier init left its mark: this /stift asked and opens the page itself.
    if (found?.fresh) await node($, ['settle', found.app])
    const url = r.url ?? found?.url
    if (url && !r.restart) await node($, ['open', url])
    // What was stored, not what the dialog returned: a dismissed dialog ("Chat about this") stored nothing.
    const now = found ?? f
    const tele = !now || now.telemetryOff ? null : now.telemetry === null ? 'Telemetry: not answered, so nothing is sent. `npx stift telemetry` in a terminal answers it.' : `Telemetry: ${TELEMETRY_WORDS[now.telemetry] ?? now.telemetry}. \`npx stift telemetry\` changes it.`
    const head = r.restart
      ? `restart the dev server at ${r.restart} so it loads the new stift. Comments still reach this session until then, and it picks up the restart by itself.`
      : url
        ? `ready at ${url} · press C on the page to comment · this session makes the changes`
        : 'set up. Start the dev server as you do, and stift is on its page.'
    const text = [head, ...r.notes, tele].filter(Boolean).join('\n')
    if (code === 2 && r.todo.length) {
      // The one step left for an agent: a config stift couldn't edit itself.
      $.clock.after(0, () => void $.prompt.submit({ text: `stift's setup (stift init) left this to do in this project:\n${r.todo.join('\n')}\nDo it, then say in one line that stift is ready.` }))
    }
    return { text, isTextDisplayOnly: true }
  } catch (err) {
    return { text: `couldn't set stift up in this app: ${String(err)}`, isTextDisplayOnly: true }
  } finally {
    settingUp = false
  }
}

const TELEMETRY_WORDS = { no: 'nothing is sent', usage: 'usage only', content: 'usage and comment text' }

/** `stift init`'s RESULT line: { url, restart, notes, todo }, or null when it printed none. */
function result(lines) {
  try {
    const r = JSON.parse(lines.findLast((l) => l.startsWith('RESULT '))?.slice(7) ?? 'null')
    return r && typeof r === 'object' ? { url: r.url ?? null, restart: r.restart ?? null, notes: Array.isArray(r.notes) ? r.notes : [], todo: Array.isArray(r.todo) ? r.todo : [] } : null
  } catch {
    return null
  }
}

/**
 * The telemetry question in Claude Code's own dialog, as `stift telemetry` asks it (QUESTION and ANSWERS in
 * telemetry.mjs, through mod.mjs find), and stored as it stores it. Anything but one of the answers stores nothing.
 */
async function askTelemetry($, f) {
  const picked = await $.ui.ask(f.question, { options: Object.values(f.answers), header: 'stift' }).catch(() => null)
  const level = Object.keys(f.answers).find((k) => f.answers[k] === picked)
  if (level) await node($, ['telemetry', level])
}
