// Undo and redo, as an editor has them: a stack of changes in the dev server's memory, each one the edits it made to
// files, as each file was before and after that edit. Undo takes an edit back out of the file as it is now, redo puts
// it in again, and hot reload shows it. No model, and git only read, never run. The stack is kept in a file under
// ~/.stift, so it outlives a dev server restart, a reload and the session; a change leaves it once the person commits it
// (`committed`): from there git has it.
//
// A step changes only the lines of its own edits: what anything else wrote to the file since (a hand edit, a script,
// a formatter, another agent) stays. One rule keeps it safe: when something else changed the same lines, the step is
// refused and nothing changes. A formatter's whitespace doesn't count as a change (`merge`).

import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'

const MAX_FILE = 2 * 1024 * 1024
/** Above this many line pairs, the lines between the common start and end count as one change (no LCS). */
const MAX_CELLS = 4_000_000

/** A file's text, or null when there is none (so a created file can be undone by removing it). */
export function read(file) {
  try {
    return fs.statSync(file).size > MAX_FILE ? undefined : fs.readFileSync(file, 'utf8')
  } catch {
    return null
  }
}

const inside = (base, file) => path.isAbsolute(file) && path.resolve(file).startsWith(path.resolve(base) + path.sep)

/** The runs of lines that differ, in order: x[a, a2) became y[b, b2) (0-based, end-exclusive). */
function hunks(x, y) {
  let p = 0
  while (p < x.length && p < y.length && x[p] === y[p]) p++
  let s = 0
  while (s < x.length - p && s < y.length - p && x[x.length - 1 - s] === y[y.length - 1 - s]) s++
  const n = x.length - p - s
  const m = y.length - p - s
  const out = []
  const hunk = (i, i2, j, j2) => out.push({ a: p + i, a2: p + i2, b: p + j, b2: p + j2 })
  if (!n && !m) return out
  if (!n || !m || n * m > MAX_CELLS) return hunk(0, n, 0, m), out
  const w = m + 1
  const t = new Uint32Array((n + 1) * w)
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) t[i * w + j] = x[p + i] === y[p + j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1])
  let i = 0, j = 0, i0 = 0, j0 = 0
  while (i < n && j < m) {
    if (x[p + i] === y[p + j]) {
      if (i > i0 || j > j0) hunk(i0, i, j0, j)
      i0 = ++i
      j0 = ++j
    } else if (t[(i + 1) * w + j] >= t[i * w + j + 1]) i++
    else j++
  }
  if (i0 < n || j0 < m) hunk(i0, n, j0, m)
  return out
}

/** Line by line: `ours` with the change from `base` to `theirs`; null where both changed the same lines differently. */
function mergeLines(ours, base, theirs) {
  const O = ours.split('\n'), B = base.split('\n'), T = theirs.split('\n')
  const all = [...hunks(B, O).map((h) => ({ ...h, ours: true })), ...hunks(B, T).map((h) => ({ ...h, ours: false }))]
  // Runs of base lines either side changed, joined where they overlap, or where both insert at the same place.
  const clusters = []
  for (const h of all.sort((x, y) => x.a - y.a || x.a2 - y.a2)) {
    const last = clusters.at(-1)
    if (last && (h.a < last.a2 || (h.a === last.a2 && h.a === h.a2 && last.hs.some((k) => k.a === k.a2 && k.a === h.a)))) (last.a2 = Math.max(last.a2, h.a2)), last.hs.push(h)
    else clusters.push({ a: h.a, a2: h.a2, hs: [h] })
  }
  const grow = (hs) => hs.reduce((n, h) => n + (h.b2 - h.b) - (h.a2 - h.a), 0)
  const out = []
  let dO = 0, dT = 0, at = 0
  for (const c of clusters) {
    const cO = c.hs.filter((h) => h.ours), cT = c.hs.filter((h) => !h.ours)
    const o0 = c.a + dO, o1 = c.a2 + dO + grow(cO)
    const t0 = c.a + dT, t1 = c.a2 + dT + grow(cT)
    out.push(...O.slice(at, o0))
    if (!cT.length) out.push(...O.slice(o0, o1))
    else if (!cO.length) out.push(...T.slice(t0, t1))
    else {
      const o = O.slice(o0, o1), t = T.slice(t0, t1)
      if (o.length !== t.length || o.some((l, k) => l !== t[k])) return null // both changed these lines, differently
      out.push(...o)
    }
    at = o1
    dO += grow(cO)
    dT += grow(cT)
  }
  out.push(...O.slice(at))
  return out.join('\n')
}

