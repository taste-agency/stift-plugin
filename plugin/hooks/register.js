// protocol/agent.ts
/** Where the mod polls. */
const NEXT = "/@stift/next";
/** Where the mod reports. */
const SESSION = "/@stift/session";
/** The header that carries the marker's token. */
const TOKEN_HEADER = "x-stift-token";
/**
* What a mod tells its agent when the page cancels comment `n`, so the agent drops it. `ran`: its turn had started,
* and stift put its files back.
*/
const cancelNote = (n, ran) => `stift: the user canceled comment ${commentTag(n)} from the page${ran ? ", and stift put the files back as they were before it" : ""}. It is no longer asked for: don't make or continue that change, and don't mention it.`;
/** NEXT with its query, as the mod polls it. */
const nextPath = (q) => `${NEXT}?session=${encodeURIComponent(q.session)}&dir=${encodeURIComponent(q.dir)}${q.cancel ? "&cancel=1" : ""}${q.agent ? `&agent=${encodeURIComponent(q.agent)}` : ""}${q.at ? `&at=${q.at.join(",")}` : ""}`;
/**
* The tag that opens a comment's part of a turn's prompt (comments.ts, take) and names it in the mod's note when it is
* cancelled: the mod knows a turn is the comment's by finding it in the turn's text (register.ts, turn.start).
*/
const commentTag = (n) => `stift #${n}`;
/**
* The prompt the mod submits for a comment: its line (NextAnswer `line`) after the pencil that stands in for stift
* (docs/voice.md), since Claude Code shows a plugin's prompt after its own ❯ like the person's.
*/
const commentPrompt = (line) => `✏️ ${line}`;
/**
* The comments a mod was handed that aren't over for the dev server yet. The dev server can go away at any moment (it
* restarts when its config changes), with an answer or a report on its way, and it takes the comment at work up again
* from disk. So what ends a comment, its turn's End or the Cancel that stopped it, is reported until the dev server has
* it, and each poll says which comments the mod has (NextQuery `at`). Without either, that comment stays at work
* forever, and those behind it wait.
*/
function handed() {
	const has = /* @__PURE__ */ new Set();
	let unheard = [];
	/** Comments `n` are over, as `e` says. */
	const over = async (n, e, send) => void (await send(e) ? n.forEach((x) => has.delete(x)) : unheard.push({
		n,
		e
	}));
	return {
		take: (n) => n.forEach((x) => has.add(x)),
		over,
		/** Before each poll: reports again what the dev server didn't get, then says which comments the mod has. */
		async at(send) {
			for (const { n, e } of unheard.splice(0)) await over(n, e, send);
			return [...has];
		},
		/** Another session: it was handed nothing. */
		clear: () => (has.clear(), unheard = [])
	};
}
const str = (v) => typeof v === "string";
const obj = (v) => typeof v === "object" && v !== null && !Array.isArray(v) ? v : void 0;
/** A poll's answer as the mod takes it: a NextAnswer, with `text` (and `line`) only when it is a brief. */
function readNext(body) {
	const a = obj(body) ?? {};
	return {
		version: str(a.version) ? a.version : "",
		...str(a.text) && a.text && {
			text: a.text,
			n: Array.isArray(a.n) ? a.n.filter(Number.isInteger) : [],
			...str(a.line) && a.line && { line: a.line },
			...str(a.by) && a.by && { by: a.by }
		},
		wait: a.wait === true,
		other: a.other === true,
		hidden: a.hidden === true,
		...Number.isInteger(a.cancel) && { cancel: a.cancel }
	};
}
// protocol/home.ts
/**
* The mod's mark, ~/.stift/sessions/mod-<session> (shared.ts, modMark), as a mod with the brief hook writes it. A plugin
* update reloads the mod in the same session but keeps the command hooks the session started with, so the mark says
* which those are: a mark an older mod left has no brief hook behind it.
*/
const BRIEF_HOOK = "brief";
// shared/wordmark.ts
const LETTERS = [
	String.raw`         __  _  ______`,
	String.raw`   _____/ /_(_)/ __/ /_`,
	String.raw`  / ___/ __/ // /_/ __/`,
	String.raw` (__  ) /_/ // __/ /_`,
	String.raw`/____/\__//_/_/  \__/`
];
/**
* The wordmark. `markdown`: for Claude Code, which draws a
* command's reply as Markdown: its `_` and `\` escaped, so they show as they are and not as emphasis or escapes.
*/
function wordmark({ markdown = false } = {}) {
	const text = LETTERS.join("\n");
	return markdown ? text.replace(/[\\_*`]/g, (c) => `\\${c}`) : text;
}
// agent/claude/hooks/register.ts
const POLL_FAIL_MS = 3e3;
/** How long after an agent's `stift init` the first listening session still opens the page (welcome()). */
const FRESH_MS = 36e5;
/** How long a comment the person interrupted (Esc) waits for their next message before it is given up. */
const INTERRUPTED_MS = 6e5;
/**
* The oldest npm package this plugin listens to: 0.8.0, the reworked package, whose dev server speaks the protocol as
* protocol/agent.ts defines it for both ends. /stift runs init from the package of the plugin's own version, and init
* adds >=this to the app, not that version: a package manager that holds new releases back for a day (pnpm 11 and
* later) then picks the newest it allows, and updates reach every later release. While this floor is a release of
* today, such a package manager installs it only with the exception init points out. Raise it only when the mod needs
* something newer.
*/
const PACKAGE_MIN = "0.8.0";
let state = null;
let loop = 0;
let target = null;
let sid = "";
let home = "";
let cwd = "";
let pending = null;
let commentTurn = null;
let stopping = null;
let skipping = null;
const ended = [];
let unsent = [];
let retrying = false;
let settingUp = false;
let interrupted = null;
let restartAt = null;
let hidden = false;
const comments = handed();
let hookless = false;
/**
* The band while this copy of the plugin runs without an install (mod.ts find, `unkept`), in place of what it says
* otherwise: the whole command fits 80 columns.
*/
const NOT_INSTALLED = "stift isn't installed. Run claude plugin install stift@stift --scope user";
let unkept = false;
/** Where the session draws (session.start `surface`): `terminal` under the REPL, where /stift's reply opens with the wordmark. */
let surface = null;
/** Where the app runs, as stift says it (`localhost:5174`): as shared.ts host (a mod can't import a file that imports Node). */
const host = (url) => String(url).replace(/^https?:\/\//, "").replace(/\/$/, "");
/** The band's one line, or nothing. Every line it shows comes through here: as few words as say it (docs/voice.md). */
const band = ($, text) => {
	state = text ? unkept ? NOT_INSTALLED : text : null;
	$.ui.invalidate("ui.render");
};
const debug = ($, text) => $.ui.log(`stift: ${text}`, { to: "debug" });
/** Runs the Node helper, built from mod.ts as dist/plugin/mod.mjs, with `args`: its one JSON line, or null. */
async function node($, args, timeoutMs = 3e4) {
	try {
		const r = await $.process.run([
			"node",
			`${$.plugin.root}/mod.mjs`,
			...args
		], { timeoutMs });
		return JSON.parse(r.stdout.trim().split("\n").at(-1) || "null");
	} catch (err) {
		debug($, `mod.mjs ${args[0]} failed: ${String(err)}`);
		return null;
	}
}
const turnFile = () => `${home}/.stift/turn-${sid}`;
/** The brief of the comment handed over, for the plugin's UserPromptSubmit hook (brief.ts), which empties it. */
const briefFile = () => `${home}/.stift/brief-${sid}`;
/** The mod's mark (shared.ts, modMark): this Claude Code runs mods. The SessionStart hook looks for it. */
const modFile = () => `${home}/.stift/sessions/mod-${sid}`;
/**
* Reports to the dev server what the session does (agent.ts).
*/
const post = async ($, body) => await send($, body) ?? {};
/** `post`, or null when the dev server didn't get it. */
async function send($, body) {
	if (!target) return null;
	try {
		const r = await $.http.fetch(`${target.api}${SESSION}`, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				[TOKEN_HEADER]: target.token
			},
			body: JSON.stringify({
				session: sid,
				...body
			})
		});
		return r.ok ? JSON.parse(r.text || "{}") : null;
	} catch {
		return null;
	}
}
/**
* Finds the app and its dev server (starting one with `start`), then listens; says in the band what it found. While
* it doesn't listen it looks again: every 10 s where the project uses stift (a dev server started or restarted later),
* and after each turn anywhere (a turn may have set stift up).
*/
async function find($, start) {
	const f = await node($, [
		"find",
		cwd,
		...start ? ["--start"] : []
	], 6e4);
	if (!f) return band($, null), null;
	noticeAutoUpdate($, f);
	unkept = !!(f.stift && f.unkept);
	if (!f.stift) return band($, f.candidate ? "stift isn't set up here. Type /stift to add it." : null), f;
	const old = !!f.api && older(f.running, "0.8.0");
	if (!f.api || old) {
		target = null;
		loop += 1;
		const mine = loop;
		$.clock.after(1e4, () => void (mine === loop && find($, false)));
		const updated = restartAt || f.installed && !older(f.installed, "0.8.0");
		if (old) band($, updated ? "Restart the dev server to load the new stift version." : `This dev server runs stift ${f.running}. Type /stift to update it.`);
		else band($, f.failed ? `The dev server didn't start. ${f.cli} dev log shows why.` : "stift is waiting for the dev server.");
		return f;
	}
	restartAt = null;
	target = {
		api: f.api,
		token: f.token,
		url: f.url,
		project: f.project
	};
	hidden = (await post($, {
		kind: "hello",
		agent: "claude-code"
	})).hidden === true;
	band($, listeningLine({}));
	loop += 1;
	const mine = loop;
	$.clock.after(0, () => void listen($, mine, 0));
	if (f.fresh && !settingUp) welcome($, f);
	return f;
}
/**
* An agent's `stift init` set this app up (INSTALL.md), and the plugin listens to it now: it does what /stift does
* after init, once, in the one session that settles the mark. The telemetry question in Claude Code's own dialog when
* it was never answered, then the page, unless that setup is over an hour old.
*/
async function welcome($, f) {
	if (!(await node($, ["settle", f.app]))?.settled) return;
	if (f.telemetry === null && !f.telemetryOff) await askTelemetry($, f);
	if (f.url && Date.now() - Date.parse(f.fresh) < FRESH_MS) await node($, ["open", f.url]);
}
/** Whether version `a` is older than `b`, by major.minor.patch. */
function older(a, b) {
	const [x, y] = [a, b].map((v) => (/^(\d+)\.(\d+)\.(\d+)/.exec(v ?? "") ?? []).slice(1).map(Number));
	const i = x.findIndex((n, k) => n !== y[k]);
	return i >= 0 && x[i] < y[i];
}
/** One long poll at a time; each ends with comments or after 20 s, and the next starts at once. */
async function listen($, mine, failures) {
	if (mine !== loop || !target) return;
	const at = await comments.at((e) => send($, e));
	if (mine !== loop || !target) return;
	let r;
	try {
		r = await $.http.fetch(`${target.api}${nextPath({
			session: sid,
			dir: target.project,
			cancel: true,
			agent: "claude-code",
			at
		})}`, { headers: { [TOKEN_HEADER]: target.token } });
	} catch {
		r = null;
	}
	if (mine !== loop) return;
	if (!r || r.status !== 200) {
		band($, "The dev server stopped. stift reconnects when it's back.");
		if (failures >= 2) return void $.clock.after(POLL_FAIL_MS * 2, () => void find($, false));
		$.clock.after(POLL_FAIL_MS, () => void listen($, mine, failures + 1));
		return;
	}
	const a = readNext(JSON.parse(r.text || "{}"));
	hidden = a.hidden;
	if (!unsent.length && (failures || state !== listeningLine(a))) band($, listeningLine(a));
	if (a.cancel !== void 0) cancel($, a.cancel);
	if (a.text) hand($, {
		n: a.n,
		text: a.text,
		line: a.line
	});
	$.clock.after(0, () => void listen($, mine, 0));
}
const listeningLine = (a) => a.other ? "stift is listening in another Claude Code session." : interrupted ? `You interrupted comment #${interrupted[0]}. Your next message continues it.` : hidden ? "stift is hidden on the page. Type /stift:show to bring it back." : target?.url ? `stift is listening on ${host(target.url)}.` : "stift is listening.";
/** The band's line while listening, unless a comment waits. */
const listened = ($) => !unsent.length && band($, listeningLine({}));
/**
* Hands a comment to the session as a turn of its own. Its prompt is the comment's line (NextAnswer `line`), and its
* brief waits in the brief file for the plugin's UserPromptSubmit hook (brief.ts), which gives it to Claude with that
* prompt. The prompt is the brief itself without a line (an older dev server), in a session without that hook
* (`hookless`), or when the file can't be written.
* Claude Code drops a plugin's prompt while the person's Esc stands (until they send something): the comment is kept,
* the page is told why it waits, and it is tried again every ten seconds and at the next turn's end; the band says what
* it waits for.
*/
async function hand($, c) {
	pending = c;
	comments.take(c.n);
	const hook = !!c.line && !hookless && await $.fs.write(briefFile(), JSON.stringify({
		n: c.n[0],
		text: c.text
	})).then(() => true, () => false);
	c.briefed = !hook;
	const sent = await $.prompt.submit({ text: hook && c.line ? commentPrompt(c.line) : c.text }).catch((err) => ({ drop: String(err) }));
	if (sent.drop === void 0) return void (target && listened($));
	debug($, `comment dropped: ${sent.drop}`);
	pending = null;
	unsent.push(c);
	post($, { kind: "dropped" });
	band($, `${unsent.length > 1 ? `Your ${unsent.length} comments are` : "Your comment is"} on hold until you send a message.`);
	if (!retrying) retrying = true, $.clock.after(1e4, () => void retry($));
}
function retry($) {
	retrying = false;
	for (const c of unsent.splice(0)) hand($, c);
}
/**
* Tells Claude that comment `n` was cancelled, so no later turn goes on with it: a note it reads with its next request,
* which starts no turn. `ran`: its turn had started, and stift put its files back.
*/
async function told($, n, ran) {
	const text = cancelNote(n, ran);
	await $.session.append({ message: {
		type: "user",
		content: [{
			type: "text",
			text
		}]
	} }).catch((err) => debug($, `cancel note: ${err}`));
}
/**
* The page cancelled comment `n` (⌘Z), and nothing of it may run on: reported to the dev server, which then takes
* what its turn changed back out of the files. Its turn running, it is stopped ($.turn.abort), that turn only, with its
* tools and subagents; handed to Claude Code but not started yet, its turn is ended as it starts (`turn.start`);
* dropped after Esc, it isn't tried again. Refused when a message the person sent Claude Code may be part of that turn:
* stopping it would stop theirs.
*/
async function cancel($, n) {
	const has = (c) => !!c?.n.includes(n);
	const answer = async (a) => {
		const e = {
			kind: "cancel",
			n,
			...a
		};
		await (a.ok ? comments.over([n], e, (x) => send($, x)) : post($, e));
	};
	if (has(commentTurn) || has(pending)) {
		const c = has(commentTurn) ? commentTurn : pending;
		if (c.typed) return answer({
			ok: false,
			reason: "typed"
		});
		if (c === pending) return pending.cancelled = true, await told($, n, false), answer({
			ok: true,
			started: false
		});
		const { turnId } = c;
		stopping = turnId;
		try {
			await $.turn.abort({ turnId });
		} catch (err) {
			stopping = null;
			debug($, `cancel #${n}: ${err}`);
			return answer({
				ok: false,
				reason: err instanceof TypeError ? "plugin" : "refused"
			});
		}
		stopping = null;
		if (commentTurn?.turnId === turnId) commentTurn = null;
		await $.fs.write(turnFile(), "").catch(() => {});
		await told($, n, true);
		return answer({
			ok: true,
			started: true
		});
	}
	const i = unsent.findIndex(has);
	if (i >= 0) return unsent.splice(i, 1), listened($), answer({
		ok: true,
		started: false
	});
	if (interrupted?.includes(n)) return interrupted = null, listened($), await told($, n, true), answer({
		ok: true,
		started: true
	});
	if (ended.includes(n)) return answer({
		ok: false,
		reason: "ended"
	});
	return answer({ ok: true });
}
function register(on) {
	on("session.start", async ($, e, next) => {
		const started = await next(e);
		surface = e.surface ?? null;
		loop += 1;
		target = null;
		commentTurn = null;
		pending = null;
		comments.clear();
		state = null;
		sid = await $.session.id();
		home = await $.env.get("HOME") ?? await $.env.get("USERPROFILE") ?? "";
		if (await $.fs.read(turnFile()).catch(() => "")) await $.fs.write(turnFile(), "").catch(() => {});
		const mark = await $.fs.read(modFile()).catch(() => "");
		hookless = !!mark && mark !== "brief";
		if (!mark) await $.fs.write(modFile(), BRIEF_HOOK).catch(() => {});
		if (!e.isInteractive && await $.env.get("CLAUDE_CODE_ENTRYPOINT") !== "claude-desktop") return started;
		cwd = e.cwd;
		noticeUpdate($);
		await $.command.register({
			name: "stift",
			description: "Set stift up in this app. You comment on the running page, and Claude makes each change from here."
		}).catch((err) => debug($, `register /stift: ${err}`));
		$.clock.after(0, () => void find($, true));
		return started;
	});
	on("session.end", async ($, e, next) => {
		loop += 1;
		await post($, { kind: "bye" });
		target = null;
		if (sid) {
			await $.fs.write(turnFile(), "").catch(() => {});
			await node($, ["forget", sid], 5e3);
		}
		return next(e);
	});
	on("command.run", { command: "stift" }, async ($, e) => setup($, e));
	on("command.run", { command: "stift:hide" }, async ($) => hideShow($, "hide"));
	on("command.run", { command: "stift:show" }, async ($) => hideShow($, "show"));
	on("turn.start", async ($, e, next) => {
		const main = e.agentId === void 0 && !!target;
		const c = main && pending && (pending.n.length === 0 || e.text.includes(commentTag(pending.n[0]))) ? pending : null;
		if (c && !c.cancelled && !c.briefed) await brief($, c);
		const out = await next(e);
		if (!main) return out;
		if (c && c === pending) {
			pending = null;
			if (c.cancelled) return skipping = e.turnId, out;
			await own($, e.turnId, c.n, c.typed);
		} else if (interrupted) {
			const n = interrupted;
			interrupted = null;
			await own($, e.turnId, n, true);
			listened($);
		} else post($, {
			kind: "turn",
			comment: false,
			turn: e.turnId,
			prompt: e.text.slice(0, 8e3)
		});
		return out;
	});
	on("turn.step", async function* ($, e, next) {
		if (e.agentId === void 0 && e.turnId === skipping) return {
			turnId: e.turnId,
			index: e.index,
			answer: "",
			toolUses: [],
			stopReason: "end_turn",
			usage: null
		};
		return yield* next(e);
	});
	on("tool.call", async ($, e, next) => {
		if (!target) return next(e);
		const { tool, tool_use_id: id, agentId, ...input } = e;
		const comment = !!commentTurn;
		if (agentId !== void 0 && !comment) return next(e);
		const pre = {
			kind: "tool",
			phase: "pre",
			tool,
			id,
			input,
			comment
		};
		if (comment) {
			const r = await post($, pre);
			if (typeof r.deny === "string") return { deny: r.deny };
		} else post($, pre);
		const out = await next(e);
		const res = out?.result && typeof out.result === "object" ? out.result : {};
		const response = {
			stdout: res.stdout,
			stderr: res.stderr,
			mode: res.mode,
			numLines: res.numLines,
			numFiles: res.numFiles
		};
		const failed = out?.deny !== void 0 || out?.isError === true;
		post($, {
			kind: "tool",
			phase: "post",
			tool,
			id,
			input,
			comment,
			failed,
			response
		});
		return out;
	});
	on("turn.complete", async ($, e, next) => {
		const done = await next(e);
		if (e.agentId !== void 0) return done;
		if (skipping === e.turnId) skipping = null;
		if (commentTurn && commentTurn.turnId === e.turnId) {
			const { n } = commentTurn;
			commentTurn = null;
			if (stopping !== e.turnId && e.reason !== "aborted") ended.push(...n), ended.splice(0, ended.length - 20);
			await $.fs.write(turnFile(), "").catch(() => {});
			if (stopping === e.turnId) stopping = null;
			else if (e.reason === "aborted") {
				interrupted = n;
				post($, {
					kind: "end",
					comment: true,
					turn: e.turnId,
					interrupted: true
				});
				band($, listeningLine({}));
				$.clock.after(INTERRUPTED_MS, () => {
					if (interrupted !== n) return;
					interrupted = null;
					ended.push(...n), ended.splice(0, ended.length - 20);
					comments.over(n, {
						kind: "end",
						comment: true,
						turn: e.turnId,
						n,
						stale: true
					}, (x) => send($, x));
					listened($);
				});
			} else comments.over(n, {
				kind: "end",
				comment: true,
				turn: e.turnId,
				n,
				failed: e.reason === "error",
				last: e.answer?.slice(-4e3)
			}, (x) => send($, x));
		} else if (target) post($, {
			kind: "end",
			comment: false,
			turn: e.turnId
		});
		if (unsent.length) $.clock.after(0, () => retry($));
		if (!target && state && !settingUp) $.clock.after(0, () => void find($, false));
		return done;
	});
	on("prompt.submit", async ($, e, next) => {
		for (const c of [pending, commentTurn]) if (c) c.typed = true;
		return next(e);
	});
	on("ui.render", { component: "AbovePrompt" }, async ($, e, next) => {
		if (!state || e.props?.hasSurvey) return next(e);
		const { Text } = $.ui.resolve(e);
		return Text({
			dimColor: true,
			children: state
		});
	});
}
/**
* Makes the turn `turnId` the work on comments `n`: the edit gate allows its edits, the dev server records them.
* `typed`: a message of the person's may be part of the turn.
*/
async function own($, turnId, n, typed = false) {
	commentTurn = {
		turnId,
		n,
		typed
	};
	await $.fs.write(turnFile(), JSON.stringify({
		dir: target.project,
		n
	})).catch(() => {});
	post($, {
		kind: "turn",
		comment: true,
		turn: turnId
	});
}
/**
* The comment `c` was submitted as its line alone, and its turn starts: the plugin's UserPromptSubmit hook (brief.ts)
* has handed Claude the brief and emptied the brief file. A brief still there means the hook didn't run, though the
* mod's mark said it would (session.start): Claude then reads the brief as a message ($.session.append, which starts no
* turn) with this turn's next request, and the session's later comments go with their whole brief as the prompt.
*/
async function brief($, c) {
	if (!await $.fs.read(briefFile()).catch(() => "")) return;
	hookless = true;
	await $.fs.write(briefFile(), "").catch(() => {});
	debug($, `#${c.n[0]}: the brief hook didn't run, so the brief goes as a message`);
	await $.session.append({ message: {
		type: "user",
		content: [{
			type: "text",
			text: c.text
		}]
	} }).catch((err) => debug($, `brief: ${err}`));
}
/** The plugin was updated since the last session: said once. */
async function noticeUpdate($) {
	try {
		const { version } = JSON.parse(await $.fs.read(`${$.plugin.root}/.claude-plugin/plugin.json`));
		const was = await $.store.get("version");
		if (was !== version) await $.store.set("version", version);
		if (was && was !== version) await $.ui.toast(`stift was updated to ${version}.`);
	} catch (err) {
		debug($, `update notice: ${err}`);
	}
}
/**
* Claude Code drops `autoUpdate` from the stift marketplace's entry in the user's settings when a command declares the
* marketplace again (`claude plugin install … --marketplace`, `claude plugin marketplace add`). The person had it on,
* and nothing they did turned it off: they are told once, with where to turn it back on.
*/
async function noticeAutoUpdate($, f) {
	try {
		if (f.autoUpdate === void 0) return;
		const was = await $.store.get("autoUpdate");
		if (was !== f.autoUpdate) await $.store.set("autoUpdate", f.autoUpdate);
		if (was === true && f.autoUpdate === null) await $.ui.toast("Auto-update for stift went off when its marketplace was added again. Turn it back on in /plugin, Marketplaces, stift.", { timeoutMs: 12e3 });
	} catch (err) {
		debug($, `auto-update notice: ${err}`);
	}
}
/** /stift:hide and /stift:show: the switch for the app (mod.ts), which a running dev server hears at once. A command's answer, shown to the person alone. */
async function hideShow($, verb) {
	cwd ||= await $.session.cwd();
	const r = await node($, [verb, cwd]);
	if (!r) return {
		text: `stift couldn't ${verb} itself in this app.`,
		isTextDisplayOnly: true
	};
	if (r.stift === false) return {
		text: "stift isn't set up in this project. Type /stift to set it up.",
		isTextDisplayOnly: true
	};
	if (r.older) return {
		text: r.said,
		isTextDisplayOnly: true
	};
	hidden = verb === "hide";
	if (target) listened($);
	return {
		text: r.said,
		isTextDisplayOnly: true
	};
}
/**
* /stift: `stift init` in the project, the telemetry question beside it, then the page. A command's answer, shown to
* the person alone; in a terminal wide enough for it (`e.presentation`), it opens with the wordmark once stift is set up.
*/
async function setup($, e) {
	if (settingUp) return {
		text: "stift is already being set up.",
		isTextDisplayOnly: true
	};
	settingUp = true;
	try {
		cwd ||= await $.session.cwd();
		const f = await node($, ["find", cwd]);
		if (f?.outside) return {
			text: "This is your home folder, not a project. Open Claude Code in your app's folder, then type /stift.",
			isTextDisplayOnly: true
		};
		const asked = f && f.telemetry === null && !f.telemetryOff ? askTelemetry($, f) : Promise.resolve();
		const { version } = JSON.parse(await $.fs.read(`${$.plugin.root}/.claude-plugin/plugin.json`));
		const spec = await $.env.get("STIFT_PACKAGE") || `@taste-agency/stift@${version}`;
		band($, "Setting up stift…");
		const lines = [];
		const run = $.process.spawn({
			argv: [
				"npx",
				"-y",
				"--package",
				spec,
				"stift",
				"init",
				"--min",
				PACKAGE_MIN
			],
			cwd: f?.stift && f.app || cwd,
			env: {
				npm_config_yes: "true",
				FORCE_COLOR: "0",
				STIFT_FROM_PLUGIN: "1"
			}
		});
		let buf = "";
		for await (const chunk of run) {
			buf += chunk.text;
			for (let nl; (nl = buf.indexOf("\n")) >= 0; buf = buf.slice(nl + 1)) {
				const line = buf.slice(0, nl).trim();
				if (!line) continue;
				lines.push(line);
				if (/…$/.test(line)) band($, line);
			}
		}
		if (buf.trim()) lines.push(buf.trim());
		const { code } = await run.result;
		await asked;
		const r = result(lines);
		if (code === 1 || code === null || !r) {
			await find($, false);
			return {
				text: `stift couldn't set itself up in this app. This is what failed:\n${lines.filter((l) => !/…$/.test(l) && !/^RESULT /.test(l) && !/^npm (warn|notice)/i.test(l)).slice(-10).join("\n")}`,
				isTextDisplayOnly: true
			};
		}
		restartAt = r.restart;
		const found = await find($, !r.restart);
		if (found?.fresh) await node($, ["settle", found.app]);
		const url = r.url ?? found?.url;
		if (url && !r.restart) await node($, ["open", url]);
		const now = found ?? f;
		const tele = !now || now.telemetryOff ? null : now.telemetry === null ? "You didn't answer the telemetry question, so nothing is sent. Run `npx stift telemetry` in a terminal to answer it." : `${SENDS[now.telemetry] ?? ""} Run \`npx stift telemetry\` to change that.`;
		const head = r.restart ? `Restart your dev server on ${host(r.restart)} so it loads the new stift. Until then, comments still reach this session, and stift notices the restart by itself.` : url ? `✏️ is running on ${host(url)}. Press C on anything on the page to leave a comment, and Claude makes the edit from here.` : "stift is set up. Start your dev server as usual, and stift shows on its page.";
		const text = [...surface === "terminal" && (e?.presentation?.columns ?? 0) >= 40 ? [
			"",
			wordmark({ markdown: true }),
			"\xA0"
		] : [], ...[
			head,
			...r.notes,
			tele
		].filter(Boolean)].join("\n");
		if (code === 2 && r.todo.length) $.clock.after(0, () => void $.prompt.submit({ text: `stift's setup (stift init) left this to do in this project:\n${r.todo.join("\n")}\nDo it, then tell the person, in these words: "✏️ is ready. Press C on anything on the page to leave a comment, and Claude makes the edit from here."` }));
		return {
			text,
			isTextDisplayOnly: true
		};
	} catch (err) {
		return {
			text: `stift couldn't set itself up in this app: ${String(err)}`,
			isTextDisplayOnly: true
		};
	} finally {
		settingUp = false;
	}
}
/** What is sent now, in a sentence: as telemetry.ts SENDS says it (a mod can't import a file that imports Node). */
const SENDS = {
	no: "You answered No, so nothing is sent.",
	usage: "stift sends the stift team how you use it, without your comments.",
	content: "stift sends the stift team how you use it, including your comments."
};
/** `stift init`'s RESULT line: { url, restart, notes, todo }, or null when it printed none. */
function result(lines) {
	try {
		const r = JSON.parse(lines.findLast((l) => l.startsWith("RESULT "))?.slice(7) ?? "null");
		return r && typeof r === "object" ? {
			url: r.url ?? null,
			restart: r.restart ?? null,
			notes: Array.isArray(r.notes) ? r.notes : [],
			todo: Array.isArray(r.todo) ? r.todo : []
		} : null;
	} catch {
		return null;
	}
}
/**
* The telemetry question in Claude Code's own dialog, as `stift telemetry` asks it (QUESTION and ANSWERS in
* telemetry.ts, through mod.ts find), and stored as it stores it. Anything but one of the answers stores nothing.
*/
async function askTelemetry($, f) {
	const picked = await $.ui.ask(f.question, {
		options: Object.values(f.answers),
		header: "stift"
	}).catch(() => null);
	const level = Object.keys(f.answers).find((k) => f.answers[k] === picked);
	if (level) await node($, ["telemetry", level]);
}
export { PACKAGE_MIN, register };
