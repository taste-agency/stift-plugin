#!/usr/bin/env node
// The plugin's SessionStart command hook (hooks/hooks.json), on startup and resume, in a project that uses stift:
//
//   - starts the app's dev server when none runs, and tells the person (systemMessage) and Claude (additionalContext)
//     where it runs (devserver.mjs, sessionStart)
//   - says to update Claude Code when the plugin's mod (hooks/register.js) didn't load: comments reach the session only
//     through the mod, and a Claude Code older than mods loads the plugin's command hooks but not its mod. The mod
//     marks its session as it starts (shared.mjs, modMark). (A manifest's `engines` range wouldn't help: only versions
//     that run mods already enforce it, and the oldest reject the manifest for it.)
//   - says to update the app's npm package (type /stift) when it is older than the plugin: Claude Code updates the
//     plugin, and only /stift (cli.mjs init) updates the package, so the two would drift apart
//
//   - removes the marks crashed sessions left, a day old
//
// In any other project it exits after that.

import fs from 'node:fs'
import path from 'node:path'
import { DIR, installedVersion, modMark, older, real, usesStift } from './shared.mjs'

/** The oldest Claude Code that runs mods in the terminal (the desktop app's copy: 2.1.286). */
const MODS = '2.1.287'

// A session that crashed left its marks (mod.mjs forget removes them as a session ends): a day later they go. A session
// that still runs rewrites its mark as it starts, and reads it only then; an empty turn file allows nothing, and an
// empty brief file hands nothing over.
const DAY = 24 * 60 * 60_000
for (const [dir, keep] of [[path.join(DIR, 'sessions'), () => false], [DIR, (f, st) => !/^(turn|brief)-/.test(f) || st.size > 0]]) {
  try {
    for (const f of fs.readdirSync(dir)) {
      const file = path.join(dir, f)
      const st = fs.statSync(file)
      if (st.isFile() && Date.now() - st.mtimeMs > DAY && !keep(f, st)) fs.rmSync(file, { force: true })
    }
  } catch {}
}

const project = process.env.CLAUDE_PROJECT_DIR ?? process.cwd()
if (!usesStift(project)) process.exit(0)
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms))
const mark = modMark(process.env.CLAUDE_CODE_SESSION_ID)
/** Whether the mod marked this session, within a few seconds: it starts alongside this hook. */
async function modded() {
  if (!mark) return true // no session ID to tell by: say nothing
  for (const end = Date.now() + 5000; Date.now() < end; await sleep(100)) if (fs.existsSync(mark)) return true
  return false
}
const { findApp, sessionStart } = await import('./devserver.mjs')
const [dev, mods] = await Promise.all([sessionStart(project), modded()])
const old = mods ? null : `stift needs Claude Code ${MODS} or later to hear comments from the page (its plugin is a mod): run \`claude update\`, then start a new session.`
// The plugin updated and the app's npm package didn't: /stift brings it up too.
const plugin = JSON.parse(fs.readFileSync(new URL('./.claude-plugin/plugin.json', import.meta.url), 'utf8')).version
const app = findApp(project)?.dir
const installed = app && installedVersion(app, real(project))
const behind = installed && older(installed, plugin) ? `stift: the plugin is ${plugin}, the app's npm package ${installed}: type /stift to update the package too.` : null
const message = [dev?.systemMessage, old, behind].filter(Boolean).join('\n')
if (message) process.stdout.write(JSON.stringify({ ...dev, systemMessage: message }))
