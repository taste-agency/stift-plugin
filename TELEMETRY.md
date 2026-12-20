# What stift sends

stift is an alpha. To learn how it's used and to make it better, it can send data to the stift team, **but only after you said so**. Until you answer, nothing is sent: no events, no ID, nothing about you. It sends only from your machine's Node side (the dev server, `stift init`, and where you answer the question), never from your web page.

## Your answer

`/stift` asks once, in Claude Code's own dialog (in Pi, in Pi's), while it sets stift up. When an agent set stift up for you (https://getstift.vercel.app/install.md), the plugin asks in that same dialog the first time it listens to your app. `stift init`, `stift telemetry` and `stift codex` in your own terminal ask the same, in the same words:

> One question first. Can stift send its team data from your machine? It shows them how stift gets used and what to fix next. Your comments are included, and the team may use them to train stift's own models. stift takes out emails, keys and similar details before anything leaves your machine, and it never sends your files. A Yes counts for every project, a No only for this one. Type stift telemetry to change your answer: a No there stops sending from every project. Read the details at stift.ink/privacy.

- **Yes:** usage, structure and content, below, from every project on this machine but one where you answered No.
- **No:** nothing is sent from this project. The next project without an answer asks again. Once a Yes counts, setup doesn't ask again, and a No through `stift telemetry` stops sending from every project.

Everything is sent to the stift team's PostHog project in the EU.

If you close the dialog without an answer, nothing is stored and nothing is sent; `/stift` says so. The Claude Code desktop app shows no such dialog: there nothing is sent until you run `stift telemetry`. Run `stift telemetry` in a project to see your answer there and change it. Each event waits in `~/.stift/telemetry-queue/` until PostHog took it, at most 500 of them: one it didn't take (you were offline, say) or one still on its way when you stopped the dev server goes the next time stift sends, unless you answered No since. When `stift init` runs before you answered, as when `/stift` asks while it sets stift up, what it would send about that setup is kept in `~/.stift/telemetry-pending.json`: it goes with your Yes, and a No deletes it. Answers are kept on this machine in `~/.stift/telemetry.json`, a No under a hash of the project's folder, so the file names no project. An agent (Amp, Claude Code with `-p` or the Agent SDK, CI) can't answer for you: when one sets stift up, nothing is sent until you answer yourself.

An answer given to stift's earlier question stays as it was: *Usage counts* sends usage and structure only, never content, and *Usage counts and your comments* sends what a Yes sends. Each event says which question's wording its answer was given to.

## What

- **Usage:** your Yes (where you gave it, such as Claude Code or `stift telemetry`, and the answer it replaced), each `stift init` after it (the build tool, the package manager, whether it set stift up for the first time, whether you, an agent or the plugin ran it, and how it ended), sessions (start, end, how long, and how many of each event below stift sent during one), Connect on the page (which coding agent, and whether a session listened, one opened, or the plugin had to be installed), comments, held comments, how each comment's turn went (also whether an error ended it or you interrupted it), text edited in place, images replaced, files attached to a comment, undo and redo (and whether an undo cancelled a comment before its turn ended, or a redo sent it again), comments sent again because the session working on them went away, and errors stift caught (their type, what stift was doing, and where in the code they happened, with home folders taken out of the paths). With each: your operating system, the versions of Node, Claude Code and stift, and the coding agent the project's session runs in, or its last one ran in (such as Claude Code). Held comments, text edits, images, attachments, undo and redo also name the build tool (Vite or Next.js).
- **Structure:** the HTML tag a comment points at (and how many elements it is about), file types, the size of an image you put in place of one and whether stift wrote it into the code itself, how many files you attached to a comment with their types (by extension) and total size, never their names or contents, how many files a change touched, how many MCP tool calls a turn made (not counting the editor's own server or helpers that only read, such as Context7 or Playwright), with the server's name only for a known public one (PostHog, Figma, Storybook, Sanity, Contentful, Storyblok, Lokalise, Crowdin, Phrase, GitHub, Linear, Notion, Sentry, Vercel, Supabase, Stripe) and never a call's input or output, whether a comment carried a value set with a control, and whether the page's word recognition model ran.
- **Content** (with a Yes, never with an earlier *Usage counts*): the text of each comment, and the message of each error stift caught, which can quote your code. **It can include snippets of your source code.** With it, for the element the comment points at (the first, when it is about several): its HTML tag, the name of the component file that renders it (such as `Hero`, without its folder), and only for the style properties the comment's words name or a control in it sets: what stift recognized in the words, the value it offered, the value you set, the element's value before, and the design tokens (CSS custom properties such as `--space-4`) those values use or are nearest to, with their values. After Claude's turn, for the same element: the style properties whose value the turn changed, each with its value before and after and the tokens involved (none when it changed none). Each comment gets a random ID, sent with these, with how its turn went, with an image you replaced, and with every undo or redo of its change, also one stift refused; a comment on an element you commented on before carries the earlier comment's ID. Nothing else about the page or its styles. The ID pairs each comment with the change it led to and whether you kept it, undid it or redid it, which is what the team trains stift's own models on: they learn how words in comments map to style changes in real apps.
- **Identity:** a random ID made on this machine when you say Yes, kept in the same file. It is never sent from a project where you answered No. Every event carries it, so the events of one machine can be told apart from another's. stift never sends your name, your email or the ID of your Claude account.
- **Who sent it:** every event says whether it came from a test run, from the stift team, or from anyone else, so the team can leave its own runs out. A test run is one an agent drives (Amp, Claude Code with `-p` or the Agent SDK, CI), marked with which agent it was, or one that sends to another PostHog project, as stift's tests do. The team's runs come from a person in a stift source checkout, on a machine the team marked with `stift telemetry --internal`, or with `STIFT_INTERNAL=1` set, as the team's own checks of an installed stift do. Runs an agent drives never send comment text, whatever you answered.

Before sending, stift removes text that looks like secrets or credentials, email addresses, URLs and home folder paths from content, and shortens long text. Don't put secrets into comments anyway.

## Names

What the data above is called in PostHog, to look it up by:

- **Events:** `consent_answered`, `setup`, `session_start`, `session_end`, `connect`, `comment_created`, `comment_held`, `comment_outcome`, `wake_requeued`, `text_edit`, `image_replaced`, `files_attached`, `element_changed`, `undo`, `redo`, `$exception`.
- **On every event:** `product` (always `stift-next`), `stift_version`, `coding_agent` (the session's coding agent, such as `claude-code`, `codex` or `pi`, once one is known), `audience` (`external`, `internal` or `test`), `agent` (only on a test run: the agent that drives it, such as `amp` or `ci`), `side` (the part of stift that sent it), `os`, `node`, `claude_code_version` (when Claude Code started the process), `telemetry_level`, `consent_version` and `$geoip_disable`.

The random ID is each event's `distinct_id`. The dev server's events and `setup` also name the build tool, as `framework`, and `connect` names the agent it opened as `connect_agent`.

## What for

To run, understand and improve stift, **including training and evaluating stift's own AI models**. Only the stift team can see it; we don't share or sell it, or publish anything that identifies you, your company or your code.

## Where

PostHog, on its EU cloud (Frankfurt). PostHog processes it on our behalf under a data processing agreement (Art. 28 GDPR). Every event asks PostHog not to look up where it came from, and PostHog doesn't keep your IP address. PostHog's AI features are off for this data. PostHog keeps each event for 24 months, then deletes it.

## Turning it off

- Run `stift telemetry` and answer **No**: nothing more is sent from any project.
- Set `DO_NOT_TRACK=1` or `STIFT_TELEMETRY=0` in your environment: nothing is sent, whatever you answered.

## Questions or deletion

Email info@tasteand.agency to ask what we hold about you or to have it deleted, with the ID from `~/.stift/telemetry.json`, so we can find it. The privacy notice at https://stift.ink/privacy gives the legal basis and all your rights.
