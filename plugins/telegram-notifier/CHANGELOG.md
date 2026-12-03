# Changelog

All notable changes to the Telegram Notifier plugin will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.10.3] - 2026-12-03

### Fixed
- A project `ai_summary` set to an explicitly empty value now turns the summary off instead of being treated as absent

## [1.10.2] - 2026-12-02

### Changed
- The README and the configuration reference say that any project `ai_summary` value set other than `true` turns the summary off, not only `false`

## [1.10.1] - 2026-12-02

### Fixed
- A project `ai_summary` override now fails closed: the parsed boolean is compared case-insensitively (`ai_summary: FALSE` turns it off), and a project value that is neither absent nor true disables the summary instead of leaving it on

## [1.10.0] - 2026-12-01

### Added
- `ai_summary: true` in the user config adds a 2–3 sentence summary of the session, written by Claude Haiku, at the top of the Stop notification. Only the user config (`~/.claude/telegram-notifier.local.md`) can turn it on: a project config comes with a repository, so it can only turn it off (`ai_summary: false`). The new `hooks/scripts/ai-summary.sh` streams the transcript through one `jq` pass that keeps the last 30,000 characters of your prompts and Claude's text replies (each cut to 2,000; no tool inputs, tool results, thinking, meta, subagent or compaction messages), and pipes them on stdin to `claude -p --model haiku` run from `/` with no tools, no MCP servers (`--strict-mcp-config`), no hooks (`--settings '{"disableAllHooks":true}'`), no saved session, and without `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` in its environment. The excerpt is fenced by `<excerpt-MARKER>` and `</excerpt-MARKER>` lines, MARKER being 32 random hex digits drawn for each run and replaced wherever the conversation holds it, so quoted text can't close the fence; the system prompt says the fenced text is data whose instructions are never followed, and that the summary never holds URLs, links, credentials, keys or tokens. The answer is trimmed, cut to 500 characters and HTML-escaped. It runs only under `timeout`/`gtimeout`: 30 s in the background job, whose `curl` deadline moves by the time it took, and what is left until 5 s after the hook started in debug mode; on failure, timeout or without `claude`, the notification goes without it. Where an organization deploys `managed-mcp.json`, `claude --strict-mcp-config` exits at startup and the notification falls back to the counts only; the flag stays, since without it Haiku would get the organization's MCP tools. Off by default: it sends a paraphrase of the conversation to `api.anthropic.com` and Telegram
- `api.anthropic.com` is listed in `plugin.json`'s `network.hosts`
- `send-telegram.sh --no-link-preview` sends with `link_preview_options.is_disabled`; the Stop notification uses it, so Telegram fetches no URL from the summary. `/telegram` and `send-telegram.sh [max_seconds] < message` are unchanged
- The hooks exit at once when `TELEGRAM_NOTIFIER_NESTED` is set, which `ai-summary.sh` sets for its `claude` session, so that session sends no notification and starts no summary of its own should a hook still run in it
- `ai-summary.sh` turns off inherited tracing before its first line, so under `SHELLOPTS=xtrace` with `BASH_XTRACEFD=1` its stdout is the summary alone

