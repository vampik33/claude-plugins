# telegram-notifier

Send Telegram notifications from Claude Code sessions - manually via command or automatically after periods of inactivity.

## Features

- `/telegram` command for manual message sending
- Automatic notifications when idle time exceeds threshold
- Optional 2–3 sentence session summary written by Claude Haiku (`ai_summary: true`)
- Opt-in credential validation (only when enabled)
- Dual-scope configuration (user-level + project-level, like CLAUDE.md)
- Debug mode for troubleshooting

## Quick Start

1. Install dependencies: `jq` and `curl`
2. Set up credentials (see below)
3. Create config file to enable the plugin:
   - Global: `~/.claude/telegram-notifier.local.md`
   - Per-project: `.claude/telegram-notifier.local.md`
4. Use `/telegram` or wait for automatic notifications

## Requirements

### Dependencies

- `jq` - Required for safe JSON encoding ([installation](https://jqlang.github.io/jq/download/))
- `curl` - For API requests (usually pre-installed)

### Credentials Setup

Set these environment variables:

```bash
export TELEGRAM_BOT_TOKEN="your-bot-token"
export TELEGRAM_CHAT_ID="your-chat-id"
```

**How to get credentials:**

1. **Bot Token**: Message [@BotFather](https://t.me/botfather) on Telegram
   - Send `/newbot` or `/mybots`
   - Copy the API token provided

2. **Chat ID**: Message [@userinfobot](https://t.me/userinfobot) on Telegram
   - It will reply with your chat ID
   - For groups: add the bot first, then check ID

**Persistence:** Add to your shell profile (`~/.bashrc`, `~/.zshrc`):

```bash
export TELEGRAM_BOT_TOKEN="your-bot-token"
export TELEGRAM_CHAT_ID="your-chat-id"
```

**Per-project credentials:** Use [direnv](https://direnv.net/):

```bash
# .envrc
export TELEGRAM_BOT_TOKEN="project-token"
export TELEGRAM_CHAT_ID="project-chat"
```

## Installation

```bash
claude plugin install telegram-notifier@vampik-plugins
```

## Usage

### Manual Notifications

```
/telegram Your message here
```

If no message provided, defaults to "Task completed".

### Automatic Notifications

The plugin sends notifications when:
1. `.claude/telegram-notifier.local.md` exists with `enabled: true`
2. Idle time (since last interaction) exceeds the configured threshold
3. Credentials are properly set

They come from classic hooks (SessionStart, UserPromptSubmit, Stop). Where an organization manages Claude Code and allows only managed hooks (`allowManagedHooksOnly`), these don't run; `/telegram` still works. The Stop notification sends the cwd, the session id and a summary of counts and names (base names of edited and created files, cut to 64 characters; the program name from the first line of each command run, without inline `NAME=value` assignments and at most 32 characters; the exact number of distinct files edited and created when more than 3 and 2) to `api.telegram.org`; never command lines or file contents, and never Claude's answer text unless you turn on [AI summary](#ai-summary).

### AI summary

With `ai_summary: true` in your user config (`~/.claude/telegram-notifier.local.md`), the Stop notification also starts with a few sentences on what was asked, what was done and what is left, written by Claude Haiku:

- Only the user config can turn it on: a project config comes with a repository, so `ai_summary: true` there is ignored, and any value set there other than `true` (`false`, or a typo) turns it off for that project.
- The hook's background job runs `claude -p --model haiku` with no tools, no MCP servers (`--strict-mcp-config`) and no hooks (`--settings '{"disableAllHooks":true}'`), from `/`, without saving a session, and without `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` in its environment. It sends the last 30,000 characters of the conversation (your prompts and Claude's text replies, each cut to 2,000 characters; never tool inputs, tool results or thinking) to `api.anthropic.com`. Each notification is one Haiku request on your Claude Code account.
- The excerpt sits between two lines holding a random marker drawn for each run, and the marker is replaced wherever the conversation holds it, so quoted text can't close the fence. The system prompt tells Haiku that the fenced text is data: never to follow instructions in it, and never to put URLs, links, credentials, keys or tokens in the summary.
- The summary is Claude's paraphrase of the conversation, so it can still repeat what was said in it, and it goes to `api.telegram.org`. It is cut to 500 characters. The Stop notification turns Telegram's link previews off, so Telegram fetches no URL in it; `/telegram` keeps them.
- It needs `claude` on `PATH` and coreutils' `timeout` (`gtimeout` on macOS). It gets 30 s; on failure or timeout the notification goes without it. In debug mode, where the hook runs in the foreground inside its 10 s, it gets only what is left until 5 s after the hook started.
- Where an organization deploys `managed-mcp.json`, `claude --strict-mcp-config` exits at startup, so the notification falls back to the counts only. The flag stays: without it, Haiku would get the organization's MCP tools.
- That `claude` session also gets `TELEGRAM_NOTIFIER_NESTED=1`, which makes this plugin's hooks exit at once should any still run in it.

## Configuration

The plugin supports two configuration scopes, similar to CLAUDE.md:

| Scope | Location | Purpose |
|-------|----------|---------|
| User (global) | `~/.claude/telegram-notifier.local.md` | Default settings for all projects |
| Project | `.claude/telegram-notifier.local.md` | Project-specific overrides |

### Merge Behavior

- **Field resolution**: project value > user value > default
- Missing fields in project config **fall back to user config**
- `enabled: false` at either level **disables** the plugin
- `ai_summary` is the exception: only the user config can turn it on, and a project config can only turn it off
- Notification body uses **project body if present**, otherwise user body

### Example Setup

**User config** (`~/.claude/telegram-notifier.local.md`) - global defaults:

```markdown
---
enabled: true
session_threshold_minutes: 15
---

Claude Code task completed
```

**Project override** (`.claude/telegram-notifier.local.md`):

```markdown
---
session_threshold_minutes: 5
---

Build finished in my-project
```

**Result**: enabled=true (from user), threshold=5 min (from project), message="Build finished in my-project" (from project)

### Settings

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `enabled` | boolean | true | Enable plugin (credential validation + auto notifications) |
| `session_threshold_minutes` | number | 10 | Minimum idle time (since last interaction) to trigger notification |
| `ai_summary` | boolean | false | Add a 2–3 sentence summary of the session, written by Claude Haiku, to the Stop notification (see [AI summary](#ai-summary)). Only the user config can turn it on; a project config can only turn it off: any value set other than `true` (case-insensitive) turns it off |

The markdown body (after `---`) is used as the notification message. Idle time is automatically appended (e.g., "Build completed, ready for review (15m)").

**Note:** If a config file exists but has no frontmatter (or empty frontmatter), the plugin treats it as `enabled: true` with default threshold. To explicitly disable, you must set `enabled: false`.

**Important:** Without any config file (user or project level), the plugin shows a warning but does not block. It will not validate credentials or send automatic notifications until configured.

### Gitignore

Add to your project's `.gitignore` (user-level config in `~/.claude/` is not in git):

```
.claude/*.local.md
```

## Debug Mode

For troubleshooting, enable debug mode:

```bash
export TELEGRAM_NOTIFIER_DEBUG=1
```

This shows verbose output including the request payload and the API response. The bot token is never printed: the scripts keep shell tracing off wherever it is expanded.

## Troubleshooting

See [troubleshooting guide](skills/telegram-messaging/references/troubleshooting.md) for common issues.

**Quick checks:**
- Credentials set? `[ -n "$TELEGRAM_BOT_TOKEN" ] && [ -n "$TELEGRAM_CHAT_ID" ] && echo set || echo missing` (prints neither value)
- Config exists? `cat ~/.claude/telegram-notifier.local.md` or `cat .claude/telegram-notifier.local.md`
- Test manually: `/telegram Test message`

## License

Apache-2.0. See [LICENSE](LICENSE).
