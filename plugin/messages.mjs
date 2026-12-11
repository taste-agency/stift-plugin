// The messages between the page, the dev server and the plugin's mod, defined once. The dev server (dev.mjs) and the
// mod (hooks/register.js) both import this file, and the page (overlay.js) sends and reads the shapes below. It imports
// nothing, so the mod, which runs inside Claude Code, can load it too.
//
//   page → dev server    POST /@stift/comment   PageComment, answered { n } (200) or { held: true } (202)
//                        POST /@stift/image     PageImage (Replace image), answered { applied: true, file } when written, else as a comment is, with `file`
//                        POST /@stift/fit       PageFit (an image's zoom and position chips, sent alone), answered { applied: true } when written, else as a comment is
//                        POST /@stift/outcome   Outcome, after a comment's turn, for telemetry; answered {}
//                        POST /@stift/drafts    PageDrafts: the drafts kept on disk (drafts.mjs), answered { drafts: Draft[] } or {}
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
 * @property {boolean} [hides] it watches the app's hidden switch (/stift:hide): a dev server without it can't hide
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
 * @property {DraftSent} [draft]    the prompt as it was, kept on disk (drafts.mjs) for ⌘Z to bring back; not part of the comment
 * @property {boolean} [own]        stift wrote it from an action (⌘D, Backspace; the dev server's own for an image's zoom
 *                                  and position it can't write, and for Fix in Claude): ⌘Z takes the action back on the
 *                                  page instead of opening it in the prompt (Cancelled `own`)
 */

/**
 * The prompt of a comment as it went (overlay.js, keepDraft), with PageComment or PageImage `draft`.
 * @typedef {object} DraftSent
 * @property {{ text: string, marks: number[], chips: Record<string, string>[] }} doc   its words and chips (editor.js, save); a file's chip has `att`
 * @property {({ src: string, i: number, path: number[] } | null)[]} locs   where its elements were (overlay.js, locate)
 * @property {{ copies: number }} [act]   stift's own comment from ⌘D (`copies` of each element) or Backspace (0: removed),
 *                                  which ⌘⇧Z does again on the page (StepAnswer `act`); its `doc` is null
 */

/**
 * The page asks for kept drafts, or changes one (dev.mjs, draftsRoute). `ids`: those; `page`: the cancelled ones sent
 * from that page (path and query), to open again after a reload; `id`: that one left the prompt (`cancelled: false`)
 * or was edited there (`doc`, and `files` attached since, PageFiles by their chips' `att`), and where its elements are
 * now (`locs`, also when it moved to others).
 * @typedef {object} PageDrafts
 * @property {string[]} [ids]
 * @property {string} [page]
 * @property {string} [id]
 * @property {boolean} [cancelled]
 * @property {DraftSent['doc']} [doc]
 * @property {Record<string, PageFile>} [files]
 * @property {DraftSent['locs']} [locs]
 */

/**
 * A kept draft, as the page takes it back: files and image with their bytes, base64.
 * @typedef {object} Draft
 * @property {string} id
 * @property {string} page
 * @property {string} text          what the prompt said, as Markdown
 * @property {string[]} targets     its elements' stamps
 * @property {DraftSent['doc'] | null} doc
 * @property {DraftSent['locs']} locs
 * @property {Record<string, PageFile>} files   by their chips' `att`
 * @property {PageFile | null} image  a picked image
 * @property {boolean} [cancelled]  ⌘Z cancelled it, and it waits in the prompt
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
 * An image picked on the page in place of one (Replace image, POST /@stift/image), sent as soon as it is picked. The
 * dev server saves it in the app (dev.mjs, folderFor). With no `text` or files, `at` where it is written and the slot kept
 * (`fit.keeps`), it points the element at the file itself (text.mjs, applyImageEdit), and the file and
 * that edit are one step for undo, answered { applied: true, file }. Else a comment with the file's path goes to the
 * session as a PageComment would, and the file is part of that comment's change: undo removes it with the session's
 * edits, redo writes it again (history.mjs, binary edits). Answered like a comment, plus `file`, where it was saved
 * from the dev server's root.
 * @typedef {object} PageImage
 * @property {string} type          its MIME type: image/png, jpeg, gif, webp, avif or svg+xml
 * @property {string} [name]        the picked file's name, which the saved file is named after
 * @property {string} data          its bytes, base64, at most 10 MB (dev.mjs, MAX_IMAGE)
 * @property {string} [src]         the URL of the image it replaces: the saved file goes beside that file when the app serves it from one
 * @property {string} [text]        what the person typed in the prompt, if anything
 * @property {ImageFit} [fit]       the element's slot, which the picked image covers
 * @property {ImageAt} [at]         the element that shows it, when it has a stamp of its own: where to write it
 * @property {Record<string, string>} [styles]   CSS to write with it there (object-fit or background-size: cover), as the page shows it
 * @property {string} [page]        the page's path and query
 * @property {Target} [target]      the element whose image it replaces
 * @property {string} [id]          the comment's ID, as a PageComment's
 * @property {string} [againOf]     as a PageComment's
 * @property {PageFile[]} [files]   as a PageComment's
 * @property {DraftSent} [draft]    as a PageComment's
 */

/**
 * The slot of the image a picked one replaces (overlay.js, pickImage): the picked image covers it, centered, and the
 * brief pins it as `[cover · 320×180]` (dev.mjs, slot). Sizes in CSS pixels, as the page showed them.
 * @typedef {object} ImageFit
 * @property {number} width                the slot's size
 * @property {number} height
 * @property {boolean} [background]        the element shows the image as its CSS background
 * @property {boolean} [keeps]             the element keeps its size with the new image without anything pinned
 * @property {string} [was]                how the old image filled it: its object-fit (or background-size)
 */

/**
 * Where an image is written (text.mjs, applyImageEdit): the element that shows it (an <img>, or a box with a background
 * image) by its own stamp, or, without one (next/image renders the <img>), the closest stamped element around it.
 * @typedef {object} ImageAt
 * @property {string} src           `file:line:column` (data-stift-src)
 * @property {string} tag           the element's tag
 * @property {boolean} [own]        the stamp is the element's own; else it is around it, which then holds exactly one element with a `src`
 */

/**
 * The image's zoom and position, changed with its chips (typing.js) and sent with nothing else (POST /@stift/fit):
 * object-fit and object-position, plus transform: scale(), transform-origin and clip-path: inset() for a zoom past
 * cover; or background-size and background-position.
 * Written at `at` when the element's own JSX holds its styles plainly (text.mjs, applyImageEdit), one step for undo;
 * else a comment asks the session for exactly these values.
 * @typedef {object} PageFit
 * @property {Record<string, string>} styles   the CSS properties and their values
 * @property {ImageAt} [at]         as PageImage's
 * @property {string} [page]        the page's path and query
 * @property {Target} [target]      the element
 * @property {string} [id]          the comment's ID, when it becomes one
 */

/**
 * What a comment's turn changed on its first element, as the page read it after the turn (typing.js, changed): the
 * properties whose value changed, before and after, with their tokens. Telemetry with comment text only (TELEMETRY.md).
 * @typedef {object} Outcome
 * @property {string} id            the comment's ID, as its PageComment had it
 * @property {{ prop: string, before?: string, after?: string, tokens?: object }[]} changes  none when the turn changed none of them
 */

/**
 * The answer to undo or redo (dev.mjs, followSession `step`; history.mjs, step). `reason`: `nothing` to step,
 * `changed` when something else changed the same lines since (`file` says where), `already` when the files already
 * were that way, `dropped` when the same key pressed again on a refused step took it off its stack. A cancel the
 * session refused: `typed` when a message the person sent Claude Code is part of the comment's turn, `unreachable`
 * when the session working on it doesn't answer, `plugin` when its plugin or Claude Code is too old to stop a turn,
 * `ended` when its turn ended but its change hasn't reached the stack yet, `refused` when Claude Code didn't stop it. `comments`: the IDs of the comments that made the change, or that it cancelled or sent
 * again.
 * @typedef {object} StepAnswer
 * @property {boolean} ok
 * @property {'nothing' | 'changed' | 'already' | 'dropped' | 'typed' | 'unreachable' | 'plugin' | 'ended' | 'refused'} [reason]
 * @property {string[]} [files]     the files' names, when it wrote
 * @property {string} [file]
 * @property {string[]} [comments]
 * @property {Cancelled} [cancelled]  undo cancelled a comment that wasn't done (held, queued or at work), which redo sends again
 * @property {string | null} [resent]  redo sent a cancelled comment again: its ID
 * @property {{ copies: number, locs: DraftSent['locs'] }} [act]  the one it sent again is stift's own from ⌘D or
 *                                  Backspace (DraftSent `act`): the page that pressed ⌘⇧Z, alone, shows it done again at once
 */

/**
 * A comment ⌘Z cancelled, for the page to show again (overlay.js, drafts): as it was sent. One stift wrote from an
 * action (`own`) isn't shown: the page takes the action back.
 * @typedef {object} Cancelled
 * @property {string} [id]          its PageComment `id`
 * @property {string} text          its text as sent
 * @property {string} [page]        the page's path and query it was sent from
 * @property {string[]} targets     its elements' `src` stamps
 * @property {true} [own]           stift wrote it from an action (PageComment `own`)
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
 * @property {boolean} hidden       stift's UI is hidden on the page: no tab, no outline, no keys taken (the config's
 *                                  `hidden`, or /stift:hide; dev.mjs, hiding). The page shows nothing until it hears the
 *                                  first state, so an app that starts hidden never shows the tab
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
 * The answer to one long poll. With `text`, a turn's brief: the comments `n` it is for. Without, the poll ended empty
 * (after a while, or because a newer poll of the same session took its place) and the mod polls again; `other`: another
 * session is the newest and takes the comments.
 * @typedef {object} NextAnswer
 * @property {string} version       the package's version
 * @property {string} [text]        the brief for the session (comments.mjs, take)
 * @property {string} [line]        the comment's own line, `stift #n: "…"` (comments.mjs, commentLine): the mod submits
 *                                  it as the turn's prompt, the only text the conversation shows, and hands Claude `text`
 *                                  as that turn's context through the plugin's UserPromptSubmit hook (brief.mjs). A mod
 *                                  older than that hook submits `text` itself; a dev server from before `line` sends
 *                                  none, and the mod then submits `text` too
 * @property {number[]} [n]         the comments' numbers
 * @property {boolean} [wait]       nothing this time
 * @property {boolean} [other]      another session takes the comments
 * @property {boolean} hidden       stift's UI is hidden on the page (PageState): the band says so. A switch ends the poll
 *                                  early, so the session hears it at once
 * @property {number} [cancel]      the page cancelled comment `cancel` (⌘Z): the mod stops its turn, or drops it before
 *                                  its turn starts, and reports how that went with a Cancel. Asked only of a mod whose
 *                                  poll says it can (`cancel=1` in NEXT's query).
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
 * @typedef {{ kind: 'cancel', n: number, ok: boolean, started?: boolean, reason?: string }} Cancel
 *   how the mod's cancel of comment `n` went (NextAnswer `cancel`): `ok` when nothing of it runs now; `started` whether
 *   its turn ran (absent: the mod doesn't know of it); `reason` when it didn't: `typed`, a message the person sent
 *   Claude Code is part of the turn, `ended`, its turn ended already (its End may still be on its way), `plugin`, this
 *   Claude Code can't stop a turn (no turn.abort), or `refused`, Claude Code didn't stop it
 * @typedef {Hello | Bye | Dropped | Turn | Tool | End | Cancel} SessionEvent
 */

/**
 * The answer to a report: `deny` refuses a tool call that is about to run (comments.mjs, forbidden); `hidden`, in the
 * answer to `hello`, whether stift's UI is hidden on the page (PageState).
 * @typedef {{ deny?: string, hidden?: boolean }} SessionAnswer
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
    case 'cancel':
      if (!Number.isInteger(e.n)) return null
      return { kind: 'cancel', n: e.n, ok: e.ok === true, ...(typeof e.started === 'boolean' && { started: e.started }), ...(str(e.reason) && { reason: e.reason.slice(0, 40) }) }
    case 'end':
      return { kind: 'end', comment: e.comment === true, turn: str(e.turn) ? e.turn : '', interrupted: e.interrupted === true, failed: e.failed === true, stale: e.stale === true, last: str(e.last) ? e.last.slice(-4000) : '' }
  }
  return null
}

/** A poll's answer as the mod takes it: a NextAnswer, with `text` (and `line`) only when it is a brief. */
export function readNext(body) {
  const a = obj(body) ?? {}
  return { version: str(a.version) ? a.version : '', ...(str(a.text) && a.text && { text: a.text, n: Array.isArray(a.n) ? a.n.filter(Number.isInteger) : [], ...(str(a.line) && a.line && { line: a.line }) }), wait: a.wait === true, other: a.other === true, hidden: a.hidden === true, ...(Number.isInteger(a.cancel) && { cancel: a.cancel }) }
}