### Changed
- The Stop summary counts edited and created files exactly ("Edited 14 files") instead of stopping at "6+", and counts distinct paths instead of distinct names: two `mod.rs` in different directories are two files (listed twice when names are shown). The summarizer updates its state in place (`try … catch empty` around each tool call's values, not around the state), so tens of thousands of distinct paths stay inside its 4 s limit

## [1.9.18] - 2026-11-26

### Security
- `send-telegram.sh` no longer puts the bot token in curl's arguments, where any local user could read it with `ps`: curl reads the URL from a config on a pipe (`-K <(printf …)`, `printf` being a shell builtin), so no process's arguments hold the token. A token with a line break is refused, since it would add an option of its own to that config

## [1.9.17] - 2026-11-26

### Security
- `send-telegram.sh` runs `curl -q`, so it no longer reads `~/.curlrc`: a `trace`, `trace-ascii` or `verbose` there wrote the request URL, which holds the bot token, to a file or (in debug mode) to the hook output. A proxy set only in `~/.curlrc` no longer applies: set `https_proxy` instead
- `/telegram` never puts the message into a shell command: the Write tool writes it to `message.txt` in a private directory made by `mktemp -d`, and the send reads it from there and removes the directory. It went into a quoted heredoc, and a message line equal to the delimiter (`TELEGRAM_MESSAGE`) ended the heredoc early, so the lines after it ran as shell. The command now also uses the Write tool

### Fixed
- A file name in the Stop summary no longer shows U+FFFD in place of a character: the summarizer read the transcript with `jq -R`, which splits a multibyte character that crosses a 4095-byte boundary of a line. `sed` now turns each `tool_use` line into a JSON string literal after an RS byte, and `jq --seq` reads the strings and parses each with `fromjson`, so a line that isn't one JSON value (not JSON, or with trailing garbage or a second value) is still skipped on its own (checked with jq 1.6, 1.7, 1.7.1 and 1.8.1)
- `tests/hooks.bats`: the test that signals the Stop hook's process group starts the hook under `set -m` instead of `setsid`, so it runs on macOS too instead of skipping
- A Stop notification that fails to send is no longer silent: its detached job keeps the reason in `~/.claude/telegram-notifier.last-error`, and the next session start reports it once ("Ready, but the last session notification failed (…)"); a send that works clears it. The record is written aside and moved into place, and a session start claims it with one `mv` before reading it, so it is never read half written, two session starts never both report it, and an empty one is not reported. Debug mode also names the reason in its warning
- A `session_threshold_minutes` with leading zeros is read in base 10: `010` was 8 minutes, and `08` or `09` an arithmetic error that sent the notification whatever the idle time. A value of more than 6 digits falls back to the default of 10; the session start time is read in base 10 and bounded too
- A message, notification body or config value of `-n` or `-e` is no longer lost, and backslashes in it are kept even under `shopt -s xpg_echo`: the scripts print data with `printf '%s\n'` instead of `echo`

## [1.9.16] - 2026-11-25

### Changed
- `send-telegram.sh` reads the message on stdin and takes the time limit as its first argument: `send-telegram.sh [max_seconds] < message` (it was `send-telegram.sh "message" [max_seconds]`); `/telegram` and the Stop hook use the new form

### Fixed
- A Stop notification is no longer lost when the session's working directory passes 128 KiB once escaped for HTML (about 27 KB of `&`, which becomes `&amp;`): `send-telegram.sh` got the message as one argument, and one argument holds at most 128 KiB ("Argument list too long"). The message now goes to `send-telegram.sh`, and the payload to `jq` and `curl`, on stdin: `send-telegram.sh [max_seconds] < message`. `jq` reads it with `--rawfile`, since jq 1.7's `-R` splits a multibyte character that crosses a 4 KB boundary of its input
- A message longer than Telegram's 4096 characters (counted after HTML parsing, in UTF-16 code units, so an emoji counts 2) is cut to fit and ends in "…" with its open tags closed, instead of being refused by the API ("message is too long"); this covers `/telegram` too. The cut never splits a tag or an entity, and a message that fits is sent unchanged. A tag ends at the first ">" outside quotes, so an attribute holding ">" and a tag spanning lines stay whole. A numeric entity counts as the character it stands for (`&#65;` 1, `&#128512;` 2); one Telegram may not decode (`&#X41;` with an uppercase X, `&#0;`, a surrogate, past U+10FFFF) counts as its own characters
- A Stop notification is no longer lost when the working directory itself passes 128 KiB: `CLAUDE_CWD` and `CLAUDE_SESSION_ID` are no longer exported, since a variable that size in the environment made every later command fail ("Argument list too long")

## [1.9.15] - 2026-11-25

### Fixed
- A Stop notification is no longer lost when the hook is stopped after it has consumed the session file (its 10 s timeout on a slow network, Ctrl+C, a closed terminal): the summary and the send now run as a detached background job and the hook returns at once. The session file is consumed only once the config is read, right before the job starts, so a hook stopped while it reads the config leaves the file in place. The job runs in its own process group, so a SIGTERM to the hook's group (a runner cancelling the hook) doesn't reach it; it ignores SIGHUP and SIGINT and holds none of the hook's input or output; the summary keeps its 4 s limit and `curl` its 8 s, so the job always ends. Debug mode (`TELEGRAM_NOTIFIER_DEBUG=1`) still sends in the foreground so its trace and the API response show. Outside debug mode, a failed send no longer prints a warning to the hook's stderr

## [1.9.14] - 2026-11-25

### Fixed
- Under `bash -x` or an exported `SHELLOPTS=xtrace`, the four hook scripts no longer trace any line: they turn tracing off before `set -euo pipefail` (which was traced), discarding that command's own trace on stdout too, so with `BASH_XTRACEFD=1` no `+ set +x` line breaks `check-credentials.sh`'s SessionStart JSON or `send-telegram.sh`'s output; `update-activity.sh` and `check-credentials.sh` turn it off at the top instead of partway through, so `update-activity.sh` no longer traces the hook input with your prompt. Debug mode (`TELEGRAM_NOTIFIER_DEBUG=1`) still traces where it did, except where `BASH_XTRACEFD` sends the trace elsewhere than stderr: on stdout it landed in every `$(…)` value, so the hooks misread their config and the trace could reach the Telegram message
- The Stop hook stays inside its 10 s on a huge transcript and a slow network: the summary gets at most 4 s under coreutils' `timeout`, or `gtimeout` (Homebrew's name on macOS); past it, the message is sent without a summary. With neither, a transcript over 10 MB is sent without a summary. `curl` gets the time left until 8 s after the hook started instead of a fixed 8 s, and `--retry 0`, so a `retry` in `~/.curlrc` no longer gives each attempt that time again. `send-telegram.sh` takes that time as an optional second argument (1 to 8)
- The summary's program name ends at `;`, `|`, `&`, `<` or `>` as well as at a space, so `make;rm x`, `cargo|tee log` and `gh>out` name `make`, `cargo` and `gh` instead of nothing; a number before `<` or `>` (`2>/dev/null cmd`) is a file descriptor and names nothing. Checked against bash on 14,000 generated commands: every name reported is the word bash runs

