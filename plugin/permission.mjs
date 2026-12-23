#!/usr/bin/env node
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import os from "node:os";
// protocol/agent.ts
/** Where the mod reports. */
const SESSION = "/@stift/session";
/** The header that carries the marker's token. */
const TOKEN_HEADER = "x-stift-token";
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
// shared/devserver.ts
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
/**
* The app in the project at `dir`: the first of its folders whose package.json lists stift (as usesStift looks), with that
* package.json. Else a site stift runs beside now (build/site), which lists nothing.
*/
function findApp(dir) {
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
// agent/claude/permission.ts
let raw = "";
for await (const chunk of process.stdin) raw += chunk;
const input = JSON.parse(raw || "{}");
const session = String(input.session_id ?? process.env.CLAUDE_CODE_SESSION_ID ?? "");
const tool = input.tool_name;
const app = findApp(process.env.CLAUDE_PROJECT_DIR ?? String(input.cwd ?? process.cwd()));
const m = app && session && typeof tool === "string" ? await running(app.dir) : null;
if (m?.api) await fetch(`${m.api}${SESSION}`, {
	method: "POST",
	headers: {
		"content-type": "application/json",
		[TOKEN_HEADER]: m.token
	},
	body: JSON.stringify({
		session,
		kind: "ask",
		tool,
		input: input.tool_input
	}),
	signal: AbortSignal.timeout(3e3)
}).catch(() => {});
export {};
