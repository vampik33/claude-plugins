import { atom, read, update } from "claude-code";
import type { EngineInterface, ProcessRunResult, Register } from "claude-code";

import type { CxJob, CxMode, CxScope } from "../types";
import {
  bandOrder,
  buildPrompt,
  buildRawPrompt,
  chooseBase,
  companionJobId,
  emptyCx,
  failedThread,
  fmtElapsed,
  idleText,
  isPushCommand,
  isSafeRef,
  lastResult,
  parseArgs,
  plural,
  preselect,
  readOutcome,
  resultText,
  SCOPES,
  subcommand,
  target,
  toolFailure,
  toolNotRun,
  toolText,
  trimJobs,
  turnError,
  where,
} from "./core.ts";
import type { BandProps } from "./band.tsx";

const PANE = "codex-review";
const TOOL = "mcp__codex-review__CodexReview";
const POLL_MS = 10_000;
/** How long one wait for the companion lasts; the tool waits again until it exits. */
const WAIT_S = 30;

const cx = atom({ plugin: "codex-review", key: "cx" } as const, emptyCx());

/** What the module keeps outside `$.state`; a reload starts it over. */
type Tracker = {
  suggestAfterPush: boolean;
  preselect: unknown;
  poll: { cancel: () => void } | undefined;
  suggestPending: boolean;
  /** A start is between the press and the job landing in the state: a second press waits */
  starting: boolean;
  /** Whether the surface docks a pane beside the transcript, as last drawn; undefined until known */
  docks: boolean | undefined;
  /** The band's Client failed: the line is plain text until a reload */
  bandFailed: boolean;
};

type StartRequest = {
  mode: CxMode;
  focus: string;
  scope: CxScope;
  base?: string;
  cwd?: string;
  byTool: boolean;
};

/** Runs a command; when it did not run (refused, could not start, timed out), why. */
async function tryRun(
  $: EngineInterface,
  argv: string[],
  cwd?: string,
  timeoutMs?: number,
): Promise<ProcessRunResult | string> {
  return $.process
    .run(argv, { cwd, timeoutMs })
    .catch((err: unknown) =>
      err instanceof Error ? err.message : String(err),
    );
}

/** Runs a command; undefined when it did not run, the reason going to the debug log. */
async function run(
  $: EngineInterface,
  argv: string[],
  cwd?: string,
  timeoutMs?: number,
): Promise<ProcessRunResult | undefined> {
  const r = await tryRun($, argv, cwd, timeoutMs);
  if (typeof r !== "string") return r;
  $.ui.log(`${argv[0]} did not run: ${r}`, { to: "debug" });
  return undefined;
}

async function findCompanion(
  $: EngineInterface,
  home: string,
): Promise<string | undefined> {
  try {
    const installed = JSON.parse(
      await $.fs.read(`${home}/.claude/plugins/installed_plugins.json`),
    );
    const path = installed?.plugins?.["codex@openai-codex"]?.[0]?.installPath;
    return typeof path === "string"
      ? `${path}/scripts/codex-companion.mjs`
      : undefined;
  } catch {
    return undefined;
  }
}

async function detectBase($: EngineInterface, root: string): Promise<string> {
  const pr = await run(
    $,
    ["gh", "pr", "view", "--json", "baseRefName", "--jq", ".baseRefName"],
    root,
    15_000,
  );
  return chooseBase(pr?.exitCode === 0 ? pr.stdout.trim() : undefined);
}

/** The repository the session's directory is in and its HEAD, or undefined. */
async function repoHead(
  $: EngineInterface,
  cwd: string | undefined,
): Promise<{ root: string; sha: string } | undefined> {
  const r = await run($, ["git", "rev-parse", "--show-toplevel", "HEAD"], cwd);
  const [root, sha] = r?.exitCode === 0 ? r.stdout.trim().split("\n") : [];
  return root && sha ? { root, sha } : undefined;
}