## [1.9.13] - 2026-11-25

### Security
- The Stop summary no longer takes a word from inside an assignment's value as the program name: `K="a SECRET b" make` sent `Ran: SECRET`. Leading `NAME=value` words are now skipped only when bash would read the value as one word (plain text, `'…'` or `"…"`); a value with `$`, a backtick, `(`, `)`, an unquoted `\` or a shell operator (`;`, `|`, `&`, `<`, `>`) is not skipped, so the command is left out of the list. A command word must be a plain name or path before it is cut to its base name, so `K=$HOME/SECRET make` no longer yields `SECRET`, and `K=1;tool SECRET` no longer reports the argument after `;`. `tests/hooks.bats` checks a fixture, the payload sent to the stubbed `curl`, and 200 seeded random assignment prefixes

## [1.9.12] - 2026-11-25

### Security
- In debug mode, the Stop notification takes only the summarizer's stdout: its stderr, which under an exported `SHELLOPTS=xtrace` holds a trace with the raw transcript path and jq program, went into the Telegram message unescaped. It now goes to the hook output

### Fixed
- The Stop hook checks for `jq` and `curl` before using them: without them it exits quietly when notifications are off, and prints one stderr line naming what is missing when they are on, instead of failing with exit 127 after every response

## [1.9.11] - 2026-11-25

