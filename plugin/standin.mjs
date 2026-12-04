#!/usr/bin/env node
// `stift start`: listening in a Claude Code session that hasn't loaded the stift plugin, because setup installed the
// plugin during it (INSTALL.md). The session runs it with its Bash tool, so its environment names the session
// (CLAUDE_CODE_SESSION_ID, CLAUDE_PID). It starts the bridge in a process of its own that belongs to that session, and
// writes the plugin's hooks (hooks/hooks.json, bar SessionStart) into the project's .claude/settings.local.json,
// pointing at this package's listen.mjs and tagged with the session, so they act for it alone. Claude Code applies
// that file while it runs: a temporary ConfigChange hook says when it has, and only then does `stift start` return,
// so the turn that ran it ends with the Stop hook that waits for comments.
//
// The bridge and its hooks go when the session's Claude Code process ends, when another bridge takes the project over
// (the plugin's, after /reload-plugins or in a newer session), or on `stift remove`. Later sessions have the plugin.
//
//   node standin.mjs run <project> <session> <pid>    the bridge itself, started by `stift start`

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DIR, findBridge, INSTRUCTIONS, projectFile, sessionMark } from './shared.mjs'

const self = fileURLToPath(import.meta.url)
const here = path.dirname(self)
/** The last arg of a stand-in's hook: `--stift-session=<session>,<pid>`. listen.mjs reads it. */
export const FLAG = '--stift-session='
/** Written by the stand-in's ConfigChange hook (listen.mjs ready): Claude Code applied the hooks. */
export const readyFile = (pid) => path.join(DIR, 'sessions', `ready-${pid}`)
const logFile = (project) => projectFile(project, 'standin')
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms))

function alive(pid) {
  try {
    return process.kill(pid, 0)
  } catch (e) {
    return e.code === 'EPERM'
  }
}

/** The plugin's hooks for the session, as settings hooks; with `ready`, also the ConfigChange hook (`ready` changes the file each try). */
function hooksFor(session, pid, ready) {
  const { hooks } = JSON.parse(fs.readFileSync(path.join(here, 'hooks', 'hooks.json'), 'utf8'))
  const tag = `${FLAG}${session},${pid}`
  const entry = (e) => ({ ...e, hooks: e.hooks.map((h) => ({ ...h, args: [...h.args.map((a) => a.replace('${CLAUDE_PLUGIN_ROOT}', here)), tag] })) })
  const out = Object.fromEntries(Object.entries(hooks).filter(([event]) => event !== 'SessionStart').map(([event, entries]) => [event, entries.map(entry)]))
  if (ready !== undefined) out.ConfigChange = [{ hooks: [{ type: 'command', command: 'node', args: [path.join(here, 'listen.mjs'), 'ready', String(ready), tag], timeout: 5 }] }]
  return out
}

/** The Claude Code process a settings hook of `stift start` is for; null for any other hook. */
const hookPid = (h) => {
  const tag = Array.isArray(h?.args) && h.args.at(-1)
  return typeof tag === 'string' && tag.startsWith(FLAG) ? Number(tag.split(',').at(-1)) : null
}

/**
 * Puts the stand-in's hooks for the Claude Code process `pid` into the project's .claude/settings.local.json (`on`), or
 * takes them out; `pid` null takes out every session's. Hooks of Claude Code processes that ended go too, and everything
 * else in the file stays. Says whether the file changed. Throws when the file isn't valid JSON.
 */
