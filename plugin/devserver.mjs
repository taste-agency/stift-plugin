// The app's dev server, started with Claude Code: on any day after setup, opening a session in the project brings
// the page up too.
//
//   marker   each dev server with stift (vite.mjs, next.mjs) writes ~/.stift/<hash>.dev, { pid, url, root, version, hides }
//            (`hides`: it hears /stift:hide and /stift:show, switchHidden), once it
//            listens, however it was started, and takes it out when it closes. A live one means "it runs, there".
//            It also has `api` and `token`: where the plugin's mod polls for comments (dev.mjs, modRoute), and the
//            secret it sends (messages.mjs, Marker). The file is the user's alone (0600).
//   start    the plugin's SessionStart hook on startup and resume (sessionstart.mjs), and the mod as its session
//            starts (mod.mjs find --start): with no live marker for the app, it runs the app's `dev` script with the
//            package manager its lockfile names, detached, its output in ~/.stift/<hash>.log; the hook tells the
//            person (systemMessage) and Claude (additionalContext) where it runs. The server outlives the session, as
//            a `pnpm dev` in a terminal would. STIFT_DEV=0 turns this off.
//   stift dev stop, stift dev log (cli.mjs): stop a dev server the hook started; show its output.

import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { appDirs, appOf, DIR, listsStift, PACKAGE, projectFile, real, writeHidden } from './shared.mjs'

const markerFile = (root) => projectFile(root, 'dev')
/** The hook's own record of a start, { pid, pm }: the lock against two sessions starting one app at once, and what `stop` stops. */
const startFile = (app) => projectFile(app, 'devstart')
export const logFile = (app) => projectFile(app, 'log')

const read = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}
const alive = (pid) => {
  try {
    return process.kill(pid, 0), true
  } catch (e) {
    return e.code === 'EPERM'
  }
}
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms))

/** The package this dev server loaded: in its marker, so `stift init` knows whether an update needs a restart. */
const VERSION = read(new URL('./package.json', import.meta.url))?.version

/** Called by the dev server once it listens at `url`: writes its marker, with `extra` ({ api, token }). Returns what takes it out again. */
export function serving(root, url, extra = {}) {
  const file = markerFile(root)
  const gone = () => {
    if (read(file)?.pid === process.pid) fs.rmSync(file, { force: true })
  }
  try {
    fs.mkdirSync(DIR, { recursive: true, mode: 0o700 })
    fs.writeFileSync(file, JSON.stringify({ pid: process.pid, url, root: real(root), version: VERSION, hides: true, ...extra }), { mode: 0o600 })
    process.once('exit', gone)
  } catch {}
  return gone
}

/**
 * /stift:hide and /stift:show, `stift hide` and `stift show`: the switch for the app at `app`, written for the app its
 * running dev server serves, whose switch that server watches (in a monorepo it can be one below `app`). The plugin
 * can be newer than the app's package: a running dev server whose marker lacks `hides` can't hear the switch, so
 * nothing is written and `older` is its version. Otherwise `url`: where the dev server runs, or null.
 */
export async function switchHidden(app, hidden) {
  const m = await running(app)
  if (m && !m.hides) return { older: m.version ?? 'older' }
  writeHidden(m ? appOf(m.root) : app, hidden)
  return { url: m?.url ?? null }
}

/** The app in the project at `dir`: the first of its folders whose package.json lists stift (as usesStift looks), with that package.json. */
export function findApp(dir) {
  const app = appDirs(dir).find(listsStift)
  return app ? { dir: real(app), pkg: read(path.join(app, 'package.json')) } : null
}

/** Whether something accepts connections at `url`'s host and port: a marker whose pid now belongs to another process doesn't. */
const listens = (url) =>
  new Promise((done) => {
    let u
    try {
      u = new URL(url)
    } catch {
      return done(false)
    }
    const s = net.connect({ host: u.hostname.replace(/^\[|\]$/g, ''), port: Number(u.port || (u.protocol === 'https:' ? 443 : 80)) })
    const end = (ok) => (s.destroy(), done(ok))
    s.once('connect', () => end(true)).once('error', () => end(false)).setTimeout(1000, () => end(false))
  })

/** The dev server running for `app` (its root is the app's folder or one inside it, as Vite's `root` can be): its marker, or null. */
export async function running(app) {
  let names = []
  try {
    names = fs.readdirSync(DIR).filter((n) => n.endsWith('.dev'))
  } catch {}
  for (const name of names) {
    const m = read(path.join(DIR, name))
    if (!m?.root || !(m.root === app || m.root.startsWith(app + path.sep)) || !alive(m.pid)) continue
    if (await listens(m.url)) return m
  }
  return null
}