/** Why the scope holds nothing to review, or undefined; a git that cannot say lets Codex try. */
async function nothingToReview(
  $: EngineInterface,
  root: string,
  scope: CxScope,
  base: string,
): Promise<string | undefined> {
  if (scope === "changes") {
    const st = await run($, ["git", "status", "--porcelain"], root);
    return st?.exitCode === 0 && !st.stdout.trim()
      ? "Nothing to review: no uncommitted changes."
      : undefined;
  }
  const n = await run($, ["git", "rev-list", "--count", `${base}..HEAD`], root);
  if (n?.exitCode !== 0 || n.stdout.trim() !== "0") return undefined;
  return scope === "session"
    ? "Nothing to review: no commits in this session yet."
    : `Nothing to review: no commits ahead of ${base}.`;
}

/** Starts the companion detached, writing its JSON to the job's folder; a job or why not. */
async function startJob(
  $: EngineInterface,
  t: Tracker,
  req: StartRequest,
): Promise<CxJob | string> {
  const home = await $.env.get("HOME").catch(() => undefined);
  if (!home) return "HOME is not set";
  const companion = await findCompanion($, home);
  if (!companion)
    return "The codex plugin (codex@openai-codex) is not installed: run /plugin to install it, then /codex:setup.";
  const top = await run($, ["git", "rev-parse", "--show-toplevel"], req.cwd);
  if (!top || top.exitCode !== 0)
    return `Not a git repository: ${req.cwd ?? "the session's directory"}`;
  const root = top.stdout.trim();
  let base: string;
  if (req.scope === "changes") base = "HEAD";
  else if (req.scope === "session") {
    const head = (await read($, cx)).sessionHead;
    if (!head || head.root !== root)
      return `No session start recorded for ${root}: Session commits needs the repository the session started in.`;
    base = head.sha;
  } else base = req.base || (await detectBase($, root));
  if (!isSafeRef(base)) return `Not a branch name: ${base}`;
  const empty = await nothingToReview($, root, req.scope, base);
  if (empty) return empty;
  const id = `cx-${(await $.clock.now()).toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const dir = `${home}/.cache/codex-review/${id}`;
  const made = await run($, ["mkdir", "-p", dir]);
  if (made?.exitCode !== 0) return `Cannot create ${dir}`;

  // after "--" the focus is free text, never an option of the companion's
  const focus =
    req.mode === "adversarial" && req.focus ? ["--", req.focus] : [];
  // read-only: never --write; detached so the review outlives this call and a reload
  // Return the companion PID, then close the launcher's pipes before waiting for it.
  const started = await tryRun($, [
    "sh",
    "-c",
    `cd "$1" || exit 1; out="$2"; err="$3"; shift 3
    (
      trap '' HUP
      nohup "$@" > "$out" 2> "$err" & pid=$!
      printf '%s\\n' "$pid"
      exec >/dev/null 2>&1
      wait "$pid" || :
      printf 'exited\\n' > "\${out%.json}.exit"
    ) </dev/null &`,
    "cx",
    root,
    `${dir}/out.json`,
    `${dir}/err.log`,
    "node",
    companion,
    subcommand(req.mode),
    "--json",
    ...(req.scope === "changes"
      ? ["--scope", "working-tree"]
      : ["--base", base]),
    ...focus,
  ]);
  if (typeof started === "string") return `Codex did not start: ${started}`;
  const pid = Number(started.stdout.trim());
  if (started.exitCode !== 0 || !Number.isInteger(pid) || pid <= 0)
    return `Codex did not start: ${started.stderr.trim() || "no pid"}`;

  const job: CxJob = {
    id,
    mode: req.mode,
    repo: root.split("/").pop() || root,
    root,
    base,
    scope: req.scope,
    focus: req.focus,
    dir,
    pid,
    startedAt: await $.clock.now(),
    status: "running",
    byTool: req.byTool,
  };
  await update($, cx, (s) => ({ ...s, jobs: trimJobs([...s.jobs, job]) }));
  ensurePoll($, t);
  return job;
}

/**
 * Whether the launcher recorded an exit, even if the companion wrote nothing.
 * For jobs launched before the marker was added, a complete answer still counts.
 */
async function finishedOnDisk(
  $: EngineInterface,
  dir: string,
): Promise<boolean> {
  const marker = await $.fs.read(`${dir}/out.exit`).catch(() => "");
  if (marker === "exited\n") return true;
  const out = await $.fs.read(`${dir}/out.json`).catch(() => "");
  try {
    JSON.parse(out);
    return true;
  } catch {
    return false;
  }
}

/** Whether the process still runs; undefined when the probe did not run (refused, could not start). */
async function isAlive(
  $: EngineInterface,
  pid: number,
): Promise<boolean | undefined> {
  const r = await run($, ["kill", "-0", String(pid)]);
  return r ? r.exitCode === 0 : undefined;
}

/**
 * Whether the job's pid still runs the companion command the job launched, by
 * its command line: a job's pid can outlive Codex and be reused by another
 * process. Undefined when ps did not answer (refused, missing, or no such
 * process).
 */
async function runsJob(
  $: EngineInterface,
  job: Pick<CxJob, "pid" | "mode">,
): Promise<boolean | undefined> {
  const r = await run($, ["ps", "-o", "args=", "-p", String(job.pid)]);
  if (r?.exitCode !== 0) return undefined;
  return new RegExp(
    `[ /]codex-companion\\.mjs ${subcommand(job.mode)} --json( |$)`,
  ).test(r.stdout.trim());
}

/** Whether the companion is gone, with file evidence when the probe is unavailable. */
async function ended(
  $: EngineInterface,
  job: Pick<CxJob, "pid" | "dir">,
): Promise<boolean> {
  const alive = await isAlive($, job.pid);
  return (
    alive === false ||
    (alive === undefined && (await finishedOnDisk($, job.dir)))
  );
}

/** A failed turn's own error, which the companion's JSON leaves out but its status keeps; else undefined. */
async function companionTurnError(
  $: EngineInterface,
  root: string,
  out: string,
): Promise<string | undefined> {
  const thread = failedThread(out);
  if (!thread) return undefined;
  const home = (await $.env.get("HOME").catch(() => undefined)) ?? "";
  const companion = await findCompanion($, home);
  if (!companion) return undefined;
  const st = await run(
    $,
    ["node", companion, "status", "--json", "--all"],
    root,
  );
  return st?.exitCode === 0 ? turnError(st.stdout, thread) : undefined;
}

/** Reads a finished job's output into the state, once; answers the job as stored. */
async function finishJob(
  $: EngineInterface,
  t: Tracker,
  id: string,
): Promise<CxJob | undefined> {
  const job = (await read($, cx)).jobs.find((j) => j.id === id);
  if (!job || job.status !== "running") return job;
  const [out, err] = await Promise.all([
    $.fs.read(`${job.dir}/out.json`).catch(() => ""),
    $.fs.read(`${job.dir}/err.log`).catch(() => ""),
  ]);
  const outcome = readOutcome(
    job.mode,
    out,
    err,
    await companionTurnError($, job.root, out),
  );
  let done: CxJob | undefined;
  let fresh = false;
  const endedAt = await $.clock.now();
  await update($, cx, (s) => {
    const cur = s.jobs.find((j) => j.id === id);
    if (!cur || cur.status !== "running") {
      done = cur;
      return s;
    }
    fresh = true;
    done = { ...cur, ...outcome, endedAt };
    const jobs = s.jobs.map((j) => (j.id === id ? done! : j));
    if (cur.byTool) return { ...s, jobs };
    return {
      ...s,
      jobs,
      shown: id,
      picked: preselect(done.review?.findings ?? [], t.preselect),
    };
  });
  if (fresh && done && !done.byTool) await announce($, t, done);
  return done;
}

async function announce($: EngineInterface, t: Tracker, job: CxJob) {
  const took = fmtElapsed((job.endedAt ?? job.startedAt) - job.startedAt);
  if (job.status === "failed") {
    $.ui.toast(
      `Codex review failed after ${took}: ${job.error ?? "no output"}`,
    );
  } else {
    $.ui.toast(
      job.review
        ? `Codex ${job.review.verdict} · ${plural(job.review.findings.length, "finding")} · ${took}`
        : `Codex review done · ${took}`,
    );
  }
  // unasked, a pane opens only where it is a sidebar, never over the conversation
  const opened =
    t.docks === true
      ? await $.ui
          .open({ id: PANE, title: "Codex review" })
          .catch(() => undefined)
      : undefined;
  if (!opened?.isPlaced)
    $.ui.toast("Codex findings are ready: /cx last opens them");
}

/** The companion's record of our running job, or undefined when it cannot say. */
async function companionJob(
  $: EngineInterface,
  companion: string,
  job: CxJob,
): Promise<ReturnType<typeof companionJobId>> {
  const st = await run($, ["node", companion, "status", "--json"], job.root);
  return st?.exitCode === 0 ? companionJobId(st.stdout, job) : undefined;
}

/** Every 10 s while a job runs: its phase, or its end. */
async function pollJobs($: EngineInterface, t: Tracker): Promise<void> {
  const running = (await read($, cx)).jobs.filter(
    (j) => j.status === "running",
  );
  if (running.length === 0) {
    t.poll?.cancel();
    t.poll = undefined;
    return;
  }
  const home = (await $.env.get("HOME").catch(() => undefined)) ?? "";
  const companion = await findCompanion($, home);
  for (const job of running) {
    // a refused probe says nothing: the job runs on until a probe or a file says it ended
    if (await ended($, job)) {
      await finishJob($, t, job.id);
      continue;
    }
    if (!companion) continue;
    const phase = (await companionJob($, companion, job))?.phase;
    if (phase && phase !== job.phase)
      await update($, cx, (s) => ({
        ...s,
        jobs: s.jobs.map((j) => (j.id === job.id ? { ...j, phase } : j)),
      }));
  }
}

function ensurePoll($: EngineInterface, t: Tracker) {
  if (!t.poll) t.poll = $.clock.every(POLL_MS, () => void pollJobs($, t));
}

/** Starts a review from /cx or the line's button, asking what to review; what to tell the person. */
async function startReview(
  $: EngineInterface,
  t: Tracker,
  mode: CxMode,
  focus: string,
): Promise<string> {
  if (t.starting) return "A Codex review is already starting.";
  t.starting = true;
  let job: CxJob | string;
  try {
    const answer = await $.ui
      .ask("What should Codex review?", {
        header: "Codex",
        options: Object.keys(SCOPES),
      })
      .catch(() => "");
    const scope = SCOPES[answer];
    if (!scope) return "No Codex review started.";
    const cwd = await $.session.cwd().catch(() => undefined);
    job = await startJob($, t, { mode, focus, scope, cwd, byTool: false });
  } finally {
    t.starting = false;
  }
  if (typeof job === "string") return job;
  return `Codex ${mode} review started in the background: ${job.repo} · ${target(job)}${focus ? ` · "${focus}"` : ""}. /cx cancel stops it.`;
}

/** Opens the pane on the last finished review; false when there is none. */
async function openLast($: EngineInterface, t: Tracker): Promise<boolean> {
  const last = lastResult((await read($, cx)).jobs);
  if (!last) return false;
  await update($, cx, (x) => ({
    ...x,
    shown: last.id,
    picked:
      x.shown === last.id
        ? x.picked
        : preselect(last.review?.findings ?? [], t.preselect),
  }));
  await $.ui.open({ id: PANE, title: "Codex review" });
  return true;
}

/** Stops running jobs: the companion's own cancel, then the process. */
async function cancelJobs($: EngineInterface, ids?: string[]): Promise<number> {
  const running = (await read($, cx)).jobs.filter(
    (j) => j.status === "running" && (!ids || ids.includes(j.id)),
  );
  const home = (await $.env.get("HOME").catch(() => undefined)) ?? "";
  const companion = await findCompanion($, home);
  for (const job of running) {
    // ps first: a companion record can outlive its process, and its own cancel signals the pid too
    const runs = await runsJob($, job);
    const mine =
      runs !== false && companion
        ? await companionJob($, companion, job)
        : undefined;
    if (mine)
      await run($, ["node", companion!, "cancel", mine.id, "--json"], job.root);
    if (runs || (runs === undefined && mine))
      await run($, ["kill", String(job.pid)]);
    else
      $.ui.log(
        `not signalling pid ${job.pid}: ${runs === false ? "it no longer runs this Codex review" : "neither ps nor the companion can tell it is this Codex review"}`,
        { to: "debug" },
      );
  }
  const gone = new Set(running.map((j) => j.id));
  const endedAt = await $.clock.now();
  await update($, cx, (s) => ({
    ...s,
    jobs: s.jobs.map((j) =>
      gone.has(j.id) && j.status === "running"
        ? { ...j, status: "cancelled" as const, endedAt }
        : j,
    ),
  }));
  return running.length;
}

/** Waits for the companion to exit, a $ call at a time (each free of the hook's budget). */
async function waitForExit(
  $: EngineInterface,
  job: Pick<CxJob, "pid" | "dir">,
  signal: AbortSignal,
): Promise<boolean> {
  const loop = `i=0; while kill -0 "$1" 2>/dev/null; do i=$((i + 1)); [ "$i" -ge ${WAIT_S} ] && exit 3; sleep 1; done`;
  for (;;) {
    if (signal.aborted) return false;
    const r = await run(
      $,
      ["sh", "-c", loop, "cx", String(job.pid)],
      undefined,
      (WAIT_S + 15) * 1000,
    );
    if (r?.exitCode === 0) return true;
    if (r) continue;
    if (await ended($, job)) return true;
    // the wait loop did not run and Codex has not ended: ask again a poll later
    await $.clock.sleep(POLL_MS, { signal }).catch(() => undefined);
  }
}

const str = (v: unknown) => (typeof v === "string" ? v : undefined);

export const register: Register = (on, options) => {
  const t: Tracker = {
    suggestAfterPush: options.suggestAfterPush !== false,
    preselect: options.preselect,
    poll: undefined,
    suggestPending: false,
    starting: false,
    docks: undefined,
    bandFailed: false,
  };

  on("session.start", async ($, e, next) => {
    const r = await next(e);
    await $.command.register({
      name: "cx",
      description:
        "Codex review in the background: /cx [adv|review] [focus], /cx last, /cx cancel",
    });
    await $.tool.register({
      name: "CodexReview",
      description:
        "Runs a real Codex review (OpenAI Codex via the codex plugin's companion, read-only) of the git branch checked out in `cwd` against `base`, and returns Codex's findings as JSON: verdict, summary, findings[severity,title,body,file,line_start,line_end,confidence,recommendation], next_steps. Takes minutes. If it fails it returns an error: never substitute your own review for it.",
      inputSchema: {
        type: "object",
        properties: {
          mode: {
            type: "string",
            enum: ["adversarial", "standard"],
            description:
              "adversarial (default): challenges the design and finds bugs; standard: Codex's built-in review",
          },
          base: {
            type: "string",
            description:
              "Base branch to diff against; default the PR's base, else main",
          },
          focus: {
            type: "string",
            description: "One line on what the change does (adversarial only)",
          },
          cwd: {
            type: "string",
            description:
              "The repository's working directory; default the session's",
          },
        },
      },
    });
    const saved = await read($, cx);
    // where "Session commits" begin; a reload keeps the first one
    if (!saved.sessionHead) {
      const head = await repoHead($, e.cwd);
      if (head)
        await update($, cx, (s) =>
          s.sessionHead ? s : { ...s, sessionHead: head },
        );
    }
    // a reload while a review runs: follow it again
    if (saved.jobs.some((j) => j.status === "running")) ensurePoll($, t);
    return r;
  });

  on("command.run", { command: "cx" }, async ($, e) => {
    const cmd = parseArgs(e.args);
    if (cmd.action === "cancel") {
      const n = await cancelJobs($);
      return {
        text: n
          ? `Cancelled ${plural(n, "Codex review")}.`
          : "No Codex review is running.",
      };
    }
    if (cmd.action === "last")
      return {
        text: (await openLast($, t))
          ? "Codex findings opened."
          : "No finished Codex review in this session.",
      };
    return { text: await startReview($, t, cmd.mode, cmd.focus) };
  });

  // served once the call is allowed, so the session's permission rules hold over it
  on("tool.run", { tool: TOOL }, async ($, e, next) => {
    const mode: CxMode =
      str(e.mode) === "standard" ? "standard" : "adversarial";
    const cwd = str(e.cwd) ?? (await $.session.cwd().catch(() => undefined));
    const job = await startJob($, t, {
      mode,
      focus: str(e.focus) ?? "",
      scope: "base",
      base: str(e.base),
      cwd,
      byTool: true,
    });
    if (typeof job === "string")
      return { result: toolNotRun(job), isError: true };
    const exited = await waitForExit($, job, next.signal);
    if (!exited) {
      await cancelJobs($, [job.id]);
      return { result: "Codex review cancelled.", isError: true };
    }
    const done = await finishJob($, t, job.id);
    if (!done || done.status !== "completed")
      return { result: toolFailure(done), isError: true };
    return { result: toolText(done) };
  }).catch(($, e, next) =>
    next.called
      ? next(e)
      : { result: "codex-review failed to run the review.", isError: true },
  );

  // /clear starts a new conversation: its session commits start at today's HEAD
  on("session.end", async ($, e, next) => {
    if (e.reason === "clear") {
      const head = await repoHead(
        $,
        await $.session.cwd().catch(() => undefined),
      );
      await update($, cx, (s) => ({ ...s, sessionHead: head }));
    }
    return next(e);
  });

  // listed in the prompt's tools from the start, not behind ToolSearch
  on("tool.describe", { tool: TOOL }, async ($, e, next) => ({
    ...(await next(e)),
    isDeferred: false,
  }));

  // the band's Client failed: the engine draws the line again, as plain text
  on("ui.fault", async ($, e, next) => {
    if (e.element === "codex-band") t.bandFailed = true;
    return next(e);
  });

  // a push or a new PR: propose a review once the turn is over
  on("tool.call", { tool: "Bash" }, async ($, e, next) => {
    const r = await next(e);
    if (
      t.suggestAfterPush &&
      r.deny === undefined &&
      !r.isError &&
      isPushCommand(e.command)
    )
      t.suggestPending = true;
    return r;
  });

  on("turn.complete", async ($, e, next) => {
    const r = await next(e);
    if (!e.agentId && t.suggestPending) {
      t.suggestPending = false;
      void $.prompt.suggest({ text: "/cx adv" });
    }
    return r;
  });

  // always its own line in the band: the running review, else the last result
  on("ui.render", { component: "AbovePrompt" }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e);
    if (e.viewport?.isFullscreen !== undefined)
      t.docks = e.viewport.isFullscreen;
    const jobs = (await read($, cx)).jobs;
    const running = jobs.filter((j) => j.status === "running");
    const job = running.at(-1);
    const last = lastResult(jobs);
    const props: BandProps = job
      ? {
          kind: "running",
          label: `codex ${subcommand(job.mode)}`,
          startedAt: job.startedAt,
          detail: `${job.phase ?? "starting"} · ${job.repo} · ${target(job)}${running.length > 1 ? ` · +${running.length - 1} more` : ""}`,
        }
      : {
          kind: "idle",
          last: last
            ? {
                text: resultText(last),
                endedAt: last.endedAt ?? last.startedAt,
              }
            : null,
        };
    const below = await next(e);
    const now = await $.clock.now();
    const { Box, Button, Text } = $.ui.resolve(e);
    let line;
    if (
      !t.bandFailed &&
      (e.surface === "terminal" || e.surface === "desktop")
    ) {
      const { Client } = $.ui.resolve(e);
      line = <Client key="codex-band" module="./band.tsx" props={props} />;
    } else {
      line = (
        <Text dimColor>
          {props.kind === "running"
            ? `${props.label} · ${props.detail}`
            : `codex · ${idleText(props.last, now)}`}
        </Text>
      );
    }
    // the desktop: native buttons, no hotkey badges, at the row's far end
    const desk = e.surface === "desktop";
    const row = (
      <Box
        key="band:codex-review"
        flexDirection="row"
        columnGap={2}
        justifyContent={desk ? "space-between" : undefined}
      >
        {line}
        <Box flexDirection="row" columnGap={2}>
          {!job && last && (
            <Button
              key="codex-open"
              hotkey={desk ? undefined : "o"}
              dimColor
              onPress={() => openLast($, t)}
            >
              open
            </Button>
          )}
          {job ? (
            <Button
              key="codex-cancel"
              hotkey={desk ? undefined : "x"}
              dimColor
              onPress={() => cancelJobs($)}
            >
              cancel
            </Button>
          ) : (
            <Button
              key="codex-review"
              hotkey={desk ? undefined : "x"}
              dimColor
              onPress={async () =>
                $.ui.toast(await startReview($, t, "adversarial", ""))
              }
            >
              review
            </Button>
          )}
        </Box>
      </Box>
    );
    return (
      <Box flexDirection="column">
        {below}
        {row}
      </Box>
    );
  });

  on("ui.render", { component: "Pane", requestId: PANE }, async ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e);
    const s = await read($, cx);
    const job = s.jobs.find((j) => j.id === s.shown);
    if (!job)
      return <Text dimColor>No Codex review to show. /cx starts one.</Text>;
    const took = fmtElapsed(
      (job.endedAt ?? (await $.clock.now())) - job.startedAt,
    );
    const close = () => $.ui.close({ id: PANE });
    const send = async (text: string) => {
      await close();
      const { drop } = await $.prompt.submit({ text });
      if (drop !== undefined)
        $.ui.toast(`Codex findings were not sent to Claude: ${drop}`);
    };

    if (!job.review) {
      return (
        <Box flexDirection="column">
          <Text>
            <Text bold>CODEX</Text>
            <Text
              dimColor
            >{` · ${job.status} · ${took} · ${job.repo} · ${target(job)}`}</Text>
          </Text>
          {job.error && <Text color="red">{job.error}</Text>}
          {job.raw && <Text>{job.raw}</Text>}
          <Text> </Text>
          <Box flexDirection="row" columnGap={2}>
            {job.raw && (
              <Button
                key="send-raw"
                variant="primary"
                label="Send to Claude: verify & fix"
                onPress={() => send(buildRawPrompt(job, job.raw!))}
              />
            )}
            <Button
              key="dismiss"
              role="dismiss"
              label="dismiss"
              onPress={close}
            />
          </Box>
        </Box>
      );
    }

    const { verdict, summary, findings } = job.review;
    const chosen = findings.filter((_, i) => s.picked[i]);
    // the ticks as they are at the press, not as they were drawn
    const sendPicked = async (verifyOnly: boolean) => {
      const now = await read($, cx);
      if (now.shown !== job.id) return;
      const picked = findings.filter((_, i) => now.picked[i]);
      if (picked.length > 0) await send(buildPrompt(job, picked, verifyOnly));
    };
    const sevColor = (sev: string) =>
      sev === "critical" || sev === "high"
        ? "red"
        : sev === "medium"
          ? "yellow"
          : undefined;
    return (
      <Box flexDirection="column">
        <Text>
          <Text bold>CODEX </Text>
          <Text color={verdict === "approve" ? "green" : "yellow"}>
            {verdict}
          </Text>
          <Text
            dimColor
          >{` · ${plural(findings.length, "finding")} · ${took} · ${target(job)}`}</Text>
        </Text>
        <Text dimColor>{summary}</Text>
        <Text> </Text>
        {findings.map((f, i) => (
          <Box key={`f${i}`} flexDirection="column">
            <Box flexDirection="row" columnGap={1}>
              <Button
                key={`pick${i}`}
                plain
                label={s.picked[i] ? "[x]" : "[ ]"}
                onPress={() =>
                  update($, cx, (x) => ({
                    ...x,
                    picked: findings.map((_, j) =>
                      j === i ? !x.picked[j] : !!x.picked[j],
                    ),
                  }))
                }
              />
              <Text color={sevColor(f.severity)}>
                {f.severity.toUpperCase().padEnd(8)}
              </Text>
              <Text>{f.title}</Text>
            </Box>
            <Text
              dimColor
            >{`    ${where(f)} · confidence ${f.confidence.toFixed(2)}`}</Text>
          </Box>
        ))}
        <Text> </Text>
        <Box flexDirection="row" columnGap={2}>
          {chosen.length > 0 && (
            <Button
              key="send"
              variant="primary"
              label={`Send ${chosen.length} to Claude: verify & fix`}
              onPress={() => sendPicked(false)}
            />
          )}
          {chosen.length > 0 && (
            <Button
              key="verify"
              label="verify only"
              onPress={() => sendPicked(true)}
            />
          )}
          <Button
            key="dismiss"
            role="dismiss"
            label="dismiss"
            onPress={close}
          />
        </Box>
      </Box>
    );
  });

  // codex, ctx, then model and effort are the band's last rows, in that order.
  on("ui.render", { component: "AbovePromptList" }, async ($, e, next) =>
    next({ ...e, props: { ...e.props, rows: bandOrder(e.props.rows) } }),
  );
};
