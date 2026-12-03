#!/usr/bin/env bats

# Tests for lib/config.sh — config resolution, enabled status, notification body

setup() {
  PLUGIN_DIR="$(cd "$(dirname "$BATS_TEST_FILENAME")/.." && pwd)"

  # Isolate config from real system
  export HOME="$BATS_TEST_TMPDIR/home"
  export CLAUDE_PROJECT_DIR="$BATS_TEST_TMPDIR/project"
  mkdir -p "$HOME/.claude"
  mkdir -p "$CLAUDE_PROJECT_DIR/.claude"

  source "$PLUGIN_DIR/hooks/scripts/lib/config.sh"
}

# --- resolve_config_field ---

@test "resolve_config_field: returns default when no configs exist" {
  rm -rf "$HOME/.claude/telegram-notifier.local.md"
  rm -rf "$CLAUDE_PROJECT_DIR/.claude/telegram-notifier.local.md"
  run resolve_config_field "enabled" "default_val"
  [ "$output" = "default_val" ]
}

@test "resolve_config_field: reads from user config" {
  cat > "$HOME/.claude/telegram-notifier.local.md" <<'EOF'
---
session_threshold_minutes: 15
---
EOF
  rm -f "$CLAUDE_PROJECT_DIR/.claude/telegram-notifier.local.md"
  run resolve_config_field "session_threshold_minutes" "10"
  [ "$output" = "15" ]
}

@test "resolve_config_field: project config overrides user config" {
  cat > "$HOME/.claude/telegram-notifier.local.md" <<'EOF'
---
session_threshold_minutes: 15
---
EOF
  cat > "$CLAUDE_PROJECT_DIR/.claude/telegram-notifier.local.md" <<'EOF'
---
session_threshold_minutes: 5
---
EOF
  run resolve_config_field "session_threshold_minutes" "10"
  [ "$output" = "5" ]
}

@test "resolve_config_field: falls back to user when field missing in project" {
  cat > "$HOME/.claude/telegram-notifier.local.md" <<'EOF'
---
session_threshold_minutes: 20
---
EOF
  cat > "$CLAUDE_PROJECT_DIR/.claude/telegram-notifier.local.md" <<'EOF'
---
enabled: true
---
EOF
  run resolve_config_field "session_threshold_minutes" "10"
  [ "$output" = "20" ]
}

# --- is_plugin_enabled ---

@test "is_plugin_enabled: returns unconfigured when no config files" {
  rm -f "$HOME/.claude/telegram-notifier.local.md"
  rm -f "$CLAUDE_PROJECT_DIR/.claude/telegram-notifier.local.md"
  run is_plugin_enabled
  [ "$output" = "unconfigured" ]
}

@test "is_plugin_enabled: returns true when user config exists with enabled: true" {
  cat > "$HOME/.claude/telegram-notifier.local.md" <<'EOF'
---
enabled: true
---
EOF
  rm -f "$CLAUDE_PROJECT_DIR/.claude/telegram-notifier.local.md"
  run is_plugin_enabled
  [ "$output" = "true" ]
}

@test "is_plugin_enabled: returns false when explicitly disabled" {
  cat > "$HOME/.claude/telegram-notifier.local.md" <<'EOF'
---
enabled: false
---
EOF
  rm -f "$CLAUDE_PROJECT_DIR/.claude/telegram-notifier.local.md"
  run is_plugin_enabled
  [ "$output" = "false" ]
}

@test "is_plugin_enabled: defaults to true when config exists but no enabled field" {
  cat > "$HOME/.claude/telegram-notifier.local.md" <<'EOF'
---
session_threshold_minutes: 10
---
EOF
  rm -f "$CLAUDE_PROJECT_DIR/.claude/telegram-notifier.local.md"
  run is_plugin_enabled
  [ "$output" = "true" ]
}

@test "is_plugin_enabled: project disabled overrides user enabled" {
  cat > "$HOME/.claude/telegram-notifier.local.md" <<'EOF'
---
enabled: true
---
EOF
  cat > "$CLAUDE_PROJECT_DIR/.claude/telegram-notifier.local.md" <<'EOF'
---
enabled: false
---
EOF
  run is_plugin_enabled
  [ "$output" = "false" ]
}

# --- get_notification_body ---

@test "get_notification_body: returns empty when no configs" {
  rm -f "$HOME/.claude/telegram-notifier.local.md"
  rm -f "$CLAUDE_PROJECT_DIR/.claude/telegram-notifier.local.md"
  run get_notification_body
  [ "$output" = "" ]
}

@test "get_notification_body: returns user body" {
  cat > "$HOME/.claude/telegram-notifier.local.md" <<'EOF'
---
enabled: true
---
Task completed in global
EOF
  rm -f "$CLAUDE_PROJECT_DIR/.claude/telegram-notifier.local.md"
  run get_notification_body
  [ "$output" = "Task completed in global" ]
}

@test "get_notification_body: project body overrides user body" {
  cat > "$HOME/.claude/telegram-notifier.local.md" <<'EOF'
---
enabled: true
---
Global message
EOF
  cat > "$CLAUDE_PROJECT_DIR/.claude/telegram-notifier.local.md" <<'EOF'
---
enabled: true
---
Project-specific message
EOF
  run get_notification_body
  [ "$output" = "Project-specific message" ]
}

