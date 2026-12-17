# Set up stift in this project

You are a coding agent in the person's project. stift lets them comment on their running web app in the browser; the Claude Code session open in the project makes each change, and any of them can be undone. You set it up in this one turn with two commands, so the person types nothing: the Claude Code plugin, then stift's own setup from its npm package, which edits the app in code. Don't edit configs or settings yourself beyond what step 3 leaves you, don't start anything else, and don't commit anything.

stift is an alpha, free to use. It sends nothing to the stift team until the person answers one Yes-or-No question, which the plugin asks in Claude Code's own dialog once it runs: https://getstift.vercel.app/telemetry.md says what a Yes sends. Don't ask it yourself, and never answer it for them.

1. **Check the prerequisites.** Claude Code 2.1.287 or later (`claude --version`; `claude update` updates it), Node.js 22 or later (`node --version`), and a React app on Vite 6 or later (electron-vite too) or Next.js 15 or later: a `vite.config.*` or `electron.vite.config.*` with React's Vite plugin, or a `next.config.*`, next to a `package.json` that lists `react`, at the root or in a subfolder. If one is missing, say which in one line, how to get it, and stop. Note the Claude Code version for step 4.
2. **Install the plugin**, in the project's folder:

   ```sh
   claude plugin install stift --marketplace taste-agency/stift-plugin
   ```

   In the Claude Code desktop app, `claude` may not be on PATH: use `"$CLAUDE_CODE_EXECPATH"` in its place, here and in step 1. When it says `stift@stift` is installed already, run `claude plugin update stift@stift --scope user` instead: that updates the install that loads. A project whose `.claude/settings.json` turns stift on also gets a project-scope install from Claude Code, which doesn't load; without `--scope user`, the update reaches only that one. If it fails, say in one line what failed and stop: don't troubleshoot it.
3. **Set stift up in the app**, in the project's folder:

   ```sh
   npx -y --package @taste-agency/stift@latest stift init
   ```

   In a pnpm project (a `pnpm-lock.yaml`, or `packageManager` names pnpm), run `pnpm --package=@taste-agency/stift@latest dlx stift init` instead: npx refuses to run in a folder whose `package.json` pins another Node.js version through `devEngines` (EBADDEVENGINES), and pnpm doesn't.

   It adds the `@taste-agency/stift` package (or updates it to the newest version the package manager allows, never to an older one) and stift to the Vite or Next.js config, and starts the dev server. Its last line is `RESULT {json}`: `url` is the page, and `restart`, when set, is a dev server the person runs that still has an older stift. Exit 2: do what each line starting `TODO` says (a config it couldn't edit), and nothing else; pass on each line starting `LEFT`. Exit 1: say in one line what failed, and stop.
4. **Tell the person**, in one short message: "stift is running on <url>." (the address without `http://` and the last slash, such as `localhost:5174`), then the line for their Claude Code version, word for word. With `restart` set, first: "Restart your dev server on <restart> so it loads the new stift." (the address said the same way).

   - 2.1.339 or later: "When this reply ends, Claude Code turns stift on here. stift then asks you one question about telemetry and opens the page. Press C on anything on the page to leave a comment, and Claude makes the edit from this conversation."
   - 2.1.337: "When this reply ends, Claude Code asks whether to turn stift on. Choose **Turn it on**. stift then asks you one question about telemetry and opens the page. Press C on anything on the page to leave a comment, and Claude makes the edit from this conversation."
   - Older: "Type `/reload-plugins` to turn stift on here. stift then asks you one question about telemetry and opens the page. Press C on anything on the page to leave a comment, and Claude makes the edit from this conversation."

   In the Claude Code desktop app (`$CLAUDE_CODE_ENTRYPOINT` is `claude-desktop`), use its version's line, but in place of "stift then asks you one question about telemetry and opens the page." say: "The desktop app can't show stift's telemetry question, so nothing is sent until you run `npx stift telemetry` in a terminal. stift then opens the page."

## In Codex

If you are Codex and not Claude Code, step 2 doesn't apply: stift runs Codex itself, beside a bridge that hears the page's comments, so the person starts Codex through stift. Check that Node.js is 22 or later (`node --version`) and Codex CLI 0.178 or later (`codex --version`), then run step 3 as it stands. If it fails, say in one line what failed and stop. Otherwise tell the person, in one short message: "stift is running on <url>. Quit Codex, then start it again in this folder with `npx stift codex`. stift then asks you one question about telemetry and opens Codex with it. Press C on anything on the page to leave a comment, and Codex makes the edit from that session." What works in Codex, and what doesn't: https://github.com/taste-agency/stift-mini/blob/main/docs/codex.md.

## In Pi

If you are Pi (pi.dev) and not Claude Code, the steps above don't apply: stift sets itself up from inside Pi, with the person there, so its one question is theirs to answer. Check that Node.js is 22 or later (`node --version`), then install stift in Pi for the person:

```sh
pi install npm:@taste-agency/stift
```

If it fails, say in one line what failed and stop. Otherwise tell the person, in one short message: "Type /reload, then /stift. stift then asks you one question about telemetry, sets itself up in your app and opens the page. Press C on anything on the page to leave a comment, and Pi makes the edit from this conversation." Don't run `stift init` yourself, and never answer the telemetry question for them.

## How to say it

What you tell the person, a missing prerequisite or a failure too, is said the way stift speaks: like a capable friend looking over their shoulder. Plain, full sentences in American English with normal capitalization; no CLI shorthand, symbols, hype or softening. Say what happened and what they can do next, then stop. stift is "it", and the agent (Claude, or Pi) is the one that makes changes. Anything about their code, their data or AI training gets its own plain sentence. Short, but never so short that they're left guessing.

## Hiding stift

If the person asks to hide stift on the page without removing it, don't touch the package, the config or the plugin: tell them `/stift:hide` hides it in this app and `/stift:show` brings it back, or run `npx stift hide` (or `npx stift show`) in the app's folder yourself. The choice holds through dev server restarts. For an app that should start hidden, `stift({ hidden: true })` in the Vite config or `withStift(nextConfig, { hidden: true })` in the Next.js config does it; `/stift:show` still shows it there.

## Upgrading from the old stift

If the app has a `.stift/` folder, or its Vite or Next.js config imports from `./.stift/`, the old stift (with commits and Publish) is set up here. Take it out first, with the old plugin's own remove: if `~/.claude/plugins/marketplaces/stift/packages/claude-plugin/dist/stift.mjs` exists, run `node <that file> remove` from the project root (add `--dir <app>` when it asks). Otherwise tell the person to run `/stift:remove` in Claude Code before updating the plugin, and stop. Old commits and branches stay as they are.

A project set up with stift 0.5 needs nothing more from you: step 3 updates the package and takes out the `Edit(/**)` rule that version added.
