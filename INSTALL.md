# Set up stift in this project

You are a coding agent in the person's project. stift lets them comment on their running web app in the browser; the Claude Code session open in the project makes each change, and any of them can be undone. stift's Claude Code plugin sets itself up in code, with its `/stift` command: your part is only to install the plugin. Don't add the package, edit configs or settings, or start anything yourself, and don't commit anything.

stift is an alpha, free to use. It sends nothing to the stift team until the person answers one question, which `/stift` asks in Claude Code's own dialog: https://getstift.vercel.app/telemetry.md says what each answer sends.

1. **Check the prerequisites.** Node.js 18 or later (`node --version`), and a React app on Vite 6 or later or Next.js 15 or later: a `vite.config.*` or `next.config.*` next to a `package.json` that lists `react`, at the root or in a subfolder. If one is missing, say which in one line, how to get it, and stop.
2. **Install the plugin**, in the project's folder:

   ```sh
   claude plugin install stift --marketplace taste-agency/stift-plugin
   ```

   In the Claude Code desktop app, `claude` may not be on PATH: use `"$CLAUDE_CODE_EXECPATH"` in its place. When it says `stift@stift` is installed already, run `claude plugin update stift@stift` instead. If it fails, say in one line what failed and stop: don't troubleshoot it.
3. **Tell the person**, exactly this and nothing else:

   **The stift plugin is installed.** Type `/reload-plugins`, then `/stift`. It adds stift to this app, starts the dev server and opens the page; this conversation then makes your changes. In a new Claude Code session, `/stift` alone does it.

## Upgrading from the old stift

If the app has a `.stift/` folder, or its Vite or Next.js config imports from `./.stift/`, the old stift (with commits and Publish) is set up here. Take it out first, with the old plugin's own remove: if `~/.claude/plugins/marketplaces/stift/packages/claude-plugin/dist/stift.mjs` exists, run `node <that file> remove` from the project root (add `--dir <app>` when it asks). Otherwise tell the person to run `/stift:remove` in Claude Code before updating the plugin, and stop. Old commits and branches stay as they are.

A project set up with stift 0.5 needs nothing from you: `/stift` updates the package and takes out the `Edit(/**)` rule that version added.
