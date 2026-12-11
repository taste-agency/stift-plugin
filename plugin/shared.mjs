// What the npm package and the plugin both need: stift's folder under the home directory, a project's files in it,
// and whether a project uses stift.

import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const DIR = path.join(os.homedir(), '.stift')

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

/** Claude Code's plugins folder for this user: under CLAUDE_CONFIG_DIR when it's set, as Claude Code reads it. */
export const pluginsDir = () => path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'plugins')

/**
 * Whether Claude Code has the stift plugin installed for `project`: at user scope, or for that folder. A project's
 * .claude/settings.json turns it on, but Claude Code installs it only when the person asks; until then it loads at
 * most in the session that trusted the folder. undefined when Claude Code has no record of installs here at all.
 */
export function pluginInstalled(project) {
  try {
    const installs = JSON.parse(fs.readFileSync(path.join(pluginsDir(), 'installed_plugins.json'), 'utf8')).plugins?.['stift@stift'] ?? []
    return installs.some((i) => i.scope === 'user' || (i.projectPath && real(i.projectPath) === real(project)))
  } catch {
    return undefined
  }
}

/** A file of the project folder `dir` under ~/.stift, such as its dev server's marker (`dev`) or undo history (`history`). Windows paths ignore case. */
export const projectFile = (dir, ext) => path.join(DIR, `${crypto.createHash('sha1').update(process.platform === 'win32' ? real(dir).toLowerCase() : real(dir)).digest('hex').slice(0, 16)}.${ext}`)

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

/** The package's version as the app resolves it: in its node_modules, or in a folder above up to the project's top (a workspace's hoisted one). */
export function installedVersion(app, project) {
  for (let dir = app; ; dir = path.dirname(dir)) {
    let version
    try {
      version = JSON.parse(fs.readFileSync(path.join(dir, 'node_modules', PACKAGE, 'package.json'), 'utf8')).version
    } catch {}
    if (version || dir === project || dir === path.dirname(dir)) return version
  }
}

/** Whether version `a` is older than `b`, by major.minor.patch. */
export function older(a, b) {
  const [x, y] = [a, b].map((v) => (/^(\d+)\.(\d+)\.(\d+)/.exec(v ?? '') ?? []).slice(1).map(Number))
  const i = x.findIndex((n, k) => n !== y[k])
  return i >= 0 && x[i] < y[i]
}

/** Whether the project at `dir` uses stift: a package.json in one of its `appDirs` lists the package. */
export const usesStift = (dir) => appDirs(dir).some(listsStift)

/** The app a dev server at `root` serves: the first folder from `root` up whose package.json lists stift (Vite's `root` can be inside it), else `root`. */
export function appOf(root) {
  for (let dir = real(root); ; dir = path.dirname(dir)) {
    if (listsStift(dir)) return dir
    if (path.dirname(dir) === dir) return real(root)
  }
}

/**
 * Whether stift's page UI is hidden in the app at `app` (its real path, as findApp and appOf give it), as /stift:hide
 * and /stift:show (mod.mjs) or `stift hide` and `stift show` set it: true, false, or undefined where neither ran (or the
 * config's `hidden` says the same since, dev.mjs hiding). The dev server watches the file.
 */
export const hiddenFile = (app) => projectFile(app, 'hidden')
export function readHidden(app) {
  try {
    const v = JSON.parse(fs.readFileSync(hiddenFile(app), 'utf8')).hidden
    return typeof v === 'boolean' ? v : undefined
  } catch {
    return undefined
  }
}
export function writeHidden(app, hidden) {
  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 })
  // Written whole and renamed into place, so the dev server watching it never reads half of it.
  const tmp = `${hiddenFile(app)}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify({ hidden }), { mode: 0o600 })
  fs.renameSync(tmp, hiddenFile(app))
}
/** What /stift:hide, /stift:show, `stift hide` and `stift show` answer; `url`: where the dev server runs, if it does. */
export const hiddenSaid = (hidden, url) =>
  hidden
    ? `stift is hidden on ${url ?? "the app's page"}: no tab, and every key goes to the app, through dev server restarts too. /stift:show brings it back.`
    : `stift shows on ${url ?? "the app's page"} again: press C on the page to comment.`

/**
 * Written by the plugin's mod (hooks/register.js) as its session starts, and removed as it ends (mod.mjs forget):
 * proof that this Claude Code runs mods. The plugin's SessionStart hook (sessionstart.mjs) looks for it.
 */
export const modMark = (session) => (/^[\w-]{1,100}$/.test(session ?? '') ? path.join(DIR, 'sessions', `mod-${session}`) : null)
