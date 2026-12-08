#!/usr/bin/env node
// Telemetry (TELEMETRY.md), from the Node side only: the dev server and `stift init`. Opt-in: nothing is sent until
// the person answered QUESTION in their own terminal (`stift init` or `stift telemetry`). An agent's run never answers.
// DO_NOT_TRACK=1 and STIFT_TELEMETRY=0 win over any answer. One request per event, fire and forget.
//
//   stift telemetry    says what is sent now, and asks again

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline/promises'
import { fileURLToPath } from 'node:url'
import os from 'node:os'
import { DIR } from './shared.mjs'

/** stift's PostHog project (EU). A project key can only send events. */
const KEY = 'phc_ApYdHArGcicYsYs9HcYtvqvNhcDmuxZAYNvxisSvrrng'
const SETTINGS = path.join(DIR, 'telemetry.json')
/** A development checkout: it has the release script, which neither the npm package nor the plugin ships. */
const CHECKOUT = fs.existsSync(fileURLToPath(new URL('./release/release.mjs', import.meta.url)))

export const QUESTION = `Help improve stift? It can send the stift team, on PostHog EU:
  - usage: sessions, comments, text edits and undos, the HTML tags and file types they touch, your OS and Node version;
  - and if you choose, the text of your comments, which can include code from your project, with the element's tag
    and component, the style values and design tokens the comment changes before and after Claude's turn, and
    whether you undid it or commented on the element again.
The team may use it to improve stift and to train AI models. Nothing is sent until you answer.
Details: https://getstift.vercel.app/telemetry.md`
/**
 * QUESTION for a dialog that wraps text itself (Claude Code's, /stift): each list item and paragraph on one line, the
 * terminal's hard breaks inside them joined, so it wraps evenly at any width.
 */
export const DIALOG_QUESTION = QUESTION.replace(/\n {3,}/g, ' ').replace(/^ {2}- /gm, '- ')
export const ANSWERS = { no: 'No', usage: 'Usage only', content: 'Usage and comment text' }

const off = (env) => env.STIFT_TELEMETRY === '0' || /^(1|true|yes)$/i.test(env.DO_NOT_TRACK ?? '')

/** The agent that drives this run instead of a person, if any (as stift's agentRun). */
export function agentRun(env = process.env) {
  if (env.AMP_CURRENT_THREAD_ID || env.AGENT === 'amp' || env.AI_AGENT === 'amp') return 'amp'
  if (env.CLAUDE_CODE_ENTRYPOINT?.startsWith('sdk-')) return 'claude-code-sdk'
  if (env.CLAUDE_CODE_ENTRYPOINT === 'claude-code-github-action') return 'claude-code-github-action'
  if (/^(1|true)$/i.test(env.CI ?? '')) return 'ci'
}

/** Whether a person types the answer: a terminal, and no agent (Claude Code's own shell tool sets CLAUDECODE). */
export const person = (env = process.env, tty = process.stdin.isTTY && process.stdout.isTTY) => !!tty && !agentRun(env) && !env.CLAUDECODE

const settings = () => {
  try {
    return JSON.parse(fs.readFileSync(SETTINGS, 'utf8')) ?? {}
  } catch {
    return {}
  }
}

/** The stored answer: 'no', 'usage' or 'content'; undefined before one. */
export const answer = () => (settings().level in ANSWERS ? settings().level : undefined)

/** Stores the answer; an ID is made only with a yes, and a No drops it. */
export function save(level) {
  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 })
  const id = level === 'no' ? undefined : settings().id ?? `i_${crypto.randomUUID()}`
  fs.writeFileSync(SETTINGS, JSON.stringify({ level, id, answered: new Date().toISOString() }), { mode: 0o600 })
}

/** What is sent now, in one line. */
export function state(env = process.env) {
  if (off(env)) return `off (${env.STIFT_TELEMETRY === '0' ? 'STIFT_TELEMETRY=0' : 'DO_NOT_TRACK'})`
  const a = answer()
  return a ? `${ANSWERS[a].toLowerCase()}${a === 'no' ? ': nothing is sent' : ''}` : 'not answered yet: nothing is sent'
}

