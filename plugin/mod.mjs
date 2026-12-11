#!/usr/bin/env node
// What the plugin's mod (hooks/register.js) asks of Node: a mod runs inside Claude Code and can import only the
// plugin's own files, none of Node's, so it runs this with $.process.run. One JSON line out.
//
//   mod.mjs find <dir> [--start]   the project at <dir>: whether it uses stift, and where its dev server's mod
//                                  endpoint is ({ api, token } from the marker, devserver.mjs). --start starts the dev
//                                  server when none runs (STIFT_DEV=0 turns that off), as the SessionStart hook does.
//                                  A package older than 0.6 writes a marker without `api`: the mod can't listen to it.
//                                  `installed`: the package's version in the app's node_modules (newer than the one the
//                                  dev server runs, until it restarts). `telemetry`: the stored answer; `question` and
//                                  `answers`: what `stift telemetry` asks, without its hard line breaks, for /stift's dialog.
//                                  `fresh`: when an agent's `stift init` set the app up, until a session settles it. `autoUpdate`:
//                                  the stift marketplace's entry in Claude Code's user settings (null without the key).
//                                  `unkept`: this plugin runs only because the project's settings turn it on, and isn't
//                                  installed, so it won't load in the next session (unkept()).
//   mod.mjs open <url>             opens the page in the browser (not with BROWSER=none)
//   mod.mjs forget <session>       the session ended: removes its marks (allow.mjs, brief.mjs and sessionstart.mjs read them)
//   mod.mjs telemetry <level>      stores the person's answer from Claude Code's dialog: no, usage or content
//   mod.mjs hide <dir>, show <dir>  /stift:hide and /stift:show: hides or shows stift's UI on the page of the app at <dir>
//                                  (devserver.mjs, switchHidden), where a running dev server hears it at once: { app, url, said },
//                                  { app, older, said } where the dev server runs a package too old to hide, or
//                                  { stift: false } where no app lists stift
//   mod.mjs settle <app>           takes the app's `fresh` mark (find), which an agent's `stift init` left: { settled }
//                                  is true for the one session that took it, so only that one asks and opens the page

import { execFile, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ensure, findApp, running, switchHidden } from './devserver.mjs'
import { appDirs, DIR, hiddenSaid, pluginInstalled, pluginsDir, projectFile, real } from './shared.mjs'
import { answer, ANSWERS, DIALOG_QUESTION, save } from './telemetry.mjs'

const [cmd, arg, flag] = process.argv.slice(2)
const out = (v) => process.stdout.write(`${JSON.stringify(v)}\n`)

/** Whether a package.json in the project's apps looks like React on Vite or Next.js: one /stift could set up. */
function candidate(dir) {
  return appDirs(dir).some((d) => {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8'))
      const deps = { ...pkg.dependencies, ...pkg.devDependencies }
      return !!deps.react && !!(deps.vite || deps.next)
    } catch {
      return false
    }
  })
}

function gitTop(dir) {
  try {
    return execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return null
  }
}

const telemetry = () => ({ telemetry: answer() ?? null, question: DIALOG_QUESTION, answers: ANSWERS, telemetryOff: process.env.STIFT_TELEMETRY === '0' || /^(1|true|yes)$/i.test(process.env.DO_NOT_TRACK ?? ''), autoUpdate: autoUpdate() })

/**
 * Whether this plugin runs here only because the project's .claude/settings.json turns it on: Claude Code loaded the
 * stift marketplace's copy in the session that trusted the folder, but nothing installed it, so the next session
 * doesn't load it. Not for a --plugin-dir checkout, nor an install at user scope or for this project.
 */
function unkept(project) {
  const cache = real(path.join(pluginsDir(), 'cache', 'stift', 'stift')) + path.sep
  return real(fileURLToPath(import.meta.url)).startsWith(cache) && !pluginInstalled(project)
}

/** The stift marketplace's `autoUpdate` in Claude Code's user settings: true or false, null without it, undefined without the entry. */
function autoUpdate() {
  try {
    const file = path.join(process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), '.claude'), 'settings.json')
    const entry = JSON.parse(fs.readFileSync(file, 'utf8')).extraKnownMarketplaces?.stift
    return entry ? (typeof entry.autoUpdate === 'boolean' ? entry.autoUpdate : null) : undefined
  } catch {
    return undefined
  }
}
/** When an agent's `stift init` set the app up (cli.mjs), until a session settles it; else null. */
const fresh = (app) => {
  try {
    return fs.readFileSync(projectFile(app, 'fresh'), 'utf8').trim() || null
  } catch {
    return null
  }
}
const version = (dir) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, 'node_modules', '@taste-agency', 'stift', 'package.json'), 'utf8')).version ?? null
  } catch {
    return null
  }
}

if (cmd === 'find') {
  const dir = path.resolve(arg ?? '.')
  const project = gitTop(dir) ?? dir
  const app = findApp(dir)
  if (!app) out({ stift: false, candidate: candidate(dir), project, ...telemetry() })
  else {
    const r = flag === '--start' ? await ensure(dir, { wait: 20_000 }) : { marker: await running(app.dir) }
    const m = r?.marker
    out({
      stift: true,
      project,
      app: app.dir,
      installed: version(app.dir),
      url: m?.url ?? null,
      api: m?.api ?? null,
      token: m?.token ?? null,
      failed: r?.exited !== undefined ? `${r.pm} run dev exited with ${r.exited}` : null,
      cli: r?.cli ?? null,
      fresh: fresh(app.dir),
      unkept: unkept(project),
      ...telemetry(),
    })
  }
} else if (cmd === 'open') {
  const url = String(arg ?? '')
  if (!/^https?:\/\//.test(url)) process.exit(1)
  if (process.env.BROWSER === 'none') out({ opened: false }), process.exit(0) // as Vite reads it
  const [c, args] = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]] : ['xdg-open', [url]]
  execFile(c, args, { timeout: 10_000, windowsHide: true }, (e) => out({ opened: !e }))
} else if (cmd === 'forget') {
  if (!/^[\w-]{1,100}$/.test(arg ?? '')) process.exit(1)
  for (const f of [path.join(DIR, `turn-${arg}`), path.join(DIR, `brief-${arg}`), path.join(DIR, 'sessions', `mod-${arg}`)]) fs.rmSync(f, { force: true })
  out({ forgot: arg })
} else if (cmd === 'telemetry') {
  if (!(arg in ANSWERS)) process.exit(1)
  save(arg)
  out({ telemetry: arg })
} else if (cmd === 'hide' || cmd === 'show') {
  const app = findApp(path.resolve(arg ?? '.'))
  if (!app) out({ stift: false })
  else {
    const { url = null, older } = await switchHidden(app.dir, cmd === 'hide')
    if (older) out({ app: app.dir, older, said: `The dev server runs stift ${older}, which can't ${cmd} it: /stift updates it.` })
    else out({ app: app.dir, url, said: hiddenSaid(cmd === 'hide', url) })
  }
} else if (cmd === 'settle') {
  let settled = true
  try {
    fs.unlinkSync(projectFile(path.resolve(arg ?? '.'), 'fresh'))
  } catch {
    settled = false // another session took it, or there was none
  }
  out({ settled })
} else process.exit(1)
