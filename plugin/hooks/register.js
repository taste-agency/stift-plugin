// stift's plugin as a Claude Code mod (Claude Code 2.1.287 and later; hooks.json lists it under "modules"). It runs
// inside Claude Code, so it needs no restart: installed in a running session, it listens at once.
//
//   session.start   finds the app (mod.mjs find, in Node), starts its dev server when none runs, and long-polls the
//                   dev server for comments (GET /@stift/next). The dev server is the bridge: it writes each comment's
//                   prompt text, so the wording and the rules update with the npm package, not with this plugin.
//   a comment       becomes a turn of its own ($.prompt.submit). While that turn runs, ~/.stift/turn-<session> says so,
//                   and the plugin's PreToolUse hook (allow.mjs) allows its edits inside the project, no others.
//   tool.call       tells the dev server what the session does (the page's tab, undo), and refuses the shell commands
//                   the dev server refuses during a comment's turn (git writes, formatters, the dev server).
//   turn.complete   tells the dev server the turn ended, and hands over a comment Claude Code dropped (Esc).
//   /stift          sets stift up in this project with code, not a model turn: `stift init` (package, config, dev
//                   server) while Claude Code's own dialog asks the one question, telemetry. Then the page opens.
//   the band        a dim line above the prompt: what stift does here.
//
// With an older package (its dev server has no /@stift/next), the mod stays quiet and the plugin's older hooks and
// MCP bridge listen, as before.

const POLL_FAIL_MS = 3000
let state = null // the band's text, or null for none
let loop = 0 // the current listening loop; a newer one ends the older at its next turn
let target = null // { api, token, url, project }
let sid = ''
let home = ''
let cwd = ''
let pending = null // the comment handed over, until its turn starts: { n: [numbers], text }
let commentTurn = null // { turnId, n } while a comment's turn runs
let unsent = [] // comments Claude Code dropped (after Esc, a Stop stands until the person types): tried again
let retrying = false
let settingUp = false