export function setHooks(project, { session, pid }, on, ready) {
  const file = path.join(project, '.claude', 'settings.local.json')
  let settings = {}
  try {
    settings = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (e) {
    if (e.code !== 'ENOENT') throw new Error(`${file} isn't valid JSON`)
    if (!on) return false
  }
  const before = JSON.stringify(settings)
  const hooks = { ...settings.hooks }
  const keep = (p) => p === null || (pid !== null && p !== pid && alive(p))
  for (const event of Object.keys(hooks)) {
    if (!Array.isArray(hooks[event])) continue
    hooks[event] = hooks[event]
      .map((g) => (Array.isArray(g?.hooks) ? { ...g, hooks: g.hooks.filter((h) => keep(hookPid(h))) } : g))
      .filter((g) => !Array.isArray(g?.hooks) || g.hooks.length)
    if (!hooks[event].length) delete hooks[event]
  }
  if (on) for (const [event, groups] of Object.entries(hooksFor(session, pid, ready))) (hooks[event] ??= []).push(...groups)
  if (Object.keys(hooks).length) settings.hooks = hooks
  else delete settings.hooks
  if (JSON.stringify(settings) === before) return false
  fs.mkdirSync(path.dirname(file), { recursive: true })
  if (Object.keys(settings).length) {
    // Whole or not at all: several hooks may prune at once, and Claude Code reads the file meanwhile.
    const tmp = `${file}.${process.pid}.tmp`
    fs.writeFileSync(tmp, `${JSON.stringify(settings, null, 2)}\n`)
    fs.renameSync(tmp, file)
  } else fs.rmSync(file, { force: true }) // only stift's hooks were in it
  return true
}

/**
 * A stand-in hook of a Claude Code process that ended without taking its hooks out (the stand-in was killed, the
 * computer restarted): the first hook another session runs takes them out, so they don't run in every session.
 */
export function prune(project, pid) {
  if (alive(pid)) return
  try {
    setHooks(project, { pid }, false)
  } catch {}
}

/** `stift start` in the project `project`. Returns the exit code. */
export async function start(project) {
  const session = process.env.CLAUDE_CODE_SESSION_ID
  const pid = Number(process.env.CLAUDE_PID)
  if (!session || !pid) {
    console.error('stift start listens in the Claude Code session that runs it: Claude runs it with its Bash tool. Elsewhere, open Claude Code in this project: it listens by itself.')
    return 1
  }
  const owner = { session, pid }
  if (fs.existsSync(sessionMark(owner))) {
    console.log('This session listens already: the stift plugin is loaded here.')
    return 0
  }
  if (findBridge(project)?.standIn !== session) {
    const out = fs.openSync(logFile(project), 'w')
    // Its own process group, so it outlives this command; it ends with the Claude Code process (run).
    spawn(process.execPath, [self, 'run', project, session, String(pid)], { detached: true, stdio: ['ignore', out, out], windowsHide: true }).unref()
    fs.closeSync(out)
    for (let i = 0; i < 100 && findBridge(project)?.standIn !== session; i++) await sleep(100)
    if (findBridge(project)?.standIn !== session) {
      console.error(`stift couldn't start listening.\n${fs.readFileSync(logFile(project), 'utf8').trim()}`)
      return 1
    }
  }
  // Claude Code applies settings a moment after they change. Until it does, the turn that ran this could end without
  // the Stop hook that waits for comments: wait until the ConfigChange hook, there only once the hooks are, says so.
  const ready = readyFile(pid)
  fs.rmSync(ready, { force: true })
  let applied = false
  try {
    setHooks(project, owner, true, 0)
    for (let i = 1; i <= 30 && !(applied = fs.existsSync(ready)); i++) {
      await sleep(500)
      if (i % 6 === 0 && !fs.existsSync(ready)) setHooks(project, owner, true, i / 6) // a missed change: change the file again
    }
    setHooks(project, owner, true)
  } catch (e) {
    const b = findBridge(project)
    if (b?.standIn === session) process.kill(b.pid, 'SIGTERM')
    console.error(`stift couldn't start listening: ${e.message}.`)
    return 1
  }
  fs.rmSync(ready, { force: true })
  console.log(`stift listens in this session now: comments from the page reach it from the end of this turn on, with no restart.\n\n${INSTRUCTIONS}`)
  if (!applied) console.log(`\nClaude Code hasn't confirmed that it applied stift's hooks in ${path.join(project, '.claude', 'settings.local.json')}. If a comment doesn't arrive, tell the person to send any message here.`)
  return 0
}

/** `stift remove`'s step: ends a stand-in and takes every stand-in hook out. Says whether there was one. */
export function standDown(project) {
  const b = findBridge(project)
  if (b?.standIn)
    try {
      process.kill(b.pid, 'SIGTERM')
    } catch {}
  let hooked = false
  try {
    hooked = setHooks(project, { pid: null }, false)
  } catch {}
  fs.rmSync(logFile(project), { force: true })
  return hooked || !!b?.standIn
}

/** The stand-in itself: the bridge, for as long as the session runs and no other bridge takes the project over. */
async function run(project, session, pid) {
  const { Bridge } = await import('./bridge.mjs')
  const { bridgeFile } = await import('./shared.mjs')
  const bridge = new Bridge(project, { session, pid }, { standIn: true })
  await bridge.start()
  const mine = () => {
    try {
      return JSON.parse(fs.readFileSync(bridgeFile(bridge.dir), 'utf8')).token === bridge.token
    } catch {
      return false
    }
  }
  let ended = false
  const end = async () => {
    if (ended) return
    ended = true
    clearInterval(timer)
    try {
      setHooks(project, { session, pid }, false)
    } catch {}
    fs.rmSync(readyFile(pid), { force: true })
    bridge.stop()
    await bridge.telemetry.end()
    process.exit(0)
  }
  const timer = setInterval(() => (alive(pid) && mine()) || end(), 2000)
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, end)
}

const [, main, cmd, project, session, pid] = process.argv
if (cmd === 'run' && main && fs.realpathSync(main) === fs.realpathSync(self)) await run(project, session, Number(pid))