/** Asks QUESTION on `input`/`output` and stores the answer; a blank or unknown reply leaves it unanswered. */
export async function ask({ input = process.stdin, output = process.stdout } = {}) {
  const rl = readline.createInterface({ input, output })
  const keys = Object.keys(ANSWERS)
  const choices = keys.map((k, i) => `  ${i + 1}) ${ANSWERS[k]}`).join('\n')
  const reply = await rl.question(`${QUESTION}\n\n${choices}\nChoose 1, 2 or 3: `).catch(() => '') // Ctrl+C or Ctrl+D: no answer
  rl.close()
  const level = keys[Number(reply.trim()) - 1]
  if (level) save(level)
  return level
}

const SECRETS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\b(?:sk|pk|rk)[-_][A-Za-z0-9_-]{16,}/g,
  /\b(?:ghp|gho|ghu|ghs|ghr|github_pat|glpat|xox[abprs]|npm|phc|phx)_[A-Za-z0-9_-]{10,}/g,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  /\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{4,}/g,
  /\b[A-Fa-f0-9]{40,}\b/g,
  /\b(?=[A-Za-z0-9+_-]*\d)(?=[A-Za-z0-9+_-]*[a-z])(?=[A-Za-z0-9+_-]*[A-Z])[A-Za-z0-9+_-]{40,}={0,2}/g,
]