const band = ($, text) => {
  state = text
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
const modFile = () => `${home}/.stift/sessions/mod-${sid}`

async function post($, body) {
  if (!target) return {}
  try {
    const r = await $.http.fetch(`${target.api}/@stift/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-stift-token': target.token },
      body: JSON.stringify({ session: sid, ...body }),
    })
    return r.ok ? JSON.parse(r.text || '{}') : {}
  } catch {
    return {}
  }
}

/** Finds the app and its dev server (starting one with `start`), then listens; says in the band what it found. */
async function find($, start) {
  const f = await node($, ['find', cwd, ...(start ? ['--start'] : [])], 60_000)
  if (!f) return band($, null)
  if (!f.stift) return band($, f.candidate ? 'stift · type /stift to add it to this app' : null)
  if (!f.api) {
    // No dev server running, or one from a package older than 0.6: the old hooks listen there. Looked for again in a
    // while, so a dev server the person starts or updates is heard in this session.
    target = null
    loop += 1
    const mine = loop
    $.clock.after(10_000, () => void (mine === loop && find($, false)))
    if (f.url) return band($, 'stift is older here: run /stift to update it')
    return band($, f.failed ? `stift · the dev server didn't start (${f.failed}): ${f.cli} dev log` : 'stift · no dev server runs')
  }
  target = { api: f.api, token: f.token, url: f.url, project: f.project }
  band($, listeningLine({}))
  await $.fs.write(modFile(), '1').catch(() => {})
  loop += 1
  const mine = loop
  $.clock.after(0, () => void listen($, mine, 0))
  return f
}

/** One long poll at a time; each ends with comments or after 20 s, and the next starts at once. */
async function listen($, mine, failures) {
  if (mine !== loop || !target) return
  let r
  try {
    r = await $.http.fetch(`${target.api}/@stift/next?session=${encodeURIComponent(sid)}&dir=${encodeURIComponent(target.project)}`, {
      headers: { 'x-stift-token': target.token },
    })
  } catch {
    r = null
  }
  if (mine !== loop) return
  if (!r || r.status !== 200) {
    // The dev server stopped, or restarted with a new token: find it again, without starting one.
    band($, 'stift · the dev server stopped')
    if (failures >= 2) return void $.clock.after(POLL_FAIL_MS * 2, () => void find($, false))
    return void $.clock.after(POLL_FAIL_MS, () => void listen($, mine, failures + 1))
  }
  const a = JSON.parse(r.text || '{}')
  if (failures || state !== listeningLine(a)) band($, listeningLine(a))
  if (typeof a.text === 'string' && a.text) await hand($, { n: a.n ?? [], text: a.text })
  $.clock.after(0, () => void listen($, mine, 0))
}

const listeningLine = (a) => (a.other ? 'stift · another session has stift' : `stift · listening · ${target?.url ?? ''}`.replace(/ · $/, ''))

/**
 * Hands a comment's prompt to the session as a turn of its own. Claude Code drops a plugin's prompt while the person's
 * Esc stands (until they send something): the comment is kept, the page is told why it waits, and it is tried again
 * every ten seconds and at the next turn's end; the band says what it waits for.
 */
async function hand($, c) {
  pending = c
  const sent = await $.prompt.submit({ text: c.text }).catch((err) => ({ drop: String(err) }))
  if (sent.drop === undefined) return void (target && !unsent.length && state !== listeningLine({}) && band($, listeningLine({})))
  debug($, `comment dropped: ${sent.drop}`)
  pending = null
  unsent.push(c)
  void post($, { kind: 'dropped' })
  band($, `stift · ${unsent.length > 1 ? `${unsent.length} comments wait` : 'a comment waits'}: send any message to go on`)
  if (!retrying) (retrying = true), $.clock.after(10_000, () => void retry($))
}

function retry($) {
  retrying = false
  for (const c of unsent.splice(0)) void hand($, c)
}

export function register(on) {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    loop += 1 // a reload of the module starts over
    target = null
    commentTurn = null
    pending = null
    state = null
    if (!e.isInteractive) return started
    sid = await $.session.id()
    cwd = e.cwd
    home = (await $.env.get('HOME')) ?? (await $.env.get('USERPROFILE')) ?? ''
    await $.command.register({ name: 'stift', description: 'Set stift up in this app: comment on the running page, this session makes each change' }).catch((err) => debug($, `register /stift: ${err}`))
    $.clock.after(0, () => void find($, true))
    return started
  })

  on('session.end', async ($, e, next) => {
    loop += 1
    if (sid) {
      await $.fs.write(modFile(), '').catch(() => {})
      await $.fs.write(turnFile(), '').catch(() => {})
      await node($, ['forget', sid], 5000)
    }
    return next(e)
  })

  on('command.run', { command: 'stift' }, async ($) => setup($))

  on('turn.start', async ($, e, next) => {
    const out = await next(e)
    if (e.agentId !== undefined || !target) return out
    const c = pending
    if (c && (c.n.length === 0 || e.text.includes(`stift #${c.n[0]}`))) {
      pending = null
      commentTurn = { turnId: e.turnId, n: c.n }
      await $.fs.write(turnFile(), JSON.stringify({ dir: target.project, n: c.n })).catch(() => {})
      void post($, { kind: 'turn', comment: true, turn: e.turnId })
    } else void post($, { kind: 'turn', comment: false, turn: e.turnId, prompt: e.text.slice(0, 8000) })
    return out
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
    void post($, { kind: 'tool', phase: 'post', tool, id, input, comment, failed, response, original: 'originalFile' in res ? res.originalFile : undefined })
    return out
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (e.agentId !== undefined) return done
    if (commentTurn && commentTurn.turnId === e.turnId) {
      commentTurn = null
      await $.fs.write(turnFile(), '').catch(() => {})
      const failure = e.reason === 'aborted' ? 'aborted' : e.reason === 'error' ? 'server_error' : undefined
      void post($, { kind: 'end', comment: true, turn: e.turnId, failure })
    } else if (target) void post($, { kind: 'end', comment: false, turn: e.turnId })
    if (unsent.length) $.clock.after(0, () => retry($))
    return done
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (!state || e.props?.hasSurvey) return next(e)
    const { Text } = $.ui.resolve(e)
    return Text({ dimColor: true, children: state })
  })
}

