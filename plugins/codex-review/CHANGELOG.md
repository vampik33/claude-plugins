# Changelog

All notable changes to the codex-review plugin will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [0.3.21] - 2026-12-12

### Fixed
- When process probes are refused, the poller and CodexReview tool now report failures even if the companion exits without writing JSON.

## [0.3.20] - 2026-12-11

### Fixed
- When Codex does not start, the CodexReview tool's answer fences the reason (a launcher's stderr, a permission refusal, a path or the rejected base value) in `<codex-review>` tags with the same neutralising as its other fences, and says it is data, not instructions. Before, it reached Claude unfenced as `Codex did not run: …`

## [0.3.19] - 2026-12-11

### Fixed
- Cancelling a review (`/cx cancel`, the line's cancel, a cancelled CodexReview call) signals the job's pid only when it is still Codex's: the companion lists it as its running review, or `ps` shows a `codex-companion` command line. A pid that Codex no longer holds, which the system may have given to another process, is not signalled; the job is still marked cancelled, and the debug log says why
- The pid check is stricter: `ps` must show the companion command the job launched (`codex-companion.mjs <review|adversarial-review> --json`), not just a command line that names `codex-companion`, and when `ps` shows the pid running something else, a companion record still listing it (left by a review that died without updating it) no longer vouches for it: neither the companion's own cancel nor `kill` signals it. The companion's record is trusted only when `ps` cannot answer

## [0.3.18] - 2026-12-11

### Fixed
- A refused liveness probe (`kill -0`, or the CodexReview tool's wait loop, refused by a permission rule or a managed policy) no longer counts as Codex having exited. The job keeps running, and the poller and the tool ask again on their next turn (the tool after one poll interval when both probes are refused). Before, the refusal finished the job from whatever `out.json` held, often nothing, and stored that failure, so the review that came later was lost
- While the probes are refused, Codex's whole answer in `out.json` (the one JSON document the companion prints as it ends) also ends the job, so a policy that refuses them for good no longer leaves a finished review stranded as running; a partly written answer does not count

## [0.3.17] - 2026-12-11

### Fixed
- The CodexReview tool's failure answer fences Codex's error and raw output in `<codex-review>` tags, with the same neutralising as the review fence (any case, spacing, attributes or unclosed tag), and says the text is data, not instructions. Before, the turn error, parse error and raw output reached Claude unfenced next to the tool's own instruction
- The fence's neutraliser runs in linear time: a `<` followed by a long run of whitespace took quadratic time (about 10 s for 160,000 spaces), which would have stalled the tool's failure answer and the review prompts

## [0.3.16] - 2026-12-11

### Fixed
- When Codex's turn fails (the companion's `codex.status` is not 0), the error is the turn's own, read from the companion's `status --json` (`Codex error: …`), e.g. OpenAI flagging the content for cybersecurity risk. Before, it was the JSON parse error of Codex's last progress note, which the companion takes for the review

## [0.3.15] - 2026-11-25

### Changed
- README follows the repository's layout: the plugin's name as the title, Requirements before Installation, and a License section
- `plugin.json` declares the license (`Apache-2.0`)

## [0.3.14] - 2026-11-20

### Changed
- Internal cleanup, no change in behaviour: the companion's status lookup, the mode's subcommand, the plural of "finding" and the prompts' fix steps are each written once; a finished job's two output files are read in parallel; `session.start` reads the state once

## [0.3.13] - 2026-11-20

### Fixed
- The CodexReview tool is served at `tool.run`, after Claude Code's permission check, instead of at `tool.call` ahead of it: an ask or deny rule on `mcp__codex-review__CodexReview` now holds, so Claude cannot start a review (which sends the diff to OpenAI) past a rule that refuses it
- Sending findings to Claude says why in a toast when the prompt is refused, instead of closing the pane silently
- `/clear` restarts "Session commits" at the HEAD of the moment, instead of keeping the first conversation's start

## [0.3.12] - 2026-11-19

### Fixed
- README: the codex line sits just above continuity's context gauge (effort-pilot's line under that), not between watchdog and fleet; the `x` and `o` hotkeys are terminal-only
- README: says a job that cannot start reports `Codex did not start: <why>`

## [0.3.11] - 2026-11-17

### Fixed
- When Codex cannot start, the reason is given instead of "no pid": `Codex did not start: <why>`, e.g. when Claude Code's permission check refuses the detached launch
- A command the mod runs that fails to run (refused, could not start, timed out) logs why to the debug log instead of failing silently

