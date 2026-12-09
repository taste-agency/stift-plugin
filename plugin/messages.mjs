// The messages between the page, the dev server and the plugin's mod, defined once. The dev server (dev.mjs) and the
// mod (hooks/register.js) both import this file, and the page (overlay.js) sends and reads the shapes below. It imports
// nothing, so the mod, which runs inside Claude Code, can load it too.
//
//   page → dev server    POST /@stift/comment   PageComment, answered { n } (200) or { held: true } (202)
//                        POST /@stift/image     PageImage (Replace image), answered as a comment is, with `file` (200)
//                        POST /@stift/outcome   Outcome, after a comment's turn, for telemetry; answered {}
//                        POST /@stift/undo, /@stift/redo   no body, answered with a StepAnswer
//                        POST /@stift/connect   no body: Connect Claude opens a session in the project (dev.mjs, connect)
//   dev server → page    the state, on Vite's hot-reload socket (`stift:state`) or Next.js's event stream: PageState
//   mod → dev server     GET  /@stift/next      the long poll, answered with a NextAnswer
//                        POST /@stift/session   a SessionEvent, answered with a SessionAnswer
//
// The mod finds the dev server by its marker (devserver.mjs): a Marker. Its two routes need the marker's token in
// TOKEN_HEADER; the page's routes need none, but only the page's own origin on this machine gets in (dev.mjs, allowed).

/** Where the mod polls. */
export const NEXT = '/@stift/next'
/** Where the mod reports. */
export const SESSION = '/@stift/session'
/** The header that carries the marker's token. */
export const TOKEN_HEADER = 'x-stift-token'

/**
 * A running dev server's marker, ~/.stift/<hash>.dev (devserver.mjs, serving).
 * @typedef {object} Marker
 * @property {number} pid      the dev server's process
 * @property {string} url      where the page is
 * @property {string} root     the app's folder
 * @property {string} [version] the package the dev server loaded (0.7.0 and later): `stift init` compares it with the installed one
 * @property {string} api      the origin of NEXT and SESSION: the dev server's own on Vite, stift's 127.0.0.1 server on Next.js
 * @property {string} token    TOKEN_HEADER's value
 */

/**
 * One element a comment is about, as the page describes it (overlay.js, describe).
 * @typedef {object} Target
 * @property {string} [tag]      its tag name
 * @property {string} [text]     its text, cut short
 * @property {string} [html]     its opening tag
 * @property {string} [src]      where it is written: `file:line:column` from the dev server's root (data-stift-src)
 * @property {string[]} [inside] where the components around it are used, the same way
 * @property {{ file: string, rule: string }[]} [styles]  the CSS rules that style it, each with its file
 * @property {string} [computed] its computed values that matter, in one line
 */

/**
 * A comment from the page (POST /@stift/comment). A text edit the dev server can't write itself becomes one too, with
 * its one element as `target`.
 * @typedef {object} PageComment
 * @property {string} text          what should change
 * @property {string} [page]        the page's path and query
 * @property {Target[]} [targets]   every element it is about, in the order they were selected
 * @property {Target} [target]      the one element of a text edit
 * @property {boolean} [pinned]     values in [brackets] were set with a control
 * @property {string} [l2]          whether the page's word model ran, for telemetry
 * @property {string} [id]          the page's ID for the comment, `c_…` (telemetry.mjs, commentId): it joins the comment's telemetry events and its undo entry
 * @property {string} [againOf]     the ID of the last comment on the same element, for telemetry
 * @property {object} [snapshot]    what the comment touches on its first element (typing.js, snapshot), for telemetry with comment text only
 * @property {PageFile[]} [files]   files attached in the prompt, in the order of their chips: `[file 1]`, `[file 2]`… in `text`
 */

/**
 * A file attached to a comment or to Replace image (dropped on the prompt, pasted, or chosen with its picker). The dev
 * server saves it in the app (dev.mjs, attached) before the comment is queued or held, and the brief names where. Like
 * a replaced image it is part of the comment's change, for undo, and it goes when the turn ends unless a file the turn
 * changed names it or the turn ran a shell command. At most 10 per comment, each up to 10 MB and 20 MB in all (dev.mjs, MAX_FILES and MAX_ATTACHED).
 * @typedef {object} PageFile
 * @property {string} name          the file's name: the saved file keeps it, cleaned up, and its extension says its kind (dev.mjs, FILES)
 * @property {string} [type]        its MIME type, for a name without a known extension (a pasted image)
 * @property {string} data          its bytes, base64
 */

