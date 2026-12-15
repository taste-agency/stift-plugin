#!/usr/bin/env node
import { execFile, execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import net from "node:net";
import crypto from "node:crypto";
// shared/shared.ts
const DIR = path.join(os.homedir(), ".stift");
/** The folder's real path as Vite finds it: native, so Windows short names (RUNNER~1) are expanded. */
const real = (dir) => {
	try {
		return fs.realpathSync.native(dir);
	} catch {
		return path.resolve(dir);
	}
};
/** Claude Code's plugins folder for this user: under CLAUDE_CONFIG_DIR when it's set, as Claude Code reads it. */
const pluginsDir = () => path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"), "plugins");
/**
* Whether Claude Code has the stift plugin installed for `project`: at user scope, or for that folder. A project's
* .claude/settings.json turns it on, but Claude Code installs it only when the person asks; until then it loads at
* most in the session that trusted the folder. undefined when Claude Code has no record of installs here at all.
*/
function pluginInstalled(project) {
	try {
		return (JSON.parse(fs.readFileSync(path.join(pluginsDir(), "installed_plugins.json"), "utf8")).plugins?.["stift@stift"] ?? []).some((i) => i.scope === "user" || i.projectPath && real(i.projectPath) === real(project));
	} catch {
		return;
	}
}
/** A file of the project folder `dir` under ~/.stift, such as its dev server's marker (`dev`) or undo history (`history`). Windows paths ignore case. */
const projectFile = (dir, ext) => path.join(DIR, `${crypto.createHash("sha1").update(process.platform === "win32" ? real(dir).toLowerCase() : real(dir)).digest("hex").slice(0, 16)}.${ext}`);
/** The npm package's name: a project whose package.json lists it uses stift. */
const PACKAGE = "@taste-agency/stift";
/**
* Whether `dir` is the home folder or a folder above it: no project, and the apps below it are each a project of
* their own (~/Dev/app), which a session opened there must not take for its own.
*/
function outside(dir) {
	const home = real(os.homedir());
	const d = real(dir);
	return d === home || home.startsWith(d.endsWith(path.sep) ? d : d + path.sep);
}
/**
* The folders where a package.json can make the project at `dir` use stift: `dir` and its folders up to two below
* (apps in a monorepo), leaving out hidden ones and node_modules. None `outside` a project.
*/
const appDirs = (dir) => outside(dir) ? [] : below(dir, 2);
function below(dir, depth) {
	let entries = [];
	if (depth) try {
		entries = fs.readdirSync(dir, { withFileTypes: true });
	} catch {}
	return [dir, ...entries.filter((e) => e.isDirectory() && !e.name.startsWith(".") && e.name !== "node_modules").flatMap((e) => below(path.join(dir, e.name), depth - 1))];
}
/** Whether the package.json in `dir` lists the package. */
function listsStift(dir) {
	try {
		const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
		return !!(pkg.dependencies?.["@taste-agency/stift"] || pkg.devDependencies?.["@taste-agency/stift"]);
	} catch {
		return false;
	}
}
/** The app a dev server at `root` serves: the first folder from `root` up whose package.json lists stift (Vite's `root` can be inside it), else `root`. */
function appOf(root) {
	for (let dir = real(root);; dir = path.dirname(dir)) {
		if (listsStift(dir)) return dir;
		if (path.dirname(dir) === dir) return real(root);
	}
}
/**
* Whether stift's page UI is hidden in the app at `app` (its real path, as findApp and appOf give it), as /stift:hide
* and /stift:show (mod.ts) or `stift hide` and `stift show` set it: true, false, or undefined where neither ran (or the
* config's `hidden` says the same since, dev.ts hiding). The dev server watches the file.
*/
const hiddenFile = (app) => projectFile(app, "hidden");
function writeHidden(app, hidden) {
	fs.mkdirSync(DIR, {
		recursive: true,
		mode: 448
	});
	const tmp = `${hiddenFile(app)}.${process.pid}.tmp`;
	fs.writeFileSync(tmp, JSON.stringify({ hidden }), { mode: 384 });
	fs.renameSync(tmp, hiddenFile(app));
}
/** What /stift:hide, /stift:show, `stift hide` and `stift show` answer. */
const hiddenSaid = (hidden) => hidden ? "stift is hidden on the page, and every key goes to the app, through dev server restarts too. Type /stift:show to bring it back." : "✏️ is back on the page. Press C on anything to leave a comment.";
// shared/devserver.ts
/** The hook's own record of a start, { pid, pm }: the lock against two sessions starting one app at once, and what `stop` stops. */
const startFile = (app) => projectFile(app, "devstart");
const logFile = (app) => projectFile(app, "log");
const read = (file) => {
	try {
		return JSON.parse(fs.readFileSync(file, "utf8"));
	} catch {
		return null;
	}
};
const alive = (pid) => {
	try {
		return process.kill(pid, 0), true;
	} catch (e) {
		return e.code === "EPERM";
	}
};
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
/**
* /stift:hide and /stift:show, `stift hide` and `stift show`: the switch for the app at `app`, written for the app its
* running dev server serves, whose switch that server watches (in a monorepo it can be one below `app`). The plugin
* can be newer than the app's package: a running dev server whose marker lacks `hides` can't hear the switch, so
* nothing is written and `older` is its version. Otherwise `url`: where the dev server runs, or null.
*/
async function switchHidden(app, hidden) {
	const m = await running(app);
	if (m && !m.hides) return { older: m.version };
	writeHidden(m ? appOf(m.root) : app, hidden);
	return { url: m?.url ?? null };
}
/** The app in the project at `dir`: the first of its folders whose package.json lists stift (as usesStift looks), with that package.json. */
function findApp(dir) {
	const app = appDirs(dir).find(listsStift);
	return app ? {
		dir: real(app),
		pkg: read(path.join(app, "package.json"))
	} : null;
}
/** Whether something accepts connections at `url`'s host and port: a marker whose pid now belongs to another process doesn't. */
const listens = (url) => new Promise((done) => {
	let u;
	try {
		u = new URL(url);
	} catch {
		return done(false);
	}
	const s = net.connect({
		host: u.hostname.replace(/^\[|\]$/g, ""),
		port: Number(u.port || (u.protocol === "https:" ? 443 : 80))
	});
	const end = (ok) => (s.destroy(), done(ok));
	s.once("connect", () => end(true)).once("error", () => end(false)).setTimeout(1e3, () => end(false));
});
/** The dev server running for `app` (its root is the app's folder or one inside it, as Vite's `root` can be): its marker, or null. */
async function running(app) {
	let names = [];
	try {
		names = fs.readdirSync(DIR).filter((n) => n.endsWith(".dev"));
	} catch {}
	for (const name of names) {
		const m = read(path.join(DIR, name));
		if (!m?.root || !(m.root === app || m.root.startsWith(app + path.sep)) || !alive(m.pid)) continue;
		if (await listens(m.url)) return m;
	}
	return null;
}
const LOCKS = [
	["pnpm-lock.yaml", "pnpm"],
	["yarn.lock", "yarn"],
	["bun.lock", "bun"],
	["bun.lockb", "bun"],
	["package-lock.json", "npm"]
];
/** The package manager: by the nearest lockfile from the app up to the repository's top, then package.json's packageManager, then npm. */
function packageManager(app, pkg) {
	for (let dir = app;; dir = path.dirname(dir)) {
		for (const [file, pm] of LOCKS) if (fs.existsSync(path.join(dir, file))) return pm;
		if (fs.existsSync(path.join(dir, ".git")) || dir === path.dirname(dir)) break;
	}
	return pkg?.packageManager?.split("@")[0] || "npm";
}
/** How to run the package's own command with that package manager. */
const runStift = (pm) => ({
	pnpm: "pnpm exec stift",
	yarn: "yarn stift",
	bun: "bunx stift"
})[pm] ?? "npx stift";
/** The installed package writes markers: without them every session would start one more server. */
function marks(app) {
	for (let dir = app;; dir = path.dirname(dir)) {
		const pkg = path.join(dir, "node_modules", PACKAGE);
		if (fs.existsSync(pkg)) return ["devserver.mjs", "dist/shared/devserver.mjs"].some((f) => fs.existsSync(path.join(pkg, f)));
		if (dir === path.dirname(dir)) return false;
	}
}
/**
* The start file, created here alone (exclusive create), so of several sessions opening together one starts the server
* and the others wait for its marker. One whose package manager is gone is taken over. A file descriptor, or null.
*/
function claim(file) {
	for (let tries = 0; tries < 2; tries++) {
		try {
			return fs.openSync(file, "wx", 384);
		} catch (e) {
			if (e.code !== "EEXIST") return null;
		}
		const held = read(file);
		let age = 0;
		try {
			age = Date.now() - fs.statSync(file).mtimeMs;
		} catch {}
		if (held ? alive(held.pid) : age < 3e4) return null;
		const aside = `${file}.${process.pid}`;
		try {
			fs.renameSync(file, aside);
		} catch {
			return null;
		}
		const moved = read(aside);
		fs.rmSync(aside, { force: true });
		if (JSON.stringify(moved) !== JSON.stringify(held)) return null;
	}
	return null;
}
/** Claude Code's own variables, which a server that outlives the session shouldn't carry. */
const CLAUDE_ENV = /^(CLAUDECODE|CLAUDE_CODE_\w+|CLAUDE_PROJECT_DIR|CLAUDE_PLUGIN_\w+|CLAUDE_ENV_FILE)$/;
/**
* Makes sure the app in `project` has its dev server: the one running, or one started now (detached, outliving the
* session) and waited for up to `wait` ms; with `start` false (STIFT_DEV=0) only the one running. Null when the project doesn't use stift or there is nothing to start;
* else { app, pm, where, cli } with `marker` (it runs: `started` when this call started it), `exited` and the log's
* `tail` (it couldn't start), or neither (still starting).
*/
async function ensure(project, { wait = 1e4, start = process.env.STIFT_DEV !== "0" } = {}) {
	const found = findApp(project);
	if (!found) return null;
	const { dir: app, pkg } = found;
	const pm = packageManager(app, pkg);
	const base = {
		app,
		pm,
		cli: runStift(pm),
		where: path.relative(project, app) || "."
	};
	const up = await running(app);
	if (up) return {
		...base,
		marker: up
	};
	if (!start || !pkg?.scripts?.dev || !marks(app)) return null;
	const log = logFile(app);
	const started = startFile(app);
	fs.mkdirSync(DIR, {
		recursive: true,
		mode: 448
	});
	const fd = claim(started);
	let exited = null;
	if (fd !== null) {
		const out = fs.openSync(log, "w", 384);
		const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !CLAUDE_ENV.test(k)));
		const child = spawn(pm, ["run", "dev"], {
			cwd: app,
			detached: true,
			stdio: [
				"ignore",
				out,
				out
			],
			env: {
				...env,
				FORCE_COLOR: "0",
				BROWSER: "none"
			},
			shell: process.platform === "win32",
			windowsHide: true
		});
		fs.closeSync(out);
		child.on("error", () => exited = "not found");
		child.on("exit", (code) => exited = code);
		child.unref();
		fs.writeSync(fd, JSON.stringify({
			pid: child.pid,
			pm
		}));
		fs.closeSync(fd);
	}
	for (const until = Date.now() + wait; Date.now() < until; await sleep(200)) {
		const m = await running(app);
		if (m) return {
			...base,
			marker: m,
			started: true
		};
		if (exited !== null) {
			fs.rmSync(started, { force: true });
			let tail = "";
			try {
				tail = fs.readFileSync(log, "utf8").trim().split("\n").slice(-6).join("\n");
			} catch {}
			return {
				...base,
				exited,
				log,
				tail
			};
		}
	}
	return base;
}
// shared/telemetry.ts
const SETTINGS = path.join(DIR, "telemetry.json");
/** QUESTION for a dialog that wraps text itself (Claude Code's, /stift), as setup asks it: FIRST, then the question as one paragraph. */
const DIALOG_QUESTION = `One question first. ${`Can stift send its team data from your machine? It shows them how stift gets used and what to fix next.
Your comments are included, and the team may use them to train stift's own models. stift takes out emails, keys and
similar details before anything leaves your machine, and it never sends your files. A Yes counts for every project,
a No only for this one. Type stift telemetry to change your answer: a No there stops sending from every project.
Read the details at stift.ink/privacy.`.replace(/\n/g, " ")}`;
/** The answers, Yes first: a Yes is `content`, a No is `no`. */
const ANSWERS = {
	content: "Yes",
	no: "No"
};
const settings = () => {
	try {
		return JSON.parse(fs.readFileSync(SETTINGS, "utf8")) ?? {};
	} catch {
		return {};
	}
};
/** The key `declined` keeps a project's No under: a hash of its git top folder (or of `dir` outside git), so the file names no project. */
function projectKey(dir) {
	let top = real(dir);
	for (let d = top;; d = path.dirname(d)) {
		if (fs.existsSync(path.join(d, ".git"))) {
			top = d;
			break;
		}
		if (d === path.dirname(d)) break;
	}
	return crypto.createHash("sha256").update(process.platform === "win32" ? top.toLowerCase() : top).digest("hex");
}
/** The answer for the project at `dir`: its own No, else the answer for every project; undefined before one. */
function answer(dir = process.cwd(), s = settings()) {
	if (s.declined?.[projectKey(dir)]) return "no";
	const l = s.level;
	return l === "no" || l === "usage" || l === "content" ? l : void 0;
}
const write = (s) => (fs.mkdirSync(DIR, {
	recursive: true,
	mode: 448
}), fs.writeFileSync(SETTINGS, JSON.stringify(s), { mode: 384 }));
/**
* Stores an answer given in the project at `dir`. A Yes counts for every project, and makes the ID; a No only for
* that project, so the next project asks again. A No while a Yes counts everywhere withdraws it everywhere, as taking
* consent back must be as easy as giving it (Art. 7(3) GDPR): setup never asks then, so only `stift telemetry` does
* this. The ID stays, for a deletion request, and the team's mark too.
*/
function save(level, dir = process.cwd()) {
	const s = settings();
	const now = (/* @__PURE__ */ new Date()).toISOString();
	const keep = {
		id: s.id,
		...s.internal ? { internal: s.internal } : {}
	};
	if (level === "no" && (s.level === "usage" || s.level === "content")) return write({
		level: "no",
		answered: now,
		consent_version: 3,
		...keep
	});
	const key = projectKey(dir);
	const { [key]: _, ...declined } = s.declined ?? {};
	if (level === "no") declined[key] = now;
	const yes = level !== "no" ? {
		level,
		id: s.id ?? `i_${crypto.randomUUID()}`,
		answered: now,
		consent_version: 3
	} : {
		level: s.level,
		id: s.id,
		answered: s.answered,
		consent_version: s.consent_version
	};
	write({
		...keep,
		...yes,
		...Object.keys(declined).length ? { declined } : {}
	});
}
// agent/claude/mod.ts
const [cmd, arg, flag] = process.argv.slice(2);
const out = (v) => process.stdout.write(`${JSON.stringify(v)}\n`);
/** Whether a package.json in the project's apps looks like React on Vite or Next.js: one /stift could set up. */
function candidate(dir) {
	return appDirs(dir).some((d) => {
		try {
			const pkg = JSON.parse(fs.readFileSync(path.join(d, "package.json"), "utf8"));
			const deps = {
				...pkg.dependencies,
				...pkg.devDependencies
			};
			return !!deps.react && !!(deps.vite || deps.next);
		} catch {
			return false;
		}
	});
}
function gitTop(dir) {
	try {
		return execFileSync("git", ["rev-parse", "--show-toplevel"], {
			cwd: dir,
			encoding: "utf8",
			stdio: [
				"ignore",
				"pipe",
				"ignore"
			]
		}).trim();
	} catch {
		return null;
	}
}
const telemetry = (dir) => ({
	telemetry: answer(dir) ?? null,
	question: DIALOG_QUESTION,
	answers: ANSWERS,
	telemetryOff: process.env.STIFT_TELEMETRY === "0" || /^(1|true|yes)$/i.test(process.env.DO_NOT_TRACK ?? ""),
	autoUpdate: autoUpdate()
});
/**
* Whether this plugin runs here only because the project's .claude/settings.json turns it on: Claude Code loaded the
* stift marketplace's copy in the session that trusted the folder, but nothing installed it, so the next session
* doesn't load it. Not for a --plugin-dir checkout, nor an install at user scope or for this project.
*/
function unkept(project) {
	const cache = real(path.join(pluginsDir(), "cache", "stift", "stift")) + path.sep;
	return real(fileURLToPath(import.meta.url)).startsWith(cache) && !pluginInstalled(project);
}
/** The stift marketplace's `autoUpdate` in Claude Code's user settings: true or false, null without it, undefined without the entry. */
function autoUpdate() {
	try {
		const file = path.join(process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), ".claude"), "settings.json");
		const entry = JSON.parse(fs.readFileSync(file, "utf8")).extraKnownMarketplaces?.stift;
		return entry ? typeof entry.autoUpdate === "boolean" ? entry.autoUpdate : null : void 0;
	} catch {
		return;
	}
}
/** When an agent's `stift init` set the app up (cli.ts), until a session settles it; else null. */
const fresh = (app) => {
	try {
		return fs.readFileSync(projectFile(app, "fresh"), "utf8").trim() || null;
	} catch {
		return null;
	}
};
const version = (dir) => {
	try {
		return JSON.parse(fs.readFileSync(path.join(dir, "node_modules", "@taste-agency", "stift", "package.json"), "utf8")).version ?? null;
	} catch {
		return null;
	}
};
if (cmd === "find") {
	const dir = path.resolve(arg ?? ".");
	const project = gitTop(dir) ?? dir;
	const app = findApp(dir);
	if (!app) out({
		stift: false,
		candidate: candidate(dir),
		outside: outside(dir),
		project,
		...telemetry(dir)
	});
	else {
		const r = flag === "--start" ? await ensure(dir, { wait: 2e4 }) : { marker: await running(app.dir) };
		const m = r?.marker;
		out({
			stift: true,
			project,
			app: app.dir,
			installed: version(app.dir),
			running: m?.version ?? null,
			url: m?.url ?? null,
			api: m?.api ?? null,
			token: m?.token ?? null,
			failed: r?.exited !== void 0 ? `${r.pm} run dev exited with ${r.exited}` : null,
			cli: r?.cli ?? null,
			fresh: fresh(app.dir),
			unkept: unkept(project),
			...telemetry(dir)
		});
	}
} else if (cmd === "open") {
	const url = String(arg ?? "");
	if (!/^https?:\/\//.test(url)) process.exit(1);
	if (process.env.BROWSER === "none") out({ opened: false }), process.exit(0);
	const [c, args] = process.platform === "darwin" ? ["open", [url]] : process.platform === "win32" ? ["rundll32", ["url.dll,FileProtocolHandler", url]] : ["xdg-open", [url]];
	execFile(c, args, {
		timeout: 1e4,
		windowsHide: true
	}, (e) => out({ opened: !e }));
} else if (cmd === "forget") {
	if (!/^[\w-]{1,100}$/.test(arg ?? "")) process.exit(1);
	for (const f of [
		path.join(DIR, `turn-${arg}`),
		path.join(DIR, `brief-${arg}`),
		path.join(DIR, "sessions", `mod-${arg}`)
	]) fs.rmSync(f, { force: true });
	out({ forgot: arg });
} else if (cmd === "telemetry") {
	if (!(arg in ANSWERS)) process.exit(1);
	save(arg, path.resolve(flag ?? "."));
	out({ telemetry: arg });
} else if (cmd === "hide" || cmd === "show") {
	const app = findApp(path.resolve(arg ?? "."));
	if (!app) out({ stift: false });
	else {
		const { url = null, older } = await switchHidden(app.dir, cmd === "hide");
		if (older) out({
			app: app.dir,
			older,
			said: `The dev server runs stift ${older}, which can't ${cmd} it: /stift updates it.`
		});
		else out({
			app: app.dir,
			url,
			said: hiddenSaid(cmd === "hide")
		});
	}
} else if (cmd === "settle") {
	let settled = true;
	try {
		fs.unlinkSync(projectFile(path.resolve(arg ?? "."), "fresh"));
	} catch {
		settled = false;
	}
	out({ settled });
} else process.exit(1);
export {};
