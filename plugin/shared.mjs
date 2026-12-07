// Where the bridge and the things that reach it meet: one file per project folder under ~/.stift, written while
// a session is open. The Vite plugin and the hooks look for it from their own folder upward, so an app in a subfolder
// of the project finds it.

import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const DIR = path.join(os.homedir(), '.stift')

/**
 * What the dev server (the npm package) and the bridge (the plugin) say to each other, as semver. They update apart,
 * and understand each other while the major version is the same, and before 1.0 the minor one.
 * 0.2.0-alpha: a comment's `pinned` (values set with a control, in brackets) and `l2`. Before it: the integer 1.
 * 0.2.1-alpha: a comment's `targets`, every element it is about (`target` stays the first). A 0.2.0 bridge reads
 * only `target`, so the dev server writes the others into the comment's text for it (dev.mjs).
 * The idle mark (`idleFile`) needs no new version: a dev server that doesn't read it and a plugin that doesn't write
 * it both see "no session", as before.
 */
export const PROTOCOL = '0.2.1-alpha'

/** [major, minor, patch] of a protocol; the integer one from before semver, n, as 0.n.0; anything else as 0.0.0. */
const version = (v) => (typeof v === 'number' ? [0, v, 0] : (/^(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?$/.exec(v ?? '')?.slice(1).map(Number) ?? [0, 0, 0]))
/** How `v` stands to this protocol: below 0 older, above 0 newer, 0 when they understand each other. */
export function against(v) {
  const [a, b] = version(v), [x, y] = version(PROTOCOL)
  return a !== x ? a - x : a === 0 ? b - y : 0
}

/** Whether the bridge `b` speaks protocol `v` or a later one that understands it: for additions within a minor version. */
export function speaks(b, v) {
  const have = version(b.semver ?? b.protocol), want = version(v)
  const i = have.findIndex((n, k) => n !== want[k])
  return i < 0 || have[i] > want[i]
}

/** Which side is behind when a bridge speaks another protocol: 'plugin' or 'package'; null when they understand each other. */
export const outdated = (b) => { const d = against(b.semver ?? b.protocol); return d < 0 ? 'plugin' : d > 0 ? 'package' : null }

/** The folder's real path as Vite finds it: native, so Windows short names (RUNNER~1) are expanded. */
export const real = (dir) => {
  try {
    return fs.realpathSync.native(dir)
  } catch {
    return path.resolve(dir)
  }
}

/** A file's real path: its deepest existing folder resolved as `real` does, so also before the file exists. */
export function realFile(file) {
  const parent = path.dirname(file)
  try {
    return path.join(fs.realpathSync.native(parent), path.basename(file))
  } catch {
    return parent === file ? file : path.join(realFile(parent), path.basename(file))
  }
}

/** A file of the project folder `dir` under ~/.stift: `json` is its session's bridge, others are the dev server's. Windows paths ignore case. */
export const projectFile = (dir, ext) => path.join(DIR, `${crypto.createHash('sha1').update(process.platform === 'win32' ? real(dir).toLowerCase() : real(dir)).digest('hex').slice(0, 16)}.${ext}`)
export const bridgeFile = (dir) => projectFile(dir, 'json')

/** The bridge of the session open for the project `from` is in: { url, token, pid, dir }, or null. */
export const findBridge = (from) => findUp(from, bridgeFile)

/**
 * Written by the plugin's MCP server in a session that has no bridge, because its project doesn't list stift (yet):
 * { pid, session, dir }, removed when the bridge starts or the session ends. With it the dev server tells "a session
 * with the plugin is open here, but doesn't listen" from "no session". One per project folder: the newest idle session's.
 */
export const idleFile = (dir) => projectFile(dir, 'idle')
/** The idle mark of the session open for the project `from` is in, or null. */
export const findIdle = (from) => findUp(from, idleFile)

/** The file `fileOf(dir)` of `from` or the nearest folder above it whose process (`pid`) still runs, parsed; or null. */
function findUp(from, fileOf) {
  for (let dir = real(from); ; dir = path.dirname(dir)) {
    try {
      const b = JSON.parse(fs.readFileSync(fileOf(dir), 'utf8'))
      process.kill(b.pid, 0) // throws when that session is gone
      return b
    } catch {}
    if (dir === path.dirname(dir)) return null
  }
}

/**
 * What a listening session needs to know: the plugin's MCP server gives it as its instructions (server.mjs), and
 * `stift start` prints it for the session that runs it (standin.mjs).
 */
export const INSTRUCTIONS =
  'stift turns comments from the browser overlay into code changes. It wakes this session with each comment (a `stift:` message): check your skills first and follow one that matches it, make the change in this session with your own edits, then end your turn with the ▶ lines it asks for as your only text.'

/** The npm package's name: a project whose package.json lists it uses stift. */
export const PACKAGE = '@taste-agency/stift'

/**
 * The folders where a package.json can make the project at `dir` use stift: `dir` and its folders up to `depth` below
 * (apps in a monorepo), leaving out hidden ones and node_modules.
 */
export function appDirs(dir, depth = 2) {
  let entries = []
  if (depth)
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {}
  return [dir, ...entries.filter((e) => e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules').flatMap((e) => appDirs(path.join(dir, e.name), depth - 1))]
}

/** Whether the package.json in `dir` lists the package. */
export function listsStift(dir) {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
    return !!(pkg.dependencies?.[PACKAGE] || pkg.devDependencies?.[PACKAGE])
  } catch {
    return false
  }
}

/** Whether the project at `dir` uses stift: a package.json in one of its `appDirs` lists the package. Only such projects get a bridge. */
export const usesStift = (dir) => appDirs(dir).some(listsStift)

/**
 * Exists while this Claude Code session has a bridge, so its hooks can exit at once otherwise (listen.mjs). Keyed by
 * session ID, which the MCP server and the hooks both get; by `pid-<pid>` without one.
 */
export const sessionMark = (owner) => path.join(DIR, 'sessions', /^[\w-]{1,100}$/.test(owner.session ?? '') ? owner.session : `pid-${owner.pid}`)

/**
 * Written by the plugin's mod (hooks/register.js) for its session: `starting` from the session's start until it knows
 * whether it listens, `1` while it does, empty or gone otherwise. A session's old MCP bridge (server.mjs) also runs
 * while the mod listens: in such a session it takes no comments (they wait in the dev server for the mod), and the
 * old hooks stand aside (listen.mjs).
 */
export const modMark = (session) => path.join(DIR, 'sessions', `mod-${session}`)
/** What the mod of `session` says: 'starting', 'listening' or null. */
export function modState(session) {
  if (!/^[\w-]{1,100}$/.test(session ?? '')) return null
  try {
    const s = fs.readFileSync(modMark(session), 'utf8')
    return s === '1' ? 'listening' : s === 'starting' ? 'starting' : null
  } catch {
    return null
  }
}

export const callBridge = (b, route, body, timeoutMs) =>
  fetch(b.url + route, { method: 'POST', headers: { 'x-stift-token': b.token, 'x-stift-protocol': String(PROTOCOL) }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) })
