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

/** Whether the project at `dir` uses stift: a package.json in one of its `appDirs` lists the package. */
export const usesStift = (dir) => appDirs(dir).some(listsStift)

/**
 * Written by the plugin's mod (hooks/register.js) as its session starts, and removed as it ends (mod.mjs forget):
 * proof that this Claude Code runs mods. The plugin's SessionStart hook (sessionstart.mjs) looks for it.
 */
export const modMark = (session) => (/^[\w-]{1,100}$/.test(session ?? '') ? path.join(DIR, 'sessions', `mod-${session}`) : null)