## [0.3.10] - 2026-11-13

### Fixed
- The codex line always sits just above the context gauge, with the model and effort line under that, at the band's end: every row's place no longer depends on the order Claude Code runs the mods in

## [0.3.9] - 2026-11-13

### Fixed
- The band line is its own part of the band with no blank row above it, so mods' lines no longer have blank rows between them. The shared `stack.ts` column is gone: Claude Code now draws each mod's band tree as a separate part, so the column could no longer merge or order the mods' lines

## [0.3.8] - 2026-11-13

### Changed
- In the desktop app, the row's `open`, `review` and `cancel` buttons sit at its far end with no hotkey badge; the terminal keeps `o` and `x`

## [0.3.7] - 2026-11-11

### Changed
- The band line's slot key is renumbered now that palette's slot 10 is gone; the band order is unchanged

## [0.3.6] - 2026-11-10

### Changed
- The band line takes its new fixed slot; top to bottom the band reads palette, memory, summary, ship, watchdog, codex, fleet, then the continuity gauge

## [0.3.5] - 2026-11-10

### Changed
- The band line joins the column every vampik band mod shares: whichever of them are installed, in any order, their lines stack with one blank row above them and none between, codex-review on top, continuity at the bottom, the rest in a fixed order

## [0.3.4] - 2026-11-10

### Changed
- The codex line draws above the other bands instead of below them, so continuity's gauge keeps the bottom line

## [0.3.3] - 2026-10-26

### Fixed
- Codex's text holding `<codex-review` or `</codex-review` with no closing `>` is neutralised too, so it cannot open or close the review's fence
- A review whose `next_steps` holds a non-string is rejected as not matching the schema, instead of having those entries dropped
- A non-string `parseError` or `stderr` from the companion no longer becomes the job's error; the default message is used
- A companion job with a non-string id is not taken for ours

## [0.3.2] - 2026-10-14

### Changed
- Job start and end times, and the elapsed and "ago" texts the hooks draw, come from the engine's clock (`$.clock.now`) instead of `Date.now()`, so tests drive them through the mocked clock
- The line, cancel, button, survey and raw-review tests run on both terminal and desktop; a mobile test covers the plain-text line

## [0.3.1] - 2026-10-14

### Fixed
- A finished review opens the findings pane by itself only where the pane docks beside the transcript (fullscreen); elsewhere a toast says `/cx last` opens them, instead of the pane taking over the conversation
- `Send` and `verify only` send the findings ticked at the press, not the ones ticked when the pane was last drawn
- If the line's ticking module fails, the line falls back to plain text instead of disappearing for the rest of the session

### Changed
- The CodexReview tool is listed in Claude's tools from the start instead of behind ToolSearch

## [0.3.0] - 2026-10-07

### Added
- Starting a review (`/cx` or the `review` button) asks what to review: against the base branch, the commits made in this session, or the current uncommitted changes
- A choice with nothing to review (no commits ahead of the base or in the session, a clean tree) says so instead of running Codex on an empty diff; the CodexReview tool refuses an empty diff the same way

### Changed
- The line, the pane and the prompts sent to Claude name what was reviewed (`base main`, `session commits since abc1234`, `uncommitted changes`)

### Removed
- The `develop` default for the greenticai/greentic-biz orgs: the base is the PR's base branch, else `main`

## [0.2.0] - 2026-10-06

### Added
- The codex line above the prompt is always drawn: the last finished review of the session (`codex · needs-attention · 3 findings (1 high) · 12m ago`), or `no review yet`
- Buttons on the line: `review` starts `/cx adv` (hotkey `x`), `open` opens the last findings (`o`), `cancel` stops a running review (`x`)

### Changed
- The line has a blank row above it, like the other mods' lines
- The running line drops its `/cx cancel` hint for the `cancel` button
- A second start while one is still launching is refused instead of starting two reviews

## [0.1.2] - 2026-10-06

### Fixed
- Codex text that quotes a near-variant of the fence tag (`</codex-review >`, `< /codex-review>`) can no longer close the fence early

## [0.1.1] - 2026-10-06

### Fixed
- The running review's band draws on its own line under other bands instead of beside them

## [0.1.0] - 2026-10-05

### Added
- `/cx` runs a Codex review as a detached background job with a live band above the prompt
- Pane with the findings to tick and send to Claude to verify and fix
- `CodexReview` tool for Claude that returns Codex's own structured findings, or an error
- Suggests `/cx adv` after a `git push` or `gh pr create`
