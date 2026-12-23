#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import os from "node:os";
import { execFile, execFileSync, spawn } from "node:child_process";
import net from "node:net";
// \0rolldown/runtime.js
var __defProp = Object.defineProperty;
var __esmMin = (fn, res, err) => () => {
	if (err) throw err[0];
	try {
		return fn && (res = fn(fn = 0)), res;
	} catch (e) {
		throw err = [e], e;
	}
};
var __exportAll = (all, no_symbols) => {
	let target = {};
	for (var name in all) __defProp(target, name, {
		get: all[name],
		enumerable: true
	});
	if (!no_symbols) __defProp(target, Symbol.toStringTag, { value: "Module" });
	return target;
};
// shared/shared.ts
/**
* Whether `dir` is the home folder or a folder above it: no project, and the apps below it are each a project of
* their own (~/Dev/app), which a session opened there must not take for its own.
*/
function outside(dir) {
	const home = real(os.homedir());
	const d = real(dir);
	return d === home || home.startsWith(d.endsWith(path.sep) ? d : d + path.sep);
}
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
/** The package's version as the app resolves it: in its node_modules, or in a folder above up to the project's top (a workspace's hoisted one). */
function installedVersion(app, project) {
	for (let dir = app;; dir = path.dirname(dir)) {
		let version;
		try {
			version = JSON.parse(fs.readFileSync(path.join(dir, "node_modules", PACKAGE, "package.json"), "utf8")).version;
		} catch {}
		if (typeof version === "string" || dir === project || dir === path.dirname(dir)) return typeof version === "string" ? version : void 0;
	}
}
/** Whether version `a` is older than `b`, by major.minor.patch. */
function older(a, b) {
	const [x, y] = [a, b].map((v) => (/^(\d+)\.(\d+)\.(\d+)/.exec(v ?? "") ?? []).slice(1).map(Number));
	const i = x.findIndex((n, k) => n !== y[k]);
	return i >= 0 && x[i] < y[i];
}
/** The app a dev server at `root` serves: the first folder from `root` up whose package.json lists stift (Vite's `root` can be inside it), else `root`. */
function appOf(root) {
	for (let dir = real(root);; dir = path.dirname(dir)) {
		if (listsStift(dir)) return dir;
		if (path.dirname(dir) === dir) return real(root);
	}
}
function writeHidden(app, hidden) {
	fs.mkdirSync(DIR, {
		recursive: true,
		mode: 448
	});
	const tmp = `${hiddenFile(app)}.${process.pid}.tmp`;
	fs.writeFileSync(tmp, JSON.stringify({ hidden }), { mode: 384 });
	fs.renameSync(tmp, hiddenFile(app));
}
var DIR, VERSION, real, projectFile, PACKAGE, appDirs, usesStift, hiddenFile, host, modMark;
var init_shared = __esmMin((() => {
	DIR = path.join(os.homedir(), ".stift");
	VERSION = "0.8.14";
	real = (dir) => {
		try {
			return fs.realpathSync.native(dir);
		} catch {
			return path.resolve(dir);
		}
	};
	projectFile = (dir, ext) => path.join(DIR, `${crypto.createHash("sha1").update(process.platform === "win32" ? real(dir).toLowerCase() : real(dir)).digest("hex").slice(0, 16)}.${ext}`);
	PACKAGE = "@taste-agency/stift";
	appDirs = (dir) => outside(dir) ? [] : below(dir, 2);
	usesStift = (dir) => appDirs(dir).some(listsStift);
	hiddenFile = (app) => projectFile(app, "hidden");
	host = (url) => String(url).replace(/^https?:\/\//, "").replace(/\/$/, "");
	modMark = (session) => /^[\w-]{1,100}$/.test(session ?? "") ? path.join(DIR, "sessions", `mod-${session}`) : null;
}));
// shared/devserver.ts
var devserver_exports = /* @__PURE__ */ __exportAll({
	ensure: () => ensure,
	findApp: () => findApp$1,
	logFile: () => logFile,
	newerAllowed: () => newerAllowed$1,
	packageManager: () => packageManager$1,
	runStift: () => runStift,
	running: () => running,
	serving: () => serving,
	sessionStart: () => sessionStart$1,
	stop: () => stop,
	switchHidden: () => switchHidden
});
/** Called by the dev server once it listens at `url`: writes its marker, with `extra` ({ api, token, guards }). Returns what takes it out again. */
function serving(root, url, extra) {
	const file = markerFile(root);
	const gone = () => {
		if (read(file)?.pid === process.pid) fs.rmSync(file, { force: true });
	};
	try {
		fs.mkdirSync(DIR, {
			recursive: true,
			mode: 448
		});
		fs.writeFileSync(file, JSON.stringify({
			pid: process.pid,
			url,
			root: real(root),
			version: VERSION,
			hides: true,
			...extra
		}), { mode: 384 });
		process.once("exit", gone);
	} catch {}
	return gone;
}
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
/**
* The app in the project at `dir`: the first of its folders whose package.json lists stift (as usesStift looks), with that
* package.json. Else a site stift runs beside now (build/site), which lists nothing.
*/
function findApp$1(dir) {
	const app = appDirs(dir).find(listsStift);
	if (app) return {
		dir: real(app),
		pkg: read(path.join(app, "package.json"))
	};
	const site = outside(dir) ? void 0 : markers(real(dir))[0];
	return site ? {
		dir: site.root,
		pkg: null
	} : null;
}
/** The dev server running for `app` (its root is the app's folder or one inside it, as Vite's `root` can be): its marker, or null. */
async function running(app) {
	for (const m of markers(app)) if (await listens(m.url)) return m;
	return null;
}
/** The markers of the processes that run for the folder `dir` or one inside it. */
function markers(dir) {
	let names = [];
	try {
		names = fs.readdirSync(DIR).filter((n) => n.endsWith(".dev"));
	} catch {}
	return names.map((name) => read(path.join(DIR, name))).filter((m) => !!m?.root && (m.root === dir || m.root.startsWith(dir + path.sep)) && alive(m.pid));
}
/** The package manager: by the nearest lockfile from the app up to the repository's top, then package.json's packageManager, then npm. */
function packageManager$1(app, pkg) {
	for (let dir = app;; dir = path.dirname(dir)) {
		for (const [file, pm] of LOCKS) if (fs.existsSync(path.join(dir, file))) return pm;
		if (fs.existsSync(path.join(dir, ".git")) || dir === path.dirname(dir)) break;
	}
	return pkg?.packageManager?.split("@")[0] || "npm";
}
/**
* The version of the package that `stift init` would update the app to now, newer than `installed`: null when there is
* none (pnpm's minimumReleaseAge holds a new release back), undefined when the package manager didn't answer (offline).
* init updates with npm and pnpm only; with yarn and bun it only installs, as their update commands rewrite the range,
* so for them there is none.
*/
async function newerAllowed$1(app, pm, installed) {
	if (pm !== "npm" && pm !== "pnpm") return null;
	const args = [
		"outdated",
		PACKAGE,
		...pm === "pnpm" ? ["--compatible"] : [],
		"--json"
	];
	const r = await new Promise((done) => execFile(pm, args, {
		cwd: app,
		encoding: "utf8",
		timeout: 2e4,
		shell: process.platform === "win32",
		windowsHide: true,
		env: {
			...process.env,
			FORCE_COLOR: "0"
		}
	}, (e, stdout) => done({
		code: e ? e.code : 0,
		stdout
	})));
	if (r.code !== 0 && r.code !== 1) return void 0;
	try {
		const entry = JSON.parse(r.stdout.trim() || "{}")[PACKAGE];
		const v = pm === "pnpm" ? entry?.latest : entry?.wanted;
		return typeof v === "string" && older(installed, v) ? v : null;
	} catch {
		return;
	}
}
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
/**
* Makes sure the app in `project` has its dev server: the one running, or one started now (detached, outliving the
* session) and waited for up to `wait` ms; with `start` false (STIFT_DEV=0) only the one running. Null when the project doesn't use stift or there is nothing to start;
* else { app, pm, where, cli } with `marker` (it runs: `started` when this call started it), `exited` and the log's
* `tail` (it couldn't start), or neither (still starting).
*/
async function ensure(project, { wait = 1e4, start = process.env.STIFT_DEV !== "0" } = {}) {
	const found = findApp$1(project);
	if (!found) return null;
	const { dir: app, pkg } = found;
	const pm = packageManager$1(app, pkg);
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
	for (const until = Date.now() + wait; Date.now() < until; await sleep$1(200)) {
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
/** The SessionStart hook: Claude Code's hook output, or null to say nothing. */
async function sessionStart$1(project, { wait = 1e4 } = {}) {
	if (process.env.STIFT_DEV === "0") return null;
	const r = await ensure(project, { wait });
	if (!r) return null;
	const { pm, cli, where, marker: m } = r;
	if (m && !r.started) return hookSay(`stift is running on ${host(m.url)}.`, `The app's dev server runs at ${m.url} (pid ${m.pid}). Don't start another one.`);
	if (m) return hookSay(`stift started the dev server on ${host(m.url)}. It keeps running after this session. ${cli} dev log shows its output, ${cli} dev stop stops it, and STIFT_DEV=0 leaves starting it to you.`, `stift started the app's dev server in the background (\`${pm} run dev\` in ${where}): ${m.url}, pid ${m.pid}. It keeps running after this session ends. Don't start another one. Its output, with any build errors: \`${cli} dev log\`; \`${cli} dev stop\` stops it.`);
	if (r.exited !== void 0) return hookSay(`stift couldn't start the dev server: ${pm} run dev ${r.exited === "not found" ? `failed because ${pm} wasn't found` : `exited with ${r.exited}`}. ${cli} dev log shows why.`, `stift ran \`${pm} run dev\` in ${where} in the background and it ${r.exited === "not found" ? `failed: ${pm} was not found` : `exited with ${r.exited}`}. The last lines of its output (${r.log}):\n${r.tail}`);
	return hookSay(`stift is starting the dev server (${pm} run dev in ${where}). ${cli} dev log shows its output.`, `stift is starting the app's dev server in the background (\`${pm} run dev\` in ${where}); it isn't listening yet. Don't start another one. Its output: \`${cli} dev log\`.`);
}
/** Stops the dev server the hook started for `app`; a sentence about what it did. */
async function stop(app) {
	const s = read(startFile(app));
	const m = await running(app);
	if (!s || !alive(s.pid)) {
		fs.rmSync(startFile(app), { force: true });
		return m ? `The dev server at ${m.url} wasn't started by stift: stop it where it runs.` : "No dev server started by stift runs for this app.";
	}
	const kill = (pid) => {
		if (process.platform === "win32") {
			try {
				execFileSync("taskkill", [
					"/T",
					"/F",
					"/PID",
					String(pid)
				], { stdio: "ignore" });
			} catch {}
			return;
		}
		try {
			process.kill(-pid, "SIGTERM");
		} catch {
			try {
				process.kill(pid, "SIGTERM");
			} catch {}
		}
	};
	if (m && process.platform !== "win32") {
		let group = m.pid;
		try {
			group = Number(execFileSync("ps", [
				"-o",
				"pgid=",
				"-p",
				String(m.pid)
			], { encoding: "utf8" }).trim()) || m.pid;
		} catch {}
		kill(group);
	}
	kill(s.pid);
	for (let i = 0; i < 25 && (alive(s.pid) || m && alive(m.pid)); i++) await sleep$1(200);
	fs.rmSync(startFile(app), { force: true });
	if (m && !alive(m.pid)) fs.rmSync(markerFile(m.root), { force: true });
	return `Stopped the dev server stift started${m ? ` at ${m.url}` : ""}.`;
}
var markerFile, startFile, logFile, read, alive, sleep$1, listens, LOCKS, runStift, CLAUDE_ENV, hookSay;
var init_devserver = __esmMin((() => {
	init_shared();
	markerFile = (root) => projectFile(root, "dev");
	startFile = (app) => projectFile(app, "devstart");
	logFile = (app) => projectFile(app, "log");
	read = (file) => {
		try {
			return JSON.parse(fs.readFileSync(file, "utf8"));
		} catch {
			return null;
		}
	};
	alive = (pid) => {
		try {
			return process.kill(pid, 0), true;
		} catch (e) {
			return e.code === "EPERM";
		}
	};
	sleep$1 = (ms) => new Promise((ok) => setTimeout(ok, ms));
	listens = (url) => new Promise((done) => {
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
	LOCKS = [
		["pnpm-lock.yaml", "pnpm"],
		["yarn.lock", "yarn"],
		["bun.lock", "bun"],
		["bun.lockb", "bun"],
		["package-lock.json", "npm"]
	];
	runStift = (pm) => ({
		pnpm: "pnpm exec stift",
		yarn: "yarn stift",
		bun: "bunx stift"
	})[pm] ?? "npx stift";
	CLAUDE_ENV = /^(CLAUDECODE|CLAUDE_CODE_\w+|CLAUDE_PROJECT_DIR|CLAUDE_PLUGIN_\w+|CLAUDE_ENV_FILE)$/;
	hookSay = (message, context) => ({
		systemMessage: message,
		hookSpecificOutput: {
			hookEventName: "SessionStart",
			additionalContext: context
		}
	});
}));
// agent/claude/sessionstart.ts
init_shared();
/** The oldest Claude Code that runs mods in the terminal (the desktop app's copy: 2.1.286). */
const MODS = "2.1.287";
const DAY = 864e5;
for (const [dir, keep] of [[path.join(DIR, "sessions"), () => false], [DIR, (f, st) => !/^(turn|brief)-/.test(f) || st.size > 0]]) try {
	for (const f of fs.readdirSync(dir)) {
		const file = path.join(dir, f);
		const st = fs.statSync(file);
		if (st.isFile() && Date.now() - st.mtimeMs > DAY && !keep(f, st)) fs.rmSync(file, { force: true });
	}
} catch {}
const project = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();
if (!usesStift(project)) process.exit(0);
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const mark = modMark(process.env.CLAUDE_CODE_SESSION_ID);
/** Whether the mod marked this session, within a few seconds: it starts alongside this hook. */
async function modded() {
	if (!mark) return true;
	for (const end = Date.now() + 5e3; Date.now() < end; await sleep(100)) if (fs.existsSync(mark)) return true;
	return false;
}
const { findApp, newerAllowed, packageManager, sessionStart } = await Promise.resolve().then(() => (init_devserver(), devserver_exports));
const { version: plugin } = JSON.parse(fs.readFileSync(new URL("./.claude-plugin/plugin.json", import.meta.url), "utf8"));
const app = findApp(project);
const installed = app && installedVersion(app.dir, real(project));
const newer = installed && older(installed, plugin) ? newerAllowed(app.dir, packageManager(app.dir, app.pkg), installed) : null;
const [dev, mods, update] = await Promise.all([
	sessionStart(project),
	modded(),
	newer
]);
const old = mods ? null : `stift needs Claude Code ${MODS} or later to hear comments from the page. Run \`claude update\`, then start a new session.`;
const behind = update ? `The stift plugin is ${plugin}, and the app's npm package is still ${installed}. Type /stift to update the package too.` : null;
const message = [
	dev?.systemMessage,
	old,
	behind
].filter(Boolean).join("\n");
if (message) process.stdout.write(JSON.stringify({
	...dev,
	systemMessage: message
}));
export {};