/**
 * An image picked on the page in place of one (Replace image, POST /@stift/image). The dev server saves it in the app
 * (dev.mjs, folderFor), and a comment with the file's path goes to the session as a PageComment would. The file is part
 * of that comment's change: undo removes it with the session's edits, redo writes it again (history.mjs, binary edits).
 * Answered like a comment, plus `file`, where it was saved from the dev server's root.
 * @typedef {object} PageImage
 * @property {string} type          its MIME type: image/png, jpeg, gif, webp, avif or svg+xml
 * @property {string} [name]        the picked file's name, which the saved file is named after
 * @property {string} data          its bytes, base64, at most 10 MB (dev.mjs, MAX_IMAGE)
 * @property {string} [src]         the URL of the image it replaces: the saved file goes beside that file when the app serves it from one
 * @property {string} [text]        what the person typed in the prompt, if anything
 * @property {ImageFit} [fit]       how it fits the element's slot, as the Fit row had it when it went
 * @property {string} [page]        the page's path and query
 * @property {Target} [target]      the element whose image it replaces
 * @property {string} [id]          the comment's ID, as a PageComment's
 * @property {string} [againOf]     as a PageComment's
 * @property {PageFile[]} [files]   as a PageComment's
 */

/**
 * How a picked image fits the slot of the one it replaces (overlay.js, the Fit row): the brief pins it as
 * `[fill · 320×180 · focus 50% 50%]` (dev.mjs, slot). Sizes in CSS pixels, as the page showed them.
 * @typedef {object} ImageFit
 * @property {'fill'|'fit'|'ratio'} mode   Fill: cover the slot (object-fit: cover); Fit: contain; Image ratio: the
 *                                         same width, the height the new image's shape gives
 * @property {number} width                the size it ships at
 * @property {number} height
 * @property {[number, number]} focus      object-position (or background-position), in percent: 50 50, centered
 * @property {boolean} [background]        the element shows the image as its CSS background
 * @property {{ width: number, height: number, ratio?: string, fit?: string, position?: string, radius?: string }} frame
 *                                         the slot as it showed before: its size, ratio (16:9), object-fit (or
 *                                         background-size), object-position (or background-position), border-radius
 * @property {{ width: number, height: number, ratio?: string }} [image]   the picked image's own size and ratio
 */

/**
 * What a comment's turn changed on its first element, as the page read it after the turn (typing.js, changed): the
 * properties whose value changed, before and after, with their tokens. Telemetry with comment text only (TELEMETRY.md).
 * @typedef {object} Outcome
 * @property {string} id            the comment's ID, as its PageComment had it
 * @property {{ prop: string, before?: string, after?: string, tokens?: object }[]} changes  none when the turn changed none of them
 */

/**
 * The answer to undo or redo (history.mjs, step). `reason`: `nothing` to step, `busy` while a session writes (dev.mjs),
 * `changed` when something else changed the same lines since (`file` says where), `already` when the files already
 * were that way, `dropped` when the same key pressed again on a refused step took it off its stack. `comments`: the
 * IDs of the comments that made the change, when it came from a comment's turn.
 * @typedef {object} StepAnswer
 * @property {boolean} ok
 * @property {'nothing' | 'busy' | 'changed' | 'already' | 'dropped'} [reason]
 * @property {string[]} [files]     the files' names, when it wrote
 * @property {string} [file]
 * @property {string[]} [comments]
 */

/**
 * What the page is told, now and on every change.
 * @typedef {object} PageState
 * @property {boolean} listening    a session's mod polls
 * @property {{ text: string, busy: boolean, ok: boolean } | null} activity  the line about the work; `ok: false` when it failed
 * @property {{ top?: string, note?: string, label?: string, state?: string, file?: string } | null} [doing]  the session's step, for the tab (activity.mjs)
 * @property {Edit[]} [edits]      what the running comment's turn edits, for the page's outlines (affected.js); empty between turns
 * @property {boolean} undo         there is a change to undo
 * @property {boolean} redo         there is one to redo
 * @property {true} [ended]         no session listens, and one did since the dev server started: the page says it ended
 * @property {true} [noPlugin]      no session listens, and Claude Code here hasn't installed the plugin (at user scope
 *                                  or for this folder): the page's Connect Claude installs it first (dev.mjs, connect)
 */