/** A text's characters other than whitespace, and where each one is in the text. */
function solid(text) {
  const at = []
  for (let i = 0; i < text.length; i++) if (!/\s/.test(text[i])) at.push(i)
  return { chars: at.map((i) => text[i]).join(''), at }
}

/**
 * What `mergeLines` refused, with whitespace aside: a formatter re-indented or re-wrapped the file since. When `ours`
 * has the change already, it stays as it is. Else the change from `base` to `theirs` is found by its characters other
 * than whitespace, and made where `ours` has those. Null when it can't be placed for certain.
 */
function mergeLoose(ours, base, theirs) {
  if (place(ours, theirs, base)) return ours
  const edits = place(ours, base, theirs)
  if (!edits) return null
  let out = ours
  for (const [x, y, r] of edits.reverse()) out = out.slice(0, x) + r + out.slice(y)
  return out
}

/**
 * Where in `ours` the change from `base` to `theirs` goes, by its characters other than whitespace: [[from, to, text]]
 * in order. Only when `ours` differs from `base` in whitespace alone, or apart from that in one place away from the
 * change; a change of whitespace alone isn't placed. Null when it can't be placed for certain.
 */
function place(ours, base, theirs) {
  const b = solid(base), o = solid(ours)
  // Where `ours` changed `base` beyond whitespace: one run of base's characters, [from, to).
  let p = 0
  while (p < b.chars.length && p < o.chars.length && b.chars[p] === o.chars[p]) p++
  let s = 0
  while (s < b.chars.length - p && s < o.chars.length - p && b.chars[b.chars.length - 1 - s] === o.chars[o.chars.length - 1 - s]) s++
  const from = p, to = b.chars.length - s, shift = o.chars.length - b.chars.length
  const same = from === to && shift === 0
  const away = (k0, k1) => same || k1 < from || k0 > to
  const map = (k) => (k <= from ? k : k + shift)
  /** How many characters other than whitespace `base` has before offset `x`. */
  const before = (x) => {
    let lo = 0
    for (let hi = b.at.length; lo < hi; ) {
      const mid = (lo + hi) >> 1
      if (b.at[mid] < x) lo = mid + 1
      else hi = mid
    }
    return lo
  }
  const edits = []
  const B = base.split('\n'), T = theirs.split('\n')
  const offset = (lines, n) => lines.slice(0, n).reduce((x, l) => x + l.length + 1, 0)
  // Lines changed one for one are placed one by one, so ours' whitespace between them stays.
  const lines = hunks(B, T).flatMap((h) =>
    h.a2 - h.a === h.b2 - h.b ? Array.from({ length: h.a2 - h.a }, (_, k) => ({ a: h.a + k, a2: h.a + k + 1, b: h.b + k, b2: h.b + k + 1 })).filter((l) => B[l.a] !== T[l.b]) : [h],
  )
  for (const h of lines) {
    // The hunk's lines, narrowed to the characters that differ: base[x, y) became r.
    const bx = offset(B, h.a), by = Math.min(base.length, offset(B, h.a2))
    const tx = offset(T, h.b), ty = Math.min(theirs.length, offset(T, h.b2))
    let x = bx, y = by, u = tx, v = ty
    while (x < y && u < v && base[x] === theirs[u]) x++, u++
    while (x < y && u < v && base[y - 1] === theirs[v - 1]) y--, v--
    let r = theirs.slice(u, v)
    const k0 = before(x), k1 = before(y)
    if (k0 === k1) {
      // Nothing but whitespace taken out: an insertion, placed next to the character it follows or goes before.
      if (!/\S/.test(r)) continue
      if (!away(k0, k1)) return null
      const m = map(k0)
      if (x > 0 && /\S/.test(base[x - 1])) edits.push([o.at[m - 1] + 1, o.at[m - 1] + 1, r])
      else if (m < o.at.length) edits.push([o.at[m], o.at[m], r + base.slice(x, b.at[k0] ?? base.length)])
      else edits.push([ours.length, ours.length, r])
      continue
    }
    if (!away(k0, k1)) return null
    // Whitespace at either end of base's part that the change keeps stays as ours has it; whitespace the change took
    // out goes from ours too.
    const lead = base.slice(x, b.at[k0]), trail = base.slice(b.at[k1 - 1] + 1, y)
    let start = o.at[map(k0)], end = o.at[map(k1) - 1] + 1
    if (lead && r.startsWith(lead)) r = r.slice(lead.length)
    else if (lead) while (start > 0 && /\s/.test(ours[start - 1])) start--
    if (trail && r.endsWith(trail)) r = r.slice(0, r.length - trail.length)
    else if (trail) while (end < ours.length && /\s/.test(ours[end])) end++
    edits.push([start, end, r])
  }
  edits.sort((e, f) => e[0] - f[0])
  return edits.some((e, i) => i && e[0] < edits[i - 1][1]) ? null : edits
}

