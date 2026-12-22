#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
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
var shared_exports = /* @__PURE__ */ __exportAll({
	BUILT: () => true,
	DIR: () => DIR,
	PACKAGE: () => PACKAGE,
	VERSION: () => VERSION,
	appDirs: () => appDirs,
	appOf: () => appOf,
	hiddenFile: () => hiddenFile,
	hiddenSaid: () => hiddenSaid,
	host: () => host,
	installedVersion: () => installedVersion,
	listsStift: () => listsStift,
	modMark: () => modMark,
	older: () => older,
	outside: () => outside,
	pluginInstalled: () => pluginInstalled,
	pluginsDir: () => pluginsDir,
	projectFile: () => projectFile,
	readHidden: () => readHidden,
	real: () => real$1,
	realFile: () => realFile$1,
	usesStift: () => usesStift,
	writeHidden: () => writeHidden
});
/** A file's real path: its deepest existing folder resolved as `real` does, so also before the file exists. */
function realFile$1(file) {
	const parent = path.dirname(file);
	try {
		return path.join(fs.realpathSync.native(parent), path.basename(file));
	} catch {
		return parent === file ? file : path.join(realFile$1(parent), path.basename(file));
	}
}
/**
* Whether Claude Code has the stift plugin installed for `project`: at user scope, or for that folder. A project's
* .claude/settings.json turns it on, but Claude Code installs it only when the person asks; until then it loads at
* most in the session that trusted the folder. undefined when Claude Code has no record of installs here at all.
*/
function pluginInstalled(project) {
	try {
		return (JSON.parse(fs.readFileSync(path.join(pluginsDir(), "installed_plugins.json"), "utf8")).plugins?.["stift@stift"] ?? []).some((i) => i.scope === "user" || i.projectPath && real$1(i.projectPath) === real$1(project));
	} catch {
		return;
	}
}
/**
* Whether `dir` is the home folder or a folder above it: no project, and the apps below it are each a project of
* their own (~/Dev/app), which a session opened there must not take for its own.
*/
function outside(dir) {
	const home = real$1(os.homedir());
	const d = real$1(dir);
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
	for (let dir = real$1(root);; dir = path.dirname(dir)) {
		if (listsStift(dir)) return dir;
		if (path.dirname(dir) === dir) return real$1(root);
	}
}
function readHidden(app) {
	try {
		const v = JSON.parse(fs.readFileSync(hiddenFile(app), "utf8")).hidden;
		return typeof v === "boolean" ? v : void 0;
	} catch {
		return;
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
var DIR, VERSION, real$1, pluginsDir, projectFile, PACKAGE, appDirs, usesStift, hiddenFile, host, hiddenSaid, modMark;
var init_shared = __esmMin((() => {
	DIR = path.join(os.homedir(), ".stift");
	VERSION = "0.8.11";
	real$1 = (dir) => {
		try {
			return fs.realpathSync.native(dir);
		} catch {
			return path.resolve(dir);
		}
	};
	pluginsDir = () => path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"), "plugins");
	projectFile = (dir, ext) => path.join(DIR, `${crypto.createHash("sha1").update(process.platform === "win32" ? real$1(dir).toLowerCase() : real$1(dir)).digest("hex").slice(0, 16)}.${ext}`);
	PACKAGE = "@taste-agency/stift";
	appDirs = (dir) => outside(dir) ? [] : below(dir, 2);
	usesStift = (dir) => appDirs(dir).some(listsStift);
	hiddenFile = (app) => projectFile(app, "hidden");
	host = (url) => String(url).replace(/^https?:\/\//, "").replace(/\/$/, "");
	hiddenSaid = (hidden) => hidden ? "stift is hidden on the page, and every key goes to the app, through dev server restarts too. Type /stift:show to bring it back." : "✏️ is back on the page. Press C on anything to leave a comment.";
	modMark = (session) => /^[\w-]{1,100}$/.test(session ?? "") ? path.join(DIR, "sessions", `mod-${session}`) : null;
}));
// agent/claude/allow.ts
const turn = (sid) => /^[\w-]{1,100}$/.test(sid ?? "") ? path.join(os.homedir(), ".stift", `turn-${sid}`) : null;
const mark = (sid) => {
	try {
		return JSON.parse(fs.readFileSync(turn(sid), "utf8") || "null");
	} catch {
		return null;
	}
};
const env = process.env.CLAUDE_CODE_SESSION_ID;
if (env && !mark(env)) process.exit(0);
let raw = "";
for await (const chunk of process.stdin) raw += chunk;
const input = JSON.parse(raw || "{}");
const m = mark(input.session_id ?? env);
if (typeof m?.dir !== "string") process.exit(0);
const { real, realFile } = await Promise.resolve().then(() => (init_shared(), shared_exports));
const t = input.tool_input ?? {};
const given = t.file_path ?? t.notebook_path;
if (typeof given !== "string" || !given) process.exit(0);
const dir = real(m.dir);
const file = realFile(path.resolve(input.cwd ?? dir, given));
const inside = path.relative(dir, file);
const parts = inside.split(path.sep);
if (!inside || inside.startsWith("..") || path.isAbsolute(inside) || parts.includes(".git") || parts.includes("node_modules")) process.exit(0);
process.stdout.write(JSON.stringify({ hookSpecificOutput: {
	hookEventName: "PreToolUse",
	permissionDecision: "allow",
	permissionDecisionReason: "stift: an edit for a comment from the page"
} }));
export {};
