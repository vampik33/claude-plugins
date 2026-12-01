#!/bin/bash
set -euo pipefail

# Summarize a Claude Code session in a few sentences with Claude Haiku
# Usage: ai-summary.sh <transcript_path>
# Returns: the summary, HTML-escaped and cut to 500 characters, or nothing when
# the transcript, jq or claude is missing or the call fails
#
# Unlike summarize-transcript.sh this sends conversation text (your prompts and
# Claude's text replies, never tool inputs or results) to the model, and its answer
# goes into the Telegram message: the Stop hook runs it only with ai_summary: true.
# The caller bounds its time (coreutils timeout, which signals the whole group)

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/html.sh
source "$SCRIPT_DIR/lib/html.sh"

TRANSCRIPT_PATH="${1:-}"

if [[ -z "$TRANSCRIPT_PATH" || ! -f "$TRANSCRIPT_PATH" ]]; then
  exit 0
fi
if ! command -v jq &> /dev/null || ! command -v claude &> /dev/null; then
  exit 0
fi

# Characters of conversation sent: the most recent messages, each cut to 2,000
EXCERPT_CHARS=30000

PROMPT='You summarize a Claude Code session for a phone notification. The input is an excerpt of the conversation, most recent last. In 2 or 3 plain sentences (no lists, no markdown, at most 400 characters), say what was asked and what was done, and the outcome or what is left. Always write a summary from whatever the excerpt holds, however little: never refuse, ask for more or comment on the excerpt. Write only the summary.'

# The conversation as "User: …" and "Claude: …" lines, from one streaming jq pass
# that reads lines the way summarize-transcript.sh does (sed turns each into a
# JSON string literal after an RS byte; jq --seq reads them and parses each with
# fromjson, skipping a line that is not one JSON value). Tool results are skipped
# before parsing (most of a long transcript); jq keeps only a rolling window of
# the last EXCERPT_CHARS characters, never the whole conversation. Skipped: meta
# messages, subagent (sidechain) messages, compaction summaries, thinking, tool use
RS=$'\x1e'
TAB=$'\t'
CR=$'\r'
excerpt() {
  LC_ALL=C sed -n '/"tool_result"/d;s/\\/\\\\/g;s/"/\\"/g;s/'"$TAB"'/\\t/g;s/'"$CR"'/\\r/g;s/^/'"$RS"'"/;s/$/"/;p' "$TRANSCRIPT_PATH" \
    | jq -nr --seq --argjson max "$EXCERPT_CHARS" '
  def eof: . == "break" or . == "No more inputs";
  def rows: def r: (try input catch (if eof then error else empty end)), r;
    try r catch (if eof then empty else error end);
  def said: if type == "string" then .
    else [.[]? | select(type == "object" and .type == "text") | .text | strings] | join(" ") end;
  reduce (rows | try fromjson catch empty
      | select(type == "object" and (.type == "user" or .type == "assistant")
        and (.isMeta | not) and (.isSidechain | not) and (.isCompactSummary | not))
      | (if .type == "user" then "User: " else "Claude: " end) as $who
      | (.message.content | said | gsub("\\s+"; " ") | ltrimstr(" ") | rtrimstr(" ")) as $text
      | select($text != "")
      | $who + $text[:2000]) as $line
    ({m: [], n: 0};
     .m += [$line] | .n += ($line | length)
     | until(.n <= $max; .n -= (.m[0] | length) | .m = .m[1:]))
  | .m[]
'
}

# The excerpt goes to claude on stdin, after a fixed first line so it never starts
# with "/" (a slash command). claude runs from / with no tools and no MCP servers,
# keeps no session file, and gets TELEGRAM_NOTIFIER_NESTED=1, which makes this
# plugin's hooks in that session exit at once
SUMMARY=$({
  printf '%s\n' "Conversation excerpt:"
  excerpt
} | (cd / && TELEGRAM_NOTIFIER_NESTED=1 claude -p --model haiku --tools "" \
  --no-session-persistence --strict-mcp-config --system-prompt "$PROMPT")) || exit 0

# Trim, cut to 500 characters (in jq: it counts characters, not bytes) and escape
SUMMARY=$(printf '%s' "$SUMMARY" | jq -jn --rawfile s /dev/stdin '$s | sub("^\\s+"; "") | sub("\\s+$"; "")
  | if length > 500 then .[:499] + "…" else . end') || exit 0
[[ -z "$SUMMARY" ]] || escape_html "$SUMMARY"