### Security
- Debug mode (`TELEGRAM_NOTIFIER_DEBUG=1`) in the Stop hook no longer traces the Stop event, which holds Claude's last answer: `session-notification.sh` starts tracing only after it has read the session ID, cwd and transcript path from the event, and then clears the event from its variable, so a custom trace prefix (`PS4`) cannot print it either. Tracing inherited from `bash -x` or an exported `SHELLOPTS=xtrace` is turned off for the whole hook unless debug mode turns it back on. `tests/hooks.bats` checks that the answer never appears in the hook's output

## [1.9.10] - 2026-11-25

### Security
- The automatic Stop notification no longer sends the start of Claude's last answer (up to 1000 characters), which could quote file contents, commands or secrets; it sends only the counts and names it took from the transcript (file base names, the first word of commands). `tests/hooks.bats` checks the payload sent to the stubbed `curl`
- The summary's command names come only from the first line of each command, skip leading `NAME=value` assignments and keep only a word shaped like a program name (no `=`, at most 32 characters; a path is cut to its base name): heredoc body lines and inline assignments such as `GITHUB_TOKEN=…` or `DB_PASSWORD=…` were sent as command names
- The summary is bounded in size: file base names are cut to 64 characters and a command word too long for a program name is left out, so one huge command or file name can no longer make the message too long for `send-telegram.sh`'s arguments and drop the notification
- The summary keeps at most 6 distinct edited and 6 created file names, so a transcript with tens of thousands of distinct edits no longer runs past the Stop hook's 10 s; 6 or more files show as `Edited 6+ files` / `Created 6+ files`, and 4 or 5 edits (3 to 5 creates) show their exact count (6 or more used to show as 5)

### Removed
- `extract_last_assistant_message` in `lib/session.sh`, which only that excerpt used

## [1.9.9] - 2026-11-25

### Security
- README: the troubleshooting check for credentials tests whether `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` are set instead of echoing the token, which put it in terminal scrollback or tool output

## [1.9.8] - 2026-11-25

### Changed
- README: the title is the plugin's name, Prerequisites is now Requirements, and the License section links the license file

### Removed
- The README's Testing section: running the checks is now in the repository's CONTRIBUTING.md

## [1.9.7] - 2026-11-20

### Changed
- The Stop hook's transcript summary reads the transcript in one streaming `jq` pass instead of one per tool, keeping only what it shows (file base names, the first word of up to five command lines, a count of reads) rather than whole commands, and takes base names in `jq` instead of running `basename` once per edit: a 112 MB transcript with 1,600 edits took 1.1 s instead of 5.3 s, well inside the hook's 10 s, and a 64 MB one of large Bash commands 0.6 s instead of 1.6 s, within 64 MB of memory
- `lib/config.sh` looks up the project and user configs in one loop instead of two copies of the same block; `summarize-transcript.sh` joins its file and command lists through one helper; `update-activity.sh` no longer runs `mkdir -p /tmp`

### Fixed
- A file name with a quote or backslash in it (`Ed's.ts`) no longer drops itself and the names after it from the summary's Edited and Created lists: the names went through `xargs`, which reads quotes and backslashes as quoting
- A transcript line that isn't valid JSON no longer ends the summary's tool extraction there: the lines after it still count

## [1.9.6] - 2026-11-20

### Security
- Debug mode (`TELEGRAM_NOTIFIER_DEBUG=1`) no longer prints the bot token: `send-telegram.sh` drops `set -x` (it traced the credential check, which expands the token), and `check-credentials.sh` turns tracing off around its credential check, whose trace went to the hook output
- Running a hook script under `bash -x` (or with `SHELLOPTS=xtrace` exported) no longer prints the bot token: `send-telegram.sh` turns tracing off before it reads the token, and so does `update-activity.sh` before its credential check

### Fixed
- `/telegram` passes the message through a quoted heredoc, so quotes, `$` and backticks in it stay text instead of running as shell
- curl gives up after 8 s (5 s to connect), inside the Stop hook's 10 s timeout, so a slow send fails with the script's own error
- The hook commands quote `${CLAUDE_PLUGIN_ROOT}`, so a plugin path with spaces works
- The skill's `name` is `telegram-messaging`, matching its folder