/**
 * 3-way merge of a file's texts: `ours` (the file now) with the change from `base` to `theirs` made in it. Null when
 * `ours` changed the same lines differently, so the change can't be made without writing over that. Whitespace that
 * a formatter changed in `ours` doesn't count: what line by line can't merge is tried again with it aside.
 */
export function merge(ours, base, theirs) {
  if (ours === base) return theirs
  if (base === theirs || ours === theirs) return ours
  return mergeLines(ours, base, theirs) ?? mergeLoose(ours, base, theirs)
}

const bare = (text) => text.replace(/\s+/g, '')

/** Whether `now` has the change from `before` to `after` already (whitespace aside): making it again changes nothing. */
export function has(now, before, after) {
  if (now === null || before === null || after === null) return now === after
  const m = merge(now, before, after)
  return m !== null && bare(m) === bare(now)
}

/** A file's text `now` with these edits of it taken back out, newest first; null where that can't be done. */
export function takeOut(now, edits) {
  let text = now
  for (const f of [...edits].reverse()) text = typeof text !== 'string' || f.before === null || f.after === null ? null : merge(text, f.after, f.before)
  return text
}

// ---------- What the person committed: git's own files, read, never git run

/** The repository `file` is in: its work tree, its git folder and the folder with its objects and refs; or null. */
function repo(file) {
  for (let dir = path.dirname(file); ; dir = path.dirname(dir)) {
    const dotgit = path.join(dir, '.git')
    try {
      // A linked worktree or a submodule has a file there that names its git folder.
      const git = fs.statSync(dotgit).isDirectory() ? dotgit : path.resolve(dir, /^gitdir: (.+)$/m.exec(fs.readFileSync(dotgit, 'utf8'))[1].trim())
      let common = git
      try {
        common = path.resolve(git, fs.readFileSync(path.join(git, 'commondir'), 'utf8').trim())
      } catch {}
      return { top: dir, git, common }
    } catch {}
    if (dir === path.dirname(dir)) return null
  }
}

const textOf = (file) => {
  try {
    return fs.readFileSync(file, 'utf8')
  } catch {
    return null
  }
}