const LOCKS = [['pnpm-lock.yaml', 'pnpm'], ['yarn.lock', 'yarn'], ['bun.lock', 'bun'], ['bun.lockb', 'bun'], ['package-lock.json', 'npm']]

/** The package manager: by the nearest lockfile from the app up to the repository's top, then package.json's packageManager, then npm. */
export function packageManager(app, pkg) {
  for (let dir = app; ; dir = path.dirname(dir)) {
    for (const [file, pm] of LOCKS) if (fs.existsSync(path.join(dir, file))) return pm
    if (fs.existsSync(path.join(dir, '.git')) || dir === path.dirname(dir)) break
  }
  return pkg?.packageManager?.split('@')[0] || 'npm'
}

/** How to run the package's own command with that package manager. */
export const runStift = (pm) => ({ pnpm: 'pnpm exec stift', yarn: 'yarn stift', bun: 'bunx stift' })[pm] ?? 'npx stift'

/** The installed package writes markers: without them every session would start one more server. */
function marks(app) {
  for (let dir = app; ; dir = path.dirname(dir)) {
    const pkg = path.join(dir, 'node_modules', PACKAGE)
    if (fs.existsSync(pkg)) return fs.existsSync(path.join(pkg, 'devserver.mjs'))
    if (dir === path.dirname(dir)) return false
  }
}

/**
 * The start file, created here alone (exclusive create), so of several sessions opening together one starts the server
 * and the others wait for its marker. One whose package manager is gone is taken over. A file descriptor, or null.
 */
function claim(file) {
  for (let tries = 0; tries < 2; tries++) {
    try {
      return fs.openSync(file, 'wx', 0o600)
    } catch (e) {
      if (e.code !== 'EEXIST') return null
    }
    const held = read(file)
    let age = 0
    try {
      age = Date.now() - fs.statSync(file).mtimeMs
    } catch {}
    if (held ? alive(held.pid) : age < 30_000) return null // a start under way (an empty file is one just created)
    const aside = `${file}.${process.pid}`
    try {
      fs.renameSync(file, aside)
    } catch {
      return null // another session took it over first
    }
    const moved = read(aside)
    fs.rmSync(aside, { force: true })
    if (JSON.stringify(moved) !== JSON.stringify(held)) return null // that was a fresh start, not the stale one
  }
  return null
}

/** Claude Code's own variables, which a server that outlives the session shouldn't carry. */
const CLAUDE_ENV = /^(CLAUDECODE|CLAUDE_CODE_\w+|CLAUDE_PROJECT_DIR|CLAUDE_PLUGIN_\w+|CLAUDE_ENV_FILE)$/

/**
 * Makes sure the app in `project` has its dev server: the one running, or one started now (detached, outliving the
 * session) and waited for up to `wait` ms; with `start` false (STIFT_DEV=0) only the one running. Null when the project doesn't use stift or there is nothing to start;
 * else { app, pm, where, cli } with `marker` (it runs: `started` when this call started it), `exited` and the log's
 * `tail` (it couldn't start), or neither (still starting).
 */
export async function ensure(project, { wait = 10_000, start = process.env.STIFT_DEV !== '0' } = {}) {
  const found = findApp(project)
  if (!found) return null // not a stift project
  const { dir: app, pkg } = found
  const pm = packageManager(app, pkg)
  const base = { app, pm, cli: runStift(pm), where: path.relative(project, app) || '.' }
  const up = await running(app)
  if (up) return { ...base, marker: up }
  if (!start || !pkg?.scripts?.dev || !marks(app)) return null // told not to, nothing to start, or a package that doesn't say where it runs
  const log = logFile(app)
  const started = startFile(app)
  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 })
  const fd = claim(started)
  let exited = null
  if (fd !== null) {
    const out = fs.openSync(log, 'w', 0o600)
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !CLAUDE_ENV.test(k)))
    // Detached in a process group of its own, its output to the log and never to this hook's pipes: Claude Code
    // doesn't wait on it, and it outlives the session. On Windows the package manager is a .cmd, which needs a shell.
    const child = spawn(pm, ['run', 'dev'], {
      cwd: app,
      detached: true,
      stdio: ['ignore', out, out],
      env: { ...env, FORCE_COLOR: '0', BROWSER: 'none' },
      shell: process.platform === 'win32',
      windowsHide: true,
    })
    fs.closeSync(out)
    child.on('error', () => (exited = 'not found'))
    child.on('exit', (code) => (exited = code))
    child.unref()
    fs.writeSync(fd, JSON.stringify({ pid: child.pid, pm }))
    fs.closeSync(fd)
  }
  // Wait for it to say where it listens: Vite takes about a second, Next.js a few.
  for (const until = Date.now() + wait; Date.now() < until; await sleep(200)) {
    const m = await running(app)
    if (m) return { ...base, marker: m, started: true }
    if (exited !== null) {
      fs.rmSync(started, { force: true })
      let tail = ''
      try {
        tail = fs.readFileSync(log, 'utf8').trim().split('\n').slice(-6).join('\n')
      } catch {}
      return { ...base, exited, log, tail }
    }
  }
  return base
}