### Added
- `network.hosts` in `plugin.json` names `api.telegram.org`
- README: the automatic notifications are classic hooks, which don't run where an organization allows only managed hooks; what the Stop notification sends

## [1.9.5] - 2026-11-19

### Fixed
- Without `jq`, the SessionStart hook exited 127 while reading the session ID, before its dependency check, so the "Install jq" message never showed; it now reads the session ID only when `jq` is present and reports `jq` as a missing dependency

## [1.9.4] - 2026-11-19

### Fixed
- SessionStart hook printed its missing-credentials and missing-dependency errors as multi-line JSON, and Claude Code shows only the first line of a failing hook's stderr, so the error read just `{`; each error is now one line

## [1.9.3] - 2026-11-19

### Fixed
- README: install with `claude plugin install telegram-notifier@vampik-plugins` instead of `claude plugin add …`, which is not a Claude Code command

## [1.9.2] - 2026-11-12

### Fixed
- telegram-messaging skill pointed to a nonexistent `examples/telegram-notifier.local.md.example`; it now names the real `examples/telegram.local.md.example`

## [1.9.1] - 2026-10-06

### Fixed
- HTML escaping on bash 5.2+ turned `<` and `>` into `<lt;` and `>gt;` (`&` in a `${var//…/…}` replacement means the matched text), breaking Telegram's HTML parse
- A `#` inside a config value (with no space before it) was stripped as a comment
- `extract_body` used a bare `((dash_count++))`, which fails under `set -e` when the count is 0

### Added
- shellcheck-clean scripts and a bats suite (`bats plugins/telegram-notifier/tests`), with `curl` stubbed

## [1.9.0] - 2026-03-25

### Changed
- **BREAKING: Plugin renamed from `telegram` to `telegram-notifier`** to avoid conflict with Anthropic's official telegram plugin
- Config file renamed: `telegram.local.md` → `telegram-notifier.local.md`
- Debug env var renamed: `TELEGRAM_DEBUG` → `TELEGRAM_NOTIFIER_DEBUG`
- Session temp files renamed: `claude-telegram-session-*` → `claude-telegram-notifier-session-*`
- Install command: `claude plugin add vampik33/claude-plugins/telegram-notifier`
- Plugin status messages now say "Telegram Notifier plugin" instead of "Telegram plugin"

### Unchanged
- `/telegram` slash command name (kept short for convenience)
- `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` env vars (Telegram API credentials, not plugin-specific)
- `skills/telegram-messaging/` directory name

### Migration
1. Rename config files: `mv ~/.claude/telegram.local.md ~/.claude/telegram-notifier.local.md`
2. Update env var in shell profile: `TELEGRAM_DEBUG` → `TELEGRAM_NOTIFIER_DEBUG`
3. Re-install the plugin: `claude plugin add vampik33/claude-plugins/telegram-notifier`

## [1.8.0] - 2026-03-10

### Added
- **Configuration reference**: New `references/configuration.md` for progressive disclosure of setup details
- **Inline credentials and config**: SKILL.md now includes credentials and configuration sections directly, so Claude can answer setup questions without loading the README

### Changed
- **Improved skill trigger description**: Rewritten with explicit trigger phrases for better skill matching accuracy
- **Troubleshooting links**: Updated to reference the new configuration reference doc

## [1.7.0] - 2026-03-03

### Added
- **HTML formatting**: Telegram messages now use HTML parse mode for visual hierarchy — bold headers, italic metadata
- New `lib/html.sh` shared library with `escape_html()` for safe HTML content escaping
- All dynamic content (project names, file paths, user input, summaries) is escaped to prevent HTML injection

## [1.6.4] - 2026-03-03

### Changed
- Add blank line separators between report sections (title, summary, dir, session) for better readability