/**
 * One edit tool call of a comment's turn, as the dev server reads it before the tool writes (comments.mjs, noteEdit).
 * Lines are 1-based and inclusive, [from, to].
 * @typedef {object} Edit
 * @property {number} id             numbers the edits, so the page tells a new one from one it has seen
 * @property {string} [tool]         the tool call's ID
 * @property {string} file           from the project folder
 * @property {[number, number][]} now    the lines it changes in the file as it is before it writes
 * @property {[number, number][]} turn   the lines the turn changed in the file, from before its first edit of it to after this one
 * @property {string[]} [selectors]  a plain stylesheet's: the selectors of the rules on those lines
 * @property {string[]} [importers]  a module without JSX, on Vite: the JSX files that import it
 * @property {boolean} written       the tool ran: the page renders `turn` now
 */

/**
 * The answer to one long poll. With `text`, a turn's prompt: the comments `n` it is for. Without, the poll ended empty
 * (after a while, or because a newer poll of the same session took its place) and the mod polls again; `other`: another
 * session is the newest and takes the comments.
 * @typedef {object} NextAnswer
 * @property {string} version       the package's version
 * @property {string} [text]        the prompt for the session (comments.mjs, take)
 * @property {number[]} [n]         the comments' numbers
 * @property {boolean} [wait]       nothing this time
 * @property {boolean} [other]      another session takes the comments
 */

/**
 * What the mod reports (POST /@stift/session); each also carries `session`, its session's ID.
 * @typedef {{ kind: 'hello' }} Hello  the mod is about to poll: the session listens from now on, before its first poll arrives
 * @typedef {{ kind: 'bye' }} Bye  the session ends: what it worked on goes to the next one
 * @typedef {{ kind: 'dropped' }} Dropped  Claude Code refused the comment's prompt (the person's Esc stands): the mod tries again
 * @typedef {{ kind: 'turn', comment: boolean, turn: string, prompt?: string }} Turn  a turn starts: the comment's (`comment`), or the person's with its prompt
 * @typedef {{ kind: 'tool', phase: 'pre' | 'post', tool: string, id?: string, input: object, comment: boolean, failed?: boolean, response?: object }} Tool
 *   a tool call, before it runs or after
 * @typedef {{ kind: 'end', comment: boolean, turn: string, interrupted?: boolean, failed?: boolean, stale?: boolean, last?: string }} End
 *   a turn ends: `interrupted` by the person (Esc: their next message goes on with it), `failed` on an error, `stale`: an
 *   interrupted comment's turn the person didn't go on with in time (register.js, INTERRUPTED_MS), over now; `last`:
 *   the end of Claude's last text, whose ▶ line says what it did with the comment
 * @typedef {Hello | Bye | Dropped | Turn | Tool | End} SessionEvent
 */

/**
 * The answer to a report: `deny` refuses a tool call that is about to run (comments.mjs, forbidden).
 * @typedef {{ deny?: string }} SessionAnswer
 */

const str = (v) => typeof v === 'string'
const obj = (v) => (typeof v === 'object' && v !== null && !Array.isArray(v) ? v : undefined)

/** A report as the dev server takes it: the SessionEvent in `body`, its fields checked, or null for anything else. */
export function readEvent(body) {
  const e = obj(body)
  switch (e?.kind) {
    case 'hello':
    case 'bye':
    case 'dropped':
      return { kind: e.kind }
    case 'turn':
      return { kind: 'turn', comment: e.comment === true, turn: str(e.turn) ? e.turn : '', ...(str(e.prompt) && { prompt: e.prompt }) }
    case 'tool':
      if (!str(e.tool)) return null
      return {
        kind: 'tool',
        phase: e.phase === 'post' ? 'post' : 'pre',
        tool: e.tool,
        ...(str(e.id) && { id: e.id }),
        input: obj(e.input) ?? {},
        comment: e.comment === true,
        failed: e.failed === true,
        response: obj(e.response) ?? {},
      }
    case 'end':
      return { kind: 'end', comment: e.comment === true, turn: str(e.turn) ? e.turn : '', interrupted: e.interrupted === true, failed: e.failed === true, stale: e.stale === true, last: str(e.last) ? e.last.slice(-4000) : '' }
  }
  return null
}

/** A poll's answer as the mod takes it: a NextAnswer, with `text` only when it is a prompt. */
export function readNext(body) {
  const a = obj(body) ?? {}
  return { version: str(a.version) ? a.version : '', ...(str(a.text) && a.text && { text: a.text, n: Array.isArray(a.n) ? a.n.filter(Number.isInteger) : [] }), wait: a.wait === true, other: a.other === true }
}