/** /stift: `stift init` in the project, the telemetry question beside it, then the page. A command's answer, shown to the person alone. */
async function setup($) {
  if (settingUp) return { text: 'stift is being set up already.', isTextDisplayOnly: true }
  settingUp = true
  try {
    cwd ||= await $.session.cwd()
    const f = await node($, ['find', cwd])
    // Asked while the install runs: the person's own answer, never Claude's.
    const asked = f && f.telemetry === null && !f.telemetryOff ? askTelemetry($) : Promise.resolve(null)
    const { version } = JSON.parse(await $.fs.read(`${$.plugin.root}/.claude-plugin/plugin.json`))
    const spec = (await $.env.get('STIFT_PACKAGE')) || `@taste-agency/stift@^${version}`
    band($, 'stift · setting up…')
    const lines = []
    const run = $.process.spawn({ argv: ['npx', '-y', '--package', spec, 'stift', 'init'], cwd, env: { npm_config_yes: 'true', FORCE_COLOR: '0' } })
    let buf = ''
    for await (const chunk of run) {
      buf += chunk.text
      for (let nl; (nl = buf.indexOf('\n')) >= 0; buf = buf.slice(nl + 1)) {
        const line = buf.slice(0, nl).trim()
        if (!line) continue
        lines.push(line)
        if (/…$/.test(line)) band($, `stift · ${line[0].toLowerCase()}${line.slice(1)}`)
      }
    }
    if (buf.trim()) lines.push(buf.trim())
    const { code } = await run.result
    const answered = await asked
    const ready = lines.find((l) => l.startsWith('READY '))?.slice(6)
    const said = lines.filter((l) => !/…$/.test(l) && !l.startsWith('READY ') && !/^npm (warn|notice)/i.test(l))
    if (code === 1 || code === null) {
      await find($, false)
      return { text: `stift couldn't set up this app:\n${said.slice(-10).join('\n')}`, isTextDisplayOnly: true }
    }
    const found = await find($, true)
    const url = ready ?? found?.url
    if (url) await node($, ['open', url])
    const tele = answered ? `Telemetry: ${answered}. \`stift telemetry\` changes it.` : null
    const head = url ? `stift is ready: ${url} · press C on the page to comment · this session makes the changes` : 'stift is set up. Start the dev server as you do, and stift is on its page.'
    const text = [head, ...said.filter((l) => !/^(TODO|LEFT)/.test(l) && !/^Added stift|has stift already|^Added @/.test(l)), tele].filter(Boolean).join('\n')
    const todo = said.filter((l) => /^(TODO|LEFT)/.test(l))
    if (code === 2 && todo.length) {
      // The one step left for an agent: a config stift couldn't edit itself.
      $.clock.after(0, () => void $.prompt.submit({ text: `stift's setup (stift init) left this to do in this project:\n${todo.join('\n')}\nDo it, then say in one line that stift is ready.` }))
    }
    return { text, isTextDisplayOnly: true }
  } catch (err) {
    return { text: `stift couldn't set up this app: ${String(err)}`, isTextDisplayOnly: true }
  } finally {
    settingUp = false
  }
}

/** The telemetry question, in Claude Code's own dialog; stores the answer. Its words for the ready text, or null when dismissed. */
async function askTelemetry($) {
  const yes = 'Usage only'
  const no = 'Nothing'
  const answer = await $.ui
    .ask('Share usage with the stift team (PostHog EU)? Sessions, comments, the HTML tags and file types they touch, your OS and Node version; never your code or your comments\' text. They may use it to improve stift and to train AI models. Details: https://getstift.vercel.app/telemetry.md', {
      options: [yes, no],
      header: 'stift',
    })
    .catch(() => null)
  if (answer !== yes && answer !== no) return null
  await node($, ['telemetry', answer === yes ? 'usage' : 'no'])
  return answer === yes ? 'usage only' : 'nothing is sent'
}