/** Removes what looks like a secret, emails, URLs and home paths, and cuts long text (stift's scrub). */
export function scrub(text, max = 4000) {
  const home = os.homedir()
  let t = (home.length > 1 ? text.split(home).join('~') : text).replace(/(?:\/Users|\/home|[A-Z]:\\Users)[\\/][^\\/\s'":]+/g, '~')
  for (const re of SECRETS) t = t.replace(re, '[secret]')
  t = t.replace(/((?:api[_-]?key|secret|token|passw(?:or)?d|pwd|credential|auth)[\w-]*["']?\s*[:=]\s*["'`]?)[^\s"'`,;)]{6,}/gi, '$1[secret]')
  t = t.replace(/\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{12,}/gi, '$1 [secret]')
  t = t.replace(/\b[\w.+-]+@[\w-]+\.[\w.-]+\b/g, '[email]').replace(/\b(?:https?|wss?|ftp):\/\/[^\s"'`<>)]+/gi, '[url]')
  return t.length > max ? `${t.slice(0, max)}… [cut ${t.length - max} chars]` : t
}

// ---------- What the page reports about a comment, checked before it goes with comment text (TELEMETRY.md)

const clip = (v, max) => (typeof v === 'string' && v ? v.slice(0, max) : undefined)
/** The page's ID for a comment (overlay.js), or undefined. */
export const commentId = (v) => (typeof v === 'string' && /^c_[\w-]{8,64}$/.test(v) ? v : undefined)
/** A design token as the page names it (typing.js snapTokens): { name, value, exact }. */
export const tok = (t) => (t && typeof t === 'object' && typeof t.name === 'string' && t.name ? { name: t.name.slice(0, 80), value: clip(t.value, 80), exact: t.exact === true } : undefined)
const tokens = (v) => (Array.isArray(v) ? v.slice(0, 4).map(tok).filter(Boolean) : [])
/**
 * The element's properties whose value Claude's turn changed (typing.js `changed`): property, value before and after,
 * the tokens its rules use for it now, and the tokens each value is or is nearest to. Nothing else.
 */
export const changed = (v) =>
  (Array.isArray(v) ? v.slice(0, 14) : []).filter((c) => c && typeof c.prop === 'string' && c.prop).map((c) => ({
    prop: c.prop.slice(0, 40), before: clip(c.before, 200), after: clip(c.after, 200),
    tokens: { used: (Array.isArray(c.tokens?.used) ? c.tokens.used.slice(0, 4) : []).map((u) => clip(u, 80)).filter(Boolean), before: tokens(c.tokens?.before), after: tokens(c.tokens?.after) },
  }))

export class Telemetry {
  /** `base`: properties every event of this process carries, such as which side sends it. */
  constructor(base = {}, env = process.env) {
    this.env = env
    this.key = env.STIFT_POSTHOG_KEY || KEY
    this.host = env.STIFT_POSTHOG_HOST || 'https://eu.i.posthog.com'
    this.agent = agentRun(env)
    this.test = this.agent || CHECKOUT || !!env.STIFT_POSTHOG_KEY
    this.base = { product: 'stift-next', ...base, os: process.platform, node: process.versions.node, claude_code_version: env.AI_AGENT?.match(/^claude-code_(\d+)-(\d+)-(\d+)/)?.slice(1).join('.'), ...(this.agent ? { agent: this.agent } : {}), ...(this.test ? { stift_dev: true } : {}) }
    this.pending = new Set()
    this.counts = {}
    this.started = Date.now()
  }

  /**
   * Usage and structure in `props` after a yes; `content` only with 'content', scrubbed, and never in an agent's run.
   * `contentOnly`: the event itself is content, and isn't sent at all without it.
   */
  capture(event, { props, content, contentOnly = false } = {}) {
    try {
      const s = settings()
      if (off(this.env) || !['usage', 'content'].includes(s.level) || !s.id) return
      const share = s.level === 'content' && !this.agent
      if (contentOnly && !share) return
      this.counts[event] = (this.counts[event] ?? 0) + 1
      const properties = { ...this.base, ...props, ...(share && content ? Object.fromEntries(Object.entries(content).map(([k, v]) => [k, typeof v === 'string' ? scrub(v) : v])) : {}), telemetry_level: share ? 'content' : 'usage', ...(this.test ? { $set: { $internal_or_test_user: true } } : {}) }
      const body = JSON.stringify({ api_key: this.key, event, distinct_id: s.id, properties, timestamp: new Date().toISOString() })
      const p = fetch(`${this.host}/i/v0/e/`, { method: 'POST', headers: { 'content-type': 'application/json' }, body, signal: AbortSignal.timeout(3000) }).catch(() => {})
      this.pending.add(p)
      p.finally(() => this.pending.delete(p))
    } catch {}
  }

  /** The session ended: how long it ran and what it did, when it sent anything at all. Then what is in flight goes. */
  async end(ms = 1500) {
    if (Object.keys(this.counts).length) this.capture('session_end', { props: { duration_s: Math.round((Date.now() - this.started) / 1000), events: { ...this.counts } } })
    await Promise.race([Promise.all(this.pending), new Promise((ok) => setTimeout(ok, ms).unref())])
  }
}

const AGENT = 'Nothing is sent until the person answers. Ask them to run `stift telemetry` in their own terminal; never answer for them.'

/** What `stift init` says in a terminal, after asking a person who hasn't answered yet. */
export async function setup() {
  if (!answer() && !off(process.env) && person()) await ask()
  if (answer() || off(process.env)) return `Telemetry: ${state()}. \`stift telemetry\` changes it.`
  return `Telemetry: not answered. ${person() ? 'Run `stift telemetry` to answer.' : AGENT}`
}

/** `stift telemetry`: what is sent now, and the question again to change it. */
export async function cli() {
  console.log(`Telemetry: ${state()}.`)
  if (!person()) return off(process.env) || console.log(AGENT)
  console.log('')
  const level = await ask()
  console.log(level ? `Stored: ${ANSWERS[level]}.${off(process.env) ? ` ${state()} still wins.` : ''}` : 'Nothing changed.')
}

// No top-level await: Next.js require()s a next.config.ts, and with it this module (next.mjs → dev.mjs).
if (process.argv[1] === fileURLToPath(import.meta.url)) cli()
