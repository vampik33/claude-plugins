#!/bin/bash
# Configuration resolution with dual-scope support (user-level + project-level)
# Similar to CLAUDE.md behavior: user as default, project overrides

LIB_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=yaml.sh
source "$LIB_DIR/yaml.sh"

# Get user-level config path
get_user_config_path() {
  printf '%s\n' "${HOME}/.claude/telegram-notifier.local.md"
}

# Get project-level config path
get_project_config_path() {
  printf '%s\n' "${CLAUDE_PROJECT_DIR:-.}/.claude/telegram-notifier.local.md"
}

# Resolve config value with dual-scope support
# Priority: project > user > default
# Usage: resolve_config_field "field_name" "default_value"
resolve_config_field() {
  local field="$1"
  local default="$2"

  # Check project config first (highest priority), then user config (fallback)
  local config
  local value
  for config in "$(get_project_config_path)" "$(get_user_config_path)"; do
    [[ -f "$config" ]] || continue
    value=$(parse_yaml_field "$field" "" "$(extract_frontmatter "$config")")
    if [[ -n "$value" ]]; then
      printf '%s\n' "$value"
      return
    fi
  done

  # Return default
  printf '%s\n' "$default"
}

# Whether the Stop hook writes an AI summary. Unlike resolve_config_field, only the
# user config can turn it on (ai_summary: true): it sends the conversation to a model,
# and a project config comes with a repository. A project config can only turn it
# off (ai_summary: false)
# Returns: "true" or "false"
is_ai_summary_enabled() {
  local user_value project_value project_config
  user_value=$(read_ai_summary "$(get_user_config_path)")
  project_config=$(get_project_config_path)
  project_value=$(read_ai_summary "$project_config")
  # Fail closed: a project value other than true turns the summary off
  if [[ "$user_value" == "true" ]] &&
    { ! has_ai_summary_field "$project_config" || [[ "$project_value" == "true" ]]; }; then
    printf '%s\n' "true"
  else
    printf '%s\n' "false"
  fi
}

# Whether one config file sets ai_summary, even to an empty value
has_ai_summary_field() {
  [[ -f "$1" ]] || return 1
  grep -q '^ai_summary:' <<< "$(extract_frontmatter "$1")"
}

# Print one config file's ai_summary value, normalized to lowercase, or nothing
# without the file or field
read_ai_summary() {
  [[ -f "$1" ]] || return 0
  parse_yaml_field "ai_summary" "" "$(extract_frontmatter "$1")" | tr '[:upper:]' '[:lower:]'
}

# Check if plugin is enabled
# Returns: "true", "false", or "unconfigured"
# Uses resolve_config_field pattern: project > user > default
is_plugin_enabled() {
  local user_config
  local project_config
  user_config=$(get_user_config_path)
  project_config=$(get_project_config_path)

  # No config at either level = unconfigured
  if [[ ! -f "$project_config" && ! -f "$user_config" ]]; then
    echo "unconfigured"
    return
  fi

  # Use resolve_config_field for proper fallback chain
  # If project has enabled -> use it
  # Else if user has enabled -> use it
  # Else default to "true" (config exists but no explicit enabled field)
  resolve_config_field "enabled" "true"
}

# Get notification body (project takes full precedence)
# Usage: get_notification_body
get_notification_body() {
  # Project body takes full precedence; fall back to user body
  local config
  local body
  for config in "$(get_project_config_path)" "$(get_user_config_path)"; do
    [[ -f "$config" ]] || continue
    body=$(extract_body "$config" | head -c 500)
    if [[ -n "$body" ]]; then
      printf '%s\n' "$body"
      return
    fi
  done
}
