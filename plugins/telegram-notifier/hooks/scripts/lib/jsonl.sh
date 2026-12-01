#!/bin/bash
# Stream a JSONL transcript into jq one physical line at a time
#
# sed turns each kept line into a JSON string literal after an RS byte (\ and "
# escaped, and the tab and CR that may sit between JSON tokens), jq --seq reads the
# strings (JSONL_ROWS: rows) and each script parses them with fromjson, so one
# physical line is one JSON value: a line with trailing garbage or two values, or
# that isn't JSON, is skipped, and a line with another raw control character is an
# invalid literal, skipped at the next RS. Not --seq on the raw lines: jq emits a
# value before it sees what follows it on the line. Not jq -R: it splits a multibyte
# character that crosses a 4 KB boundary of its input into two U+FFFD (jq 1.6 to 1.8.1)

# Print each line of a file as an RS-prefixed JSON string literal, for jq -n --seq
# Usage: jsonl_strings <file> <sed command that deletes the lines to skip>
# e.g. jsonl_strings "$f" '/"tool_use"/!d' keeps only lines that hold "tool_use"
jsonl_strings() {
  local rs=$'\x1e' tab=$'\t' cr=$'\r'
  LC_ALL=C sed -n "$2"';s/\\/\\\\/g;s/"/\\"/g;s/'"$tab"'/\\t/g;s/'"$cr"'/\\r/g;s/^/'"$rs"'"/;s/$/"/;p' "$1"
}

# jq definitions to put before a program reading jsonl_strings: rows yields each
# line as a string; input raises an error for an invalid literal, and the next input
# starts at the next RS (end of input: "break" in jq 1.7+, "No more inputs" before)
# shellcheck disable=SC2034 # used by the scripts that source this file
JSONL_ROWS='def eof: . == "break" or . == "No more inputs";
  def rows: def r: (try input catch (if eof then error else empty end)), r;
    try r catch (if eof then empty else error end);'
