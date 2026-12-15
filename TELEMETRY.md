# What stift sends

stift is an alpha. To learn how it's used and to make it better, it can send data to the stift team, **but only after you said so**. Until you answer, nothing is sent: no events, no ID, nothing about you. It sends only from your machine's Node side (the dev server, and `stift init`), never from your web page.

## Your answer

`/stift` asks once, in Claude Code's own dialog, while it sets stift up. When an agent set stift up for you (https://getstift.vercel.app/install.md), the plugin asks in that same dialog the first time it listens to your app. `stift telemetry` in your own terminal asks the same, in the same words, with the same three answers:

> One question first. Can stift send its team some data? It shows them how stift gets used and what to prioritize next. It may also be used to train AI models. Nothing is sent until you pick.
> Details: https://getstift.vercel.app/telemetry.md

- **No:** nothing is sent.
- **Usage counts:** usage and structure, below; never the text of your comments.
- **Usage counts and your comments (can include code):** that, the text of each comment, and what it changes on the element it points at.

Everything is sent to the stift team's PostHog project in the EU. The team may use it to improve stift and to train AI models.

If you close the dialog without one of the three, nothing is stored and nothing is sent; `/stift` says so. The Claude Code desktop app shows no such dialog: there nothing is sent until you run `stift telemetry`. Run `stift telemetry` to see your answer and change it. It's kept on this machine in `~/.stift/telemetry.json`. An agent (Amp, Claude Code with `-p` or the Agent SDK, CI) can't answer for you: when one sets stift up, nothing is sent until you answer yourself.

## What

- **Usage:** sessions (start, end, how long, and how many of each event below stift sent during one), comments, held comments, text edited in place, images replaced, files attached to a comment, undo and redo, and comments sent again because the session working on them went away. With each: your operating system and the versions of Node, Claude Code and stift. Held comments, text edits, images, attachments, undo and redo also name the build tool (Vite or Next.js).
- **Structure:** the HTML tag a comment points at (and how many elements it is about), file types, the size of an image you put in place of one and whether stift wrote it into the code itself, how many files you attached to a comment with their types (by extension) and total size, never their names or contents, how many files a change touched, how many MCP tool calls a turn made (not counting the editor's own server or helpers that only read, such as Context7 or Playwright), with the server's name only for a known public one (PostHog, Figma, Storybook, Sanity, Contentful, Storyblok, Lokalise, Crowdin, Phrase, GitHub, Linear, Notion, Sentry, Vercel, Supabase, Stripe) and never a call's input or output, whether a comment carried a value set with a control, and whether the page's word recognition model ran.
- **Content** (only with *Usage counts and your comments*): the text of each comment. **It can include snippets of your source code.** With it, for the element the comment points at (the first, when it is about several): its HTML tag, the name of the component file that renders it (such as `Hero`, without its folder), and only for the style properties the comment's words name or a control in it sets: what stift recognized in the words, the value it offered, the value you set, the element's value before, and the design tokens (CSS custom properties such as `--space-4`) those values use or are nearest to, with their values. After Claude's turn, for the same element: the style properties whose value the turn changed, each with its value before and after and the tokens involved (none when it changed none). Each comment gets a random ID, sent with these, with how its turn went, with an image you replaced, and with an undo or redo of its change; a comment on an element you commented on before carries the earlier comment's ID. Nothing else about the page or its styles. It is used to learn how words in comments map to style changes in real apps.
- **Identity:** a random ID made on this machine when you say yes, kept in the same file and deleted when you say No. Every event carries it, so the events of one machine can be told apart from another's. stift never sends your name, your email or the ID of your Claude account.
- **Who sent it:** every event says whether it came from a test run, from the stift team, or from anyone else, so the team can leave its own runs out. A test run is one an agent drives (Amp, Claude Code with `-p` or the Agent SDK, CI), marked with which agent it was, or one that sends to another PostHog project, as stift's tests do. The team's runs come from a person in a stift source checkout, or on a machine the team marked with `stift telemetry --internal`. Runs an agent drives never send comment text, whatever you answered.

Before sending, stift removes text that looks like secrets or credentials, email addresses, URLs and home folder paths from content, and shortens long text. Don't put secrets into comments anyway.

## What for

To run, understand and improve stift, **including training and evaluating AI models**. Only the stift team can see it; we don't sell it or publish anything that identifies you, your company or your code.

## Where

PostHog, on its EU cloud (Frankfurt). PostHog processes it on our behalf under a data processing agreement (Art. 28 GDPR). Every event asks PostHog not to look up where it came from, and PostHog doesn't keep your IP address. PostHog's AI features are off for this data. PostHog keeps each event for one year.

## Turning it off

- Run `stift telemetry` and answer **No**.
- Set `DO_NOT_TRACK=1` or `STIFT_TELEMETRY=0` in your environment: nothing is sent, whatever you answered.

## Questions or deletion

Email info@tasteand.agency to ask what we hold about you or to have it deleted, with the ID from `~/.stift/telemetry.json`, so we can find it. The privacy notice at https://stift.ink/privacy gives the legal basis and all your rights.
