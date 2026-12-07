# What stift sends

stift is an alpha. To learn how it's used and to make it better, it can send data to the stift team, **but only after you said so**. Until you answer, nothing is sent: no events, no ID, nothing about you. It sends only from your machine's Node side (the session's bridge and the dev server), never from your web page.

## Your answer

`/stift` asks once, in Claude Code's own dialog, while it sets stift up: **Usage only** or **Nothing**. If you close the dialog without one of the two, nothing is stored, nothing is sent, and `/stift` says so. `stift telemetry` in your own terminal asks the full question:

> Help improve stift? It can send the stift team, on PostHog EU: usage (sessions, comments, text edits and undos, the HTML tags and file types they touch, your OS and Node version) and, if you choose, the text of your comments, which can include code from your project. The team may use it to improve stift and to train AI models. Nothing is sent until you answer.

- **No:** nothing is sent.
- **Usage only:** usage and structure, below; never the text of your comments.
- **Usage and comment text:** that, and the text of each comment.

Run `stift telemetry` to see your answer and change it. It's kept on this machine in `~/.stift/telemetry.json`. An agent (Amp, Claude Code with `-p` or the Agent SDK, CI) can't answer for you: when one sets stift up, nothing is sent until you answer yourself.

## What

- **Usage:** sessions (start, end, how long), comments, held comments, text edited in place, undo and redo, and wakes that had to be repeated. With each: your operating system, Node and Claude Code versions.
- **Structure:** the HTML tag a comment points at (and how many elements it is about), file types, how many files a change touched, whether a turn ran a shell command, whether a comment carried a value set with a control, and whether the page's word recognition model ran.
- **Content** (only with *Usage and comment text*): the text of each comment. **It can include snippets of your source code.**
- **Identity:** a random ID made on this machine when you say yes, kept in the same file and deleted when you say No. No name, email or account.
- **Test runs:** runs an agent drives are marked with which agent it was, and runs from a stift development checkout are marked too, so the stift team can leave them out. Runs an agent drives never send comment text, whatever you answered.

Before sending, stift removes text that looks like secrets or credentials, email addresses, URLs and home folder paths from content, and shortens long text. Don't put secrets into comments anyway.

## What for

To run, understand and improve stift, **including training and evaluating AI models**. Only the stift team can see it; we don't sell it or publish anything that identifies you, your company or your code.

## Where

PostHog, on its EU cloud (Frankfurt).

## Turning it off

- Run `stift telemetry` and answer **No**.
- Set `DO_NOT_TRACK=1` or `STIFT_TELEMETRY=0` in your environment: nothing is sent, whatever you answered.

## Questions or deletion

Email hello@tasteand.agency to ask what we hold about you or to have it deleted.