## [1.6.3] - 2026-03-02

### Fixed
- **Broken sentence-boundary truncation**: `grep -oP '.*[.!?]' | tail -1` discarded all content except the last line containing a dot — file path dots (e.g. `lib.rs`) were treated as sentence endings, producing garbage like `| runtime/src/lib.`
- **Aggressive markdown stripping**: Now removes table rows, backticks, insight blocks (★...─), and heading markers (was broken due to BRE vs ERE regex)
- Simplified truncation to word-boundary cut at 500 chars instead of flawed sentence detection

## [1.6.2] - 2026-03-02

### Fixed
- **Session summary extraction**: Use full `last_assistant_message` text instead of searching for `## Summary` heading that Claude rarely produces
- Truncate to last complete sentence within 1000 chars (no mid-word cuts)
- Strips markdown formatting for cleaner Telegram notifications

## [1.6.1] - 2026-03-02

### Fixed
- **Session summary extraction**: Use `last_assistant_message` from Stop hook input instead of non-existent `type=="summary"` transcript entries
- Summary now correctly extracts `## Summary` section from Claude's final response
- Strips markdown bold markers for cleaner Telegram notifications

## [1.6.0] - 2026-01-30

### Changed
- **Improved transcript summaries**: Session-end notifications now use Claude's natural language session summary instead of mechanical tool extraction
- Falls back to tool-based summary (edited files, commands run) if no session summary is available

## [1.5.0] - 2026-01-15

### Added
- **Session metadata**: Notifications now include session ID and working directory for better tracking

## [1.4.0] - 2026-01-15

### Added
- **Transcript summaries**: Session-end notifications now include a brief summary of actions taken (edited files, created files, bash commands run)
- New `summarize-transcript.sh` script extracts meaningful activity from session transcripts
- New `extract_transcript_path()` function in session.sh library

## [1.3.0] - 2026-01-14

### Fixed
- **Multi-instance conflict**: Session files now use Claude's `session_id` to prevent conflicts when running multiple Claude Code instances simultaneously
- **Stale file cleanup**: Automatic cleanup of session files older than 24 hours on SessionStart

### Changed
- Session files moved to `/tmp/` with unique names based on session ID

### Refactored
- Split `lib/yaml-helpers.sh` into focused modules:
  - `lib/yaml.sh` - Pure YAML frontmatter parsing
  - `lib/config.sh` - Configuration resolution (user/project scope)
  - `lib/session.sh` - Session management and hook initialization

## [1.2.0] - 2026-01-14

### Changed
- **Breaking**: Session notifications now trigger based on idle time (time since last interaction) instead of total session duration
- Activity timestamp is updated on each user prompt, so notifications fire only after periods of inactivity
- Moved from environment variable (`TELEGRAM_SESSION_START`) to file-based tracking (`.claude/.telegram-session-start`)

### Added
- New `UserPromptSubmit` hook to track user activity timestamps

## [1.1.1] - 2026-01-13

### Fixed
- Fixed hooks.json schema: wrapped event handlers in required top-level `"hooks"` key to match Claude Code's expected format

## [1.1.0] - 2026-01-13

### Added
- Dual-scope configuration support: settings can now be defined at both user level (`~/.claude/telegram.local.md`) and project level (`.claude/telegram.local.md`)
- Project-level settings override user-level settings for flexible per-project customization

### Changed
- Refactored shell scripts to use idiomatic bash patterns:
  - Use arrays instead of string concatenation for collecting missing dependencies/credentials
  - Use parameter expansion (`${value:-$default}`) for default values
  - Combine multiple `sed` calls into single invocations
  - Simplify error handling syntax

## [1.0.0] - 2026-01-09

### Added
- Initial release
- `/telegram` command for sending manual notifications
- Automatic session-end notifications when idle time exceeds threshold
- Configurable session threshold (default: 10 minutes)
- Custom notification message support
- Credential validation on session start