/** The commit HEAD is at in the repository of `file`; null when there is none, or none yet. */
function head(file) {
  const g = repo(file)
  if (!g) return null
  let ref = textOf(path.join(g.git, 'HEAD'))?.trim() ?? ''
  for (let i = 0; i < 5 && ref.startsWith('ref: '); i++) {
    const name = ref.slice(5).trim()
    const packed = textOf(path.join(g.common, 'packed-refs'))?.split('\n').find((l) => l.endsWith(` ${name}`))?.split(' ')[0]
    ref = (textOf(path.join(g.git, name)) ?? textOf(path.join(g.common, name)) ?? packed ?? '').trim()
  }
  return /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(ref) ? ref : null
}

/** A loose object of the repository: its type and body; undefined when it isn't loose (packed) or can't be read. */
function object(g, id) {
  try {
    const raw = zlib.inflateSync(fs.readFileSync(path.join(g.common, 'objects', id.slice(0, 2), id.slice(2))))
    const space = raw.indexOf(0x20), nul = raw.indexOf(0)
    return { type: raw.subarray(0, space).toString(), body: raw.subarray(nul + 1) }
  } catch {
    return undefined
  }
}

/**
 * The text `file` has in the commit `id`: null when the commit has no such file, undefined when that can't be read
 * from loose objects (right after a commit, what it changed is loose; what a clone or `git gc` packed isn't read).
 */
function blob(file, id) {
  const g = repo(file)
  const commit = g && object(g, id)
  if (commit?.type !== 'commit') return undefined
  let at = /^tree ([0-9a-f]+)$/m.exec(commit.body.toString())?.[1]
  const size = id.length / 2
  for (const name of path.relative(g.top, file).split(path.sep)) {
    const tree = at && object(g, at)
    if (tree?.type !== 'tree') return undefined
    at = null
    // Each entry: "<mode> <name>\0" and the object's id, raw.
    for (let i = 0; i < tree.body.length; ) {
      const nul = tree.body.indexOf(0, i)
      if (tree.body.subarray(tree.body.indexOf(0x20, i) + 1, nul).toString() === name) at = tree.body.subarray(nul + 1, nul + 1 + size).toString('hex')
      i = nul + 1 + size
    }
    if (!at) return null
  }
  const b = object(g, at)
  return b?.type === 'blob' ? b.body.toString('utf8') : undefined
}

/** Whether the text `now` and `then` are the same but for whitespace. */
const alike = (now, then) => now === then || (now !== null && then !== null && bare(now) === bare(then))

