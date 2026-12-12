#!/bin/bash
# PreToolUse hook used by the subagents to restrict what they can do.
# Usage: guard.sh <mode>
#   tests-only    -> Write/Edit allowed only inside tests/
#   tester-bash   -> Bash allowed only for: npm test, npm run test*
#   reviewer-bash -> Bash allowed only for: git diff, git status, git log, git show
# Exit 2 blocks the tool call and the message on stderr is shown to the agent.

mode="$1"
input="$(cat)"
project_dir="${CLAUDE_PROJECT_DIR:-$(pwd)}"

block() {
  echo "$1" >&2
  exit 2
}

check_simple_command() {
  # No chaining, pipes, redirections or subshells: one plain command only.
  case "$1" in
    *";"*|*"&"*|*"|"*|*">"*|*"<"*|*'`'*|*'$('*|*$'\n'*)
      block "Bloqueado: solo se permite un comando simple, sin ; && | > < ni subcomandos." ;;
  esac
}

case "$mode" in
  tests-only)
    file_path="$(echo "$input" | jq -r '.tool_input.file_path // .tool_input.notebook_path // empty')"
    [ -z "$file_path" ] && block "Bloqueado: no se pudo determinar el archivo a modificar."
    case "$file_path" in
      /*) ;;
      *) file_path="$project_dir/$file_path" ;;
    esac
    case "$file_path" in
      *"/../"*|*"/..") block "Bloqueado: rutas con '..' no están permitidas." ;;
    esac
    case "$file_path" in
      "$project_dir"/tests/*) exit 0 ;;
      *) block "Bloqueado: el tester solo puede crear o editar archivos dentro de tests/. Si el fallo está en el código, repórtalo en vez de arreglarlo." ;;
    esac
    ;;

  tester-bash)
    cmd="$(echo "$input" | jq -r '.tool_input.command // empty')"
    check_simple_command "$cmd"
    re='^npm (test|run test[a-zA-Z:_-]*)( .*)?$'
    if [[ "$cmd" =~ $re ]]; then
      exit 0
    fi
    block "Bloqueado: el tester solo puede ejecutar 'npm test' o 'npm run test*'."
    ;;

  reviewer-bash)
    cmd="$(echo "$input" | jq -r '.tool_input.command // empty')"
    check_simple_command "$cmd"
    case "$cmd" in
      *--output*|*--ext-diff*) block "Bloqueado: --output y --ext-diff no están permitidos (pueden escribir archivos o ejecutar programas)." ;;
    esac
    re='^git (diff|status|log|show)( .*)?$'
    if [[ "$cmd" =~ $re ]]; then
      exit 0
    fi
    block "Bloqueado: el reviewer solo puede ejecutar git diff, git status, git log o git show."
    ;;

  *)
    block "guard.sh: modo desconocido '$mode'."
    ;;
esac