@test "get_notification_body: falls back to user body when project has no body" {
  cat > "$HOME/.claude/telegram-notifier.local.md" <<'EOF'
---
enabled: true
---
Fallback message
EOF
  cat > "$CLAUDE_PROJECT_DIR/.claude/telegram-notifier.local.md" <<'EOF'
---
session_threshold_minutes: 5
---
EOF
  run get_notification_body
  [ "$output" = "Fallback message" ]
}

@test "get_notification_body: truncates body to 500 chars" {
  local long_body
  long_body=$(head -c 600 /dev/zero | tr '\0' 'A')
  cat > "$CLAUDE_PROJECT_DIR/.claude/telegram-notifier.local.md" <<EOF
---
enabled: true
---
$long_body
EOF
  rm -f "$HOME/.claude/telegram-notifier.local.md"
  run get_notification_body
  [ ${#output} -le 500 ]
}

@test "get_notification_body: keeps a body that echo would read as an option" {
  local b
  for b in -n -e "-e done\\n"; do
    printf -- '---\nenabled: true\n---\n%s\n' "$b" > "$HOME/.claude/telegram-notifier.local.md"
    run get_notification_body
    [ "$output" = "$b" ] || { echo "body: $b, output: $output"; false; }
  done
}

@test "resolve_config_field: keeps a value of -n" {
  printf -- '---\nsession_threshold_minutes: -n\n---\n' > "$HOME/.claude/telegram-notifier.local.md"
  run resolve_config_field "session_threshold_minutes" "10"
  [ "$output" = "-n" ]
}

# --- is_ai_summary_enabled ---

# Write the user and project configs with ai_summary: $1 and $2 ("unset": a config
# without the field)
ai_summary_case() {
  local value config
  for config in "$HOME/.claude/telegram-notifier.local.md:$1" "$CLAUDE_PROJECT_DIR/.claude/telegram-notifier.local.md:$2"; do
    value=${config##*:}
    if [[ "$value" == unset ]]; then
      printf -- '---\nenabled: true\n---\n' > "${config%:*}"
    else
      printf -- '---\nenabled: true\nai_summary: %s\n---\n' "$value" > "${config%:*}"
    fi
  done
}

@test "is_ai_summary_enabled: user true, project true -> true" {
  ai_summary_case true true
  run is_ai_summary_enabled
  [ "$output" = "true" ]
}

@test "is_ai_summary_enabled: user true, project false -> false" {
  ai_summary_case true false
  run is_ai_summary_enabled
  [ "$output" = "false" ]
}

@test "is_ai_summary_enabled: user true, project unset -> true" {
  ai_summary_case true unset
  run is_ai_summary_enabled
  [ "$output" = "true" ]
}

@test "is_ai_summary_enabled: user false, project true -> false" {
  ai_summary_case false true
  run is_ai_summary_enabled
  [ "$output" = "false" ]
}

@test "is_ai_summary_enabled: user false, project false -> false" {
  ai_summary_case false false
  run is_ai_summary_enabled
  [ "$output" = "false" ]
}

@test "is_ai_summary_enabled: user false, project unset -> false" {
  ai_summary_case false unset
  run is_ai_summary_enabled
  [ "$output" = "false" ]
}

@test "is_ai_summary_enabled: user unset, project true -> false" {
  ai_summary_case unset true
  run is_ai_summary_enabled
  [ "$output" = "false" ]
}

@test "is_ai_summary_enabled: user unset, project false -> false" {
  ai_summary_case unset false
  run is_ai_summary_enabled
  [ "$output" = "false" ]
}

@test "is_ai_summary_enabled: user unset, project unset -> false" {
  ai_summary_case unset unset
  run is_ai_summary_enabled
  [ "$output" = "false" ]
}

@test "is_ai_summary_enabled: boolean values are case-insensitive" {
  ai_summary_case TRUE TRUE
  run is_ai_summary_enabled
  [ "$output" = "true" ]
  ai_summary_case true FALSE
  run is_ai_summary_enabled
  [ "$output" = "false" ]
}

@test "is_ai_summary_enabled: an unrecognized project value turns it off" {
  ai_summary_case true bogus
  run is_ai_summary_enabled
  [ "$output" = "false" ]
}

@test "is_ai_summary_enabled: an explicitly empty project value turns it off" {
  local value
  for value in "" "''" '""'; do
    ai_summary_case true "$value"
    run is_ai_summary_enabled
    [ "$output" = "false" ] || { echo "project ai_summary: $value kept it on"; false; }
  done
}

@test "is_ai_summary_enabled: false without any config, or with a project config alone" {
  rm -f "$HOME/.claude/telegram-notifier.local.md" "$CLAUDE_PROJECT_DIR/.claude/telegram-notifier.local.md"
  run is_ai_summary_enabled
  [ "$output" = "false" ]
  printf -- '---\nai_summary: true\n---\n' > "$CLAUDE_PROJECT_DIR/.claude/telegram-notifier.local.md"
  run is_ai_summary_enabled
  [ "$output" = "false" ]
  # the user config alone turns it on
  rm -f "$CLAUDE_PROJECT_DIR/.claude/telegram-notifier.local.md"
  printf -- '---\nai_summary: true\n---\n' > "$HOME/.claude/telegram-notifier.local.md"
  run is_ai_summary_enabled
  [ "$output" = "true" ]
}