export class History {
  /** `file`: where the stack is kept between dev server runs; none keeps it in memory only. */
  constructor(limit = 50, file = null) {
    this.limit = limit
    this.file = file
    /** Changes that are in, oldest first, and the ones undone since. */
    this.done = []
    this.undone = []
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (Array.isArray(saved.done) && Array.isArray(saved.undone)) Object.assign(this, { done: saved.done, undone: saved.undone })
    } catch {}
  }

  save() {
    if (!this.file) return
    try {
      fs.writeFileSync(this.file + '.tmp', JSON.stringify({ done: this.done, undone: this.undone }), { mode: 0o600 })
      fs.renameSync(this.file + '.tmp', this.file)
    } catch {}
  }

  /**
   * Records a change: its edits in the order they were made, [{ path, before, after }], absolute paths, text or null.
   * A file may have more than one. Only edits of files under `base` that really changed something count. A new
   * change ends what could be redone, as in an editor. `comments`: the IDs of the comments it made, for telemetry.
   */
  push(files, base, comments) {
    const kept = (Array.isArray(files) ? files : []).filter(
      (f) => f && inside(base, f.path) && f.before !== f.after && [f.before, f.after].every((t) => t === null || typeof t === 'string'),
    )
    if (!kept.length) return false
    this.committed()
    // Each edit notes the commit its file's repository was at, so a commit made later can be told from one before it.
    const ids = Array.isArray(comments) ? comments.filter((c) => typeof c === 'string').slice(0, 30) : []
    this.done.push(kept.map(({ path: p, before, after }) => ({ path: path.resolve(p), before, after, head: head(path.resolve(p)), ...(ids.length ? { comments: ids } : {}) })))
    if (this.done.length > this.limit) this.done.shift()
    this.undone = []
    this.save()
    return true
  }

  /**
   * Takes out the changes the person committed since: a commit newer than the one an edit was made at whose files have
   * the change, every file of it. Read from git's own files, cheaply (nothing to do while no HEAD moved); where git
   * can't be read that way (a packed object, no repository), the change stays. What was undone stays redoable: it
   * isn't in the files, so a commit can't hold it. Whether something is left to undo.
   */
  committed() {
    const heads = new Map()
    const at = (file) => (heads.has(file) ? heads.get(file) : heads.set(file, head(file)).get(file))
    const key = [...new Set(this.done.flat().map((f) => at(f.path)))].join(' ')
    if (key === this.seen) return this.done.length > 0
    this.seen = key
    // Newest first, each file as the commit has it with the committed changes found so far taken out again, as undo
    // would: a change a later committed one wrote over is in the commit too.
    const then = new Map()
    const text = (file) => (then.has(file) ? then.get(file) : then.set(file, at(file) ? blob(file, at(file)) : undefined).get(file))
    const kept = []
    for (const change of [...this.done].reverse()) {
      const files = new Map()
      for (const f of change) files.set(f.path, [...(files.get(f.path) ?? []), f])
      const committed = [...files].every(([file, edits]) => {
        const t = text(file)
        return t !== undefined && !edits.some((e) => e.head === at(file)) && has(t, edits[0].before, edits.at(-1).after)
      })
      if (!committed) kept.unshift(change)
      else for (const [file, edits] of files) then.set(file, takeOut(then.get(file), edits) ?? undefined)
    }
    if (kept.length !== this.done.length) (this.done = kept), this.save()
    return this.done.length > 0
  }

  undo() {
    this.committed()
    const r = step(this.done, this.undone, 'before', 'after')
    if (r.ok || r.reason === 'already') this.save()
    return r
  }

  redo() {
    const r = step(this.undone, this.done, 'after', 'before')
    if (r.ok || r.reason === 'already') this.save()
    return r
  }
}

/**
 * Moves the newest change of `from` to `to`: takes each of its edits back out of the file as it is now (undo, the
 * newest edit first), or makes it again (redo), from `expect` to `write`. Nothing is written unless every edit goes.
 * A change the files already have that way moves too, and says so (`already`): there was nothing to write.
 */
function step(from, to, write, expect) {
  const change = from.at(-1)
  if (!change) return { ok: false, reason: 'nothing' }
  const now = new Map()
  const text = (p) => (now.has(p) ? now.get(p) : read(p))
  for (const f of write === 'before' ? [...change].reverse() : change) {
    const cur = text(f.path)
    // A file the edit created or removed goes or comes back only while it is as the edit left it (whitespace aside).
    const next =
      cur === undefined ? undefined
        : f[write] === null || f[expect] === null ? (alike(cur, f[expect]) ? f[write] : alike(cur, f[write]) ? cur : undefined)
        : cur === null ? undefined
        : (merge(cur, f[expect], f[write]) ?? undefined)
    if (next === undefined) return { ok: false, reason: 'changed', file: path.basename(f.path) }
    now.set(f.path, next)
  }
  const files = [...now].filter(([p, t]) => t !== read(p))
  for (const [p, t] of files) {
    if (t === null) fs.rmSync(p, { force: true })
    else fs.mkdirSync(path.dirname(p), { recursive: true }), fs.writeFileSync(p, t)
  }
  to.push(from.pop())
  const names = [...new Set(change.map((f) => path.basename(f.path)))]
  const ids = change[0].comments ? { comments: change[0].comments } : {}
  return files.length ? { ok: true, files: names, ...ids } : { ok: false, reason: 'already', file: names[0], ...ids }
}
