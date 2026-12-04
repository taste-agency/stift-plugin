# Set up stift in this project

You are a coding agent in the person's project. stift lets them comment on their running web app in the browser; the Claude Code session open in the project makes each change, and any of them can be undone. Set it up in this conversation, then tell them how to start. Don't ask questions you can answer yourself, never stop midway to ask for a restart or reload, and don't commit anything.

stift is an alpha, free to use. It has two parts: the `@taste-agency/stift` npm package in the app (dev only), and the `stift` Claude Code plugin, which listens only in projects whose `package.json` lists the package. It sends nothing to the stift team until the person answers one question about telemetry in their own terminal: https://getstift.vercel.app/telemetry.md says what each answer sends.

## 0. Check the prerequisites

Check these first, and if one is missing, say which in one line, how to get it, and stop:

- **Node.js 18 or later:** `node --version`.
- **Claude Code:** `claude --version` (in the Claude Code desktop app, `claude` may not be on PATH: use `"$CLAUDE_CODE_EXECPATH"` in its place, here and below).
- **A React app on Vite 6 or later, or Next.js 15 or later:** a `vite.config.*` or `next.config.*` next to a `package.json` that lists `react`, at the root or in a subfolder. That folder is **the app** below. stift supports nothing else for now.

## Upgrading from the old stift

If the app has a `.stift/` folder, or its Vite or Next.js config imports from `./.stift/`, the old stift is set up here. Take it out first, with the old plugin's own remove: if `~/.claude/plugins/marketplaces/stift/packages/claude-plugin/dist/stift.mjs` exists, run `node <that file> remove` from the project root (add `--dir <app>` when it asks). Otherwise tell the person to run `/stift:remove` in Claude Code before updating the plugin, and stop. Old commits and branches stay as they are.

## 1. Install or update the plugin

Claude Code doesn't update plugins from third-party marketplaces by itself, so do it here every time. See where `stift` comes from with `claude plugin marketplace list`:

- **From `taste-agency/stift-plugin`:** update it:

  ```sh
  claude plugin marketplace update stift
  claude plugin update stift@stift
  ```

- **From anywhere else** (another GitHub repository such as `taste-agency/stift`, or a local directory): replace it with `claude plugin uninstall stift@stift` and `claude plugin marketplace remove stift`, then install it as below.
- **Not there:** install it from its public GitHub marketplace:

  ```sh
  claude plugin marketplace add taste-agency/stift-plugin
  claude plugin install stift@stift
  ```

Check with `claude plugin list` that `stift@stift` shows as enabled. Then, unless the `stift` entry under `extraKnownMarketplaces` in `~/.claude/settings.json` already has `autoUpdate`, ask the person this one question, with "Yes" as the first, preselected option: "Keep stift up to date automatically?" Options: "Yes" and "No". Record the answer as `"autoUpdate": true` (or `false`) on that entry, adding the entry as `{ "source": { "source": "github", "repo": "taste-agency/stift-plugin" } }` if it isn't there, and change nothing else in the file. Skip the question when `DISABLE_AUTOUPDATER`, `DISABLE_UPDATES` or `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` is set: Claude Code then updates no plugins, so the answer would change nothing.

If installing or updating fails or keeps hitting permission or sandbox errors, say in one line what failed and carry on with step 2: the package works without the plugin, and the person can install it later.

## 2. Add the package to the app

1. In the app's folder, add `@taste-agency/stift` as a dev dependency with the project's package manager (by its lockfile: `pnpm add -D @taste-agency/stift`, `npm install -D @taste-agency/stift`, `yarn add -D @taste-agency/stift` or `bun add -d @taste-agency/stift`). Then, in the same folder, run its setup with that package manager (`pnpm exec stift setup`, `npx stift setup`, `yarn stift setup` or `bunx stift setup`). It adds stift to the Vite or Next.js config, dev only, and allows file edits in the project's `.claude/settings.local.json`, so a comment's change doesn't stop at a permission prompt.
   - Exit 0: done. Exit 2: make the `TODO` edits it prints yourself, keeping them dev only.
   - An `OLD` line means the old stift is still set up: see the upgrade section above.
   - Its `Telemetry:` line says whether the person has answered the telemetry question. The answer is the person's to give, since it decides whether their code leaves their machine: never answer it or choose for them. When it says `not answered`, tell them in one line that nothing is sent until they answer, and that they can run `stift telemetry` (with the same exec) in their own terminal to choose.
   - Known limits to mention only when they apply: on Next.js, a custom server (`next({ dev: true })`) blocks the overlay; Safari blocks it under `next dev --experimental-https` (use Chrome or Firefox).
   - Setup ends by downloading the prompt's word recognition model (about 65 MB, once, into `~/.stift/l2`). A `Couldn't download` line means only literal words are recognized until setup runs again; everything else works.
2. Find the dev server for the app: one already running (`lsof -nP -iTCP -sTCP:LISTEN`; Next.js usually listens on 3000, Vite on 5173), which picks up the config change by itself. If none runs, start the project's dev script (`pnpm dev`, `npm run dev`, …) in the background and read its URL from the output. From the next session on, the plugin starts the app's `dev` script by itself when a session opens and no dev server runs.

## 3. Start listening here

The plugin listens in sessions that open after it is installed, and this conversation opened before. Make it listen now: in the app's folder, run `stift start` with your Bash tool, with the same exec as setup (`pnpm exec stift start`, `npx stift start`, `yarn stift start` or `bunx stift start`), in the foreground; it takes a few seconds. It runs stift's bridge and hooks for this conversation until Claude Code exits, with no restart or reload, and later sessions use the plugin. Follow what it prints, and don't run it again.

Only if it exits with an error, say in one line what failed, and end your message in step 4 with this line: “Type `/reload-plugins` to start using stift here.” When it succeeds, say nothing about restarting or reloading.

## 4. Tell the person

Write exactly this, with the app's URL in place of `<URL>` and your setup command with `remove` for `setup` (`npx stift remove`, `pnpm exec stift remove`, `yarn stift remove` or `bunx stift remove`) in place of `<remove>`, and nothing else: no list of what changed or explanation of the integration. Answer those when the person asks.

**stift is ready.** Open <URL>.

- Press **C** to comment, **V** to view.
- Point at anything on the page and say what should change. Double-click text to edit it directly.
- This conversation makes your changes, and so will any Claude Code session you open in this project later (the newest one open gets them).

Cmd+Z undoes the last change. `<remove>` in the app's folder takes stift out again.

Then offer, in one line, to make comments faster with Sonnet at low effort (`"model": "sonnet"` and `"effortLevel": "low"` in `.claude/settings.local.json`; comments are small, located edits). Set it only after a yes.