/** The SessionStart hook: Claude Code's hook output, or null to say nothing. */
export async function sessionStart(project, { wait = 10_000 } = {}) {
  if (process.env.STIFT_DEV === '0') return null
  const r = await ensure(project, { wait })
  if (!r) return null
  const { pm, cli, where, marker: m } = r
  if (m && !r.started) return hookSay(`stift: ${m.url} is running.`, `The app's dev server runs at ${m.url} (pid ${m.pid}). Don't start another one.`)
  if (m)
    return hookSay(
      `stift started the dev server: ${m.url}  (log: ${cli} dev log · stop: ${cli} dev stop · STIFT_DEV=0 turns this off)`,
      `stift started the app's dev server in the background (\`${pm} run dev\` in ${where}): ${m.url}, pid ${m.pid}. It keeps running after this session ends. Don't start another one. Its output, with any build errors: \`${cli} dev log\`; \`${cli} dev stop\` stops it.`,
    )
  if (r.exited !== undefined)
    return hookSay(
      `stift couldn't start the dev server: ${pm} run dev ${r.exited === 'not found' ? `failed (${pm} not found)` : `exited with ${r.exited}`}. Log: ${cli} dev log`,
      `stift ran \`${pm} run dev\` in ${where} in the background and it ${r.exited === 'not found' ? `failed: ${pm} was not found` : `exited with ${r.exited}`}. The last lines of its output (${r.log}):\n${r.tail}`,
    )
  return hookSay(
    `stift is starting the dev server (${pm} run dev in ${where}). Log: ${cli} dev log`,
    `stift is starting the app's dev server in the background (\`${pm} run dev\` in ${where}); it isn't listening yet. Don't start another one. Its output: \`${cli} dev log\`.`,
  )
}

const hookSay = (message, context) => ({ systemMessage: message, hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: context } })

/** Stops the dev server the hook started for `app`; a sentence about what it did. */
export async function stop(app) {
  const s = read(startFile(app))
  const m = await running(app)
  if (!s || !alive(s.pid)) {
    fs.rmSync(startFile(app), { force: true })
    return m ? `The dev server at ${m.url} wasn't started by stift: stop it where it runs.` : 'No dev server started by stift runs for this app.'
  }
  const kill = (pid) => {
    if (process.platform === 'win32') {
      try {
        execFileSync('taskkill', ['/T', '/F', '/PID', String(pid)], { stdio: 'ignore' })
      } catch {}
      return
    }
    // The whole process group: the package manager, the shell it runs the script in, and the server.
    try {
      process.kill(-pid, 'SIGTERM')
    } catch {
      try {
        process.kill(pid, 'SIGTERM')
      } catch {}
    }
  }
  // Some package managers (pnpm 12) run the script in a group of its own: the server's group goes first.
  if (m && process.platform !== 'win32') {
    let group = m.pid
    try {
      group = Number(execFileSync('ps', ['-o', 'pgid=', '-p', String(m.pid)], { encoding: 'utf8' }).trim()) || m.pid
    } catch {}
    kill(group)
  }
  kill(s.pid)
  for (let i = 0; i < 25 && (alive(s.pid) || (m && alive(m.pid))); i++) await sleep(200)
  fs.rmSync(startFile(app), { force: true })
  if (m && !alive(m.pid)) fs.rmSync(markerFile(m.root), { force: true }) // a server ended by a signal doesn't take it out itself
  return `Stopped the dev server stift started${m ? ` at ${m.url}` : ''}.`
}
