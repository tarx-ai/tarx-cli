#!/bin/sh
# Exercise install.ps1 against a local HTTP fixture. No login, no host install.
set -eu
ROOT=$(unset CDPATH; cd "$(dirname "$0")/.." && pwd)
if ! command -v pwsh >/dev/null 2>&1; then
  printf 'pwsh is required for install.ps1 verification\n' >&2
  exit 1
fi
PWSH=$(command -v pwsh)
REAL_BASH=$(command -v bash)
STAGE=$(mktemp -d)
PYTHON=$(command -v python3 || command -v python)
ENVBIN=$(command -v env)

host_is_windows() {
  case "$(uname -s 2>/dev/null || true)" in
    MINGW*|MSYS*|CYGWIN*) return 0 ;;
  esac
  [ "${OS:-}" = "Windows_NT" ]
}

to_native_path() {
  if command -v cygpath >/dev/null 2>&1; then
    cygpath -aw "$1"
  else
    printf '%s\n' "$1"
  fi
}

to_native_path_list() {
  if command -v cygpath >/dev/null 2>&1; then
    cygpath -awp "$1"
  else
    printf '%s\n' "$1"
  fi
}

ps_sq() {
  printf "%s" "$1" | sed "s/'/''/g"
}

# Launch install.ps1 with Git roots and PATH set inside pwsh. Git Bash on
# Windows does not reliably forward ProgramFiles/LOCALAPPDATA overrides to
# native PowerShell, which would otherwise rediscover the runner Git install.
run_isolated_install() {
  _out=$1
  _err=$2
  _path=$3
  shift 3
  _home=$(ps_sq "$(to_native_path "$STAGE/home")")
  _pf=$(ps_sq "$(to_native_path "$STAGE/pf")")
  _pfx86=$(ps_sq "$(to_native_path "$STAGE/pfx86")")
  _lad=$(ps_sq "$(to_native_path "$STAGE/lad")")
  _path_native=$(ps_sq "$(to_native_path_list "$_path")")
  _raw=$(ps_sq "http://127.0.0.1:${PORT}")
  _event=$(ps_sq "http://127.0.0.1:${PORT}/no-event")
  _installer=$(ps_sq "$(to_native_path "$ROOT/install.ps1")")
  {
    printf '%s\n' "\$env:HOME = '${_home}'"
    printf '%s\n' "\$env:USERPROFILE = '${_home}'"
    printf '%s\n' "\$env:ProgramFiles = '${_pf}'"
    printf '%s\n' "\${env:ProgramFiles(x86)} = '${_pfx86}'"
    printf '%s\n' "\$env:LOCALAPPDATA = '${_lad}'"
    printf '%s\n' "\$env:ProgramW6432 = '${_pf}'"
    printf '%s\n' "\$env:PATH = '${_path_native}'"
    printf '%s\n' "\$env:TARX_INSTALL_RAW = '${_raw}'"
    printf '%s\n' "\$env:TARX_INSTALL_SKIP_USER_PATH = '1'"
    printf '%s\n' "\$env:TARX_INSTALL_EVENT_URL = '${_event}'"
    for _kv in "$@"; do
      _k=${_kv%%=*}
      _v=$(ps_sq "${_kv#*=}")
      printf '%s\n' "\$env:${_k} = '${_v}'"
    done
    cat <<'EOF'
$dirs = @($env:PATH -split [IO.Path]::PathSeparator | Where-Object { $_ })
$kept = foreach ($dir in $dirs) {
  $bashExe = Join-Path $dir 'bash.exe'
  $bashBin = Join-Path $dir 'bash'
  if ((Test-Path -LiteralPath $bashExe) -or (Test-Path -LiteralPath $bashBin)) { continue }
  $dir
}
$env:PATH = ($kept -join [IO.Path]::PathSeparator)
EOF
    printf '%s\n' "& '${_installer}'"
    printf '%s\n' 'if ($null -eq $LASTEXITCODE) { exit 0 }'
    printf '%s\n' 'exit $LASTEXITCODE'
  } > "$STAGE/run-install.ps1"
  "$PWSH" -NoProfile -File "$(to_native_path "$STAGE/run-install.ps1")" > "$_out" 2> "$_err"
}

write_fake_winget() {
  _mode=$1
  if host_is_windows; then
    _log=$(to_native_path "$STAGE/winget.log")
    _git_bash=$(to_native_path "$REAL_BASH")
    _planted=$(to_native_path "$STAGE/lad/Programs/Git/bin/bash.exe")
    if [ "$_mode" = "install" ]; then
      cat > "$STAGE/path/winget.cmd" <<EOF
@echo off
echo winget invoked: %*>> "${_log}"
mkdir "$(to_native_path "$STAGE/lad/Programs/Git/bin")" 2>nul
copy /Y "${_git_bash}" "${_planted}" >nul
exit /b 0
EOF
    else
      cat > "$STAGE/path/winget.cmd" <<EOF
@echo off
echo winget invoked: %*>> "${_log}"
exit /b 0
EOF
    fi
  elif [ "$_mode" = "install" ]; then
    cat > "$STAGE/path/winget" <<EOF
#!$REAL_BASH
printf 'winget invoked: %s\n' "\$*" >> "$STAGE/winget.log"
mkdir -p "$STAGE/lad/Programs/Git/bin"
printf '#!$REAL_BASH\nexec "$REAL_BASH" "\$@"\n' > "$STAGE/lad/Programs/Git/bin/bash.exe"
chmod +x "$STAGE/lad/Programs/Git/bin/bash.exe"
exit 0
EOF
    chmod +x "$STAGE/path/winget"
  else
    cat > "$STAGE/path/winget" <<EOF
#!$REAL_BASH
printf 'winget invoked: %s\n' "\$*" >> "$STAGE/winget.log"
exit 0
EOF
    chmod +x "$STAGE/path/winget"
  fi
}
PORT=$($PYTHON - <<'PY'
import socket
s = socket.socket(); s.bind(('127.0.0.1', 0)); print(s.getsockname()[1]); s.close()
PY
)
trap 'kill "$HTTP_PID" 2>/dev/null || true; rm -rf "$STAGE"' EXIT
mkdir -p "$STAGE/home" "$STAGE/www" "$STAGE/path" "$STAGE/pf" "$STAGE/lad" "$STAGE/pfx86"
cp "$ROOT/tarx" "$STAGE/www/tarx"
$PYTHON -m http.server "$PORT" --bind 127.0.0.1 --directory "$STAGE/www" >/dev/null 2>&1 &
HTTP_PID=$!
i=0
while [ $i -lt 50 ]; do
  if curl -sf "http://127.0.0.1:${PORT}/tarx" >/dev/null; then break; fi
  i=$((i + 1))
  sleep 0.1
done
curl -sf "http://127.0.0.1:${PORT}/tarx" >/dev/null

install_env() {
  HOME="$STAGE/home" USERPROFILE="$STAGE/home" \
    TARX_INSTALL_RAW="http://127.0.0.1:${PORT}" \
    TARX_INSTALL_SKIP_USER_PATH=1 \
    TARX_INSTALL_EVENT_URL="http://127.0.0.1:${PORT}/no-event" \
    "$@"
}

install_env "$PWSH" -NoProfile -File "$ROOT/install.ps1" > "$STAGE/install.out"

test -f "$STAGE/home/.tarx/bin/tarx"
cmp "$ROOT/tarx" "$STAGE/home/.tarx/bin/tarx"
grep -q 'installed ' "$STAGE/install.out"
grep -q 'No daemon or model was installed or started' "$STAGE/install.out"
grep -q 'PATH includes' "$STAGE/install.out"
grep -q 'tarx --version: 1.5.2' "$STAGE/install.out"
grep -q 'tarx help: ok' "$STAGE/install.out"
if grep -Eiq 'login|password|api[_-]?key' "$STAGE/install.out"; then
  printf 'installer asked for credentials\n%s\n' "$(cat "$STAGE/install.out")" >&2
  exit 1
fi

# Incomplete download must fail and leave no successful version line.
printf '<html>not a CLI</html>' > "$STAGE/www/tarx"
if install_env "$PWSH" -NoProfile -File "$ROOT/install.ps1" > "$STAGE/bad.out" 2>&1; then
  printf 'invalid download accepted\n' >&2
  exit 1
fi
cp "$ROOT/tarx" "$STAGE/www/tarx"

# bash missing from PATH: still find Git for Windows per-user and machine layouts.
make_fake_bash() {
  dest=$1
  mkdir -p "$(dirname "$dest")"
  cat > "$dest" <<EOF
#!$REAL_BASH
exec "$REAL_BASH" "\$@"
EOF
  chmod +x "$dest"
}

# PATH with tools tarx needs, but without bash.
ln -sf "$PWSH" "$STAGE/path/pwsh"
mkdir -p "$STAGE/syspath"
for dir in /usr/bin /bin; do
  [ -d "$dir" ] || continue
  for tool in "$dir"/*; do
    [ -e "$tool" ] || continue
    base=$(basename "$tool")
    case "$base" in bash|bash.exe) continue ;; esac
    [ -e "$STAGE/syspath/$base" ] || ln -sf "$tool" "$STAGE/syspath/$base"
  done
done
NO_BASH_PATH="$STAGE/path:$STAGE/syspath"

# Per-user Git for Windows: %LOCALAPPDATA%\Programs\Git\bin\bash.exe
rm -rf "$STAGE/home/.tarx" "$STAGE/lad" "$STAGE/pf" "$STAGE/pfx86"
mkdir -p "$STAGE/home" "$STAGE/lad" "$STAGE/pf" "$STAGE/pfx86"
make_fake_bash "$STAGE/lad/Programs/Git/bin/bash.exe"
if ! HOME="$STAGE/home" USERPROFILE="$STAGE/home" \
  PATH="$NO_BASH_PATH" \
  LOCALAPPDATA="$STAGE/lad" \
  ProgramFiles="$STAGE/pf" \
  TARX_INSTALL_RAW="http://127.0.0.1:${PORT}" \
  TARX_INSTALL_SKIP_USER_PATH=1 \
  TARX_INSTALL_EVENT_URL="http://127.0.0.1:${PORT}/no-event" \
  "$ENVBIN" "ProgramFiles(x86)=$STAGE/pfx86" \
  "$PWSH" -NoProfile -File "$ROOT/install.ps1" > "$STAGE/git-user.out" 2> "$STAGE/git-user.err"; then
  printf 'per-user Git bash fallback failed\n%s\n%s\n' "$(cat "$STAGE/git-user.out")" "$(cat "$STAGE/git-user.err")" >&2
  exit 1
fi
grep -q 'tarx --version: 1.5.2' "$STAGE/git-user.out"
grep -q 'tarx help: ok' "$STAGE/git-user.out"

# Machine-wide Git for Windows: %ProgramFiles%\Git\bin\bash.exe
rm -rf "$STAGE/home/.tarx" "$STAGE/lad" "$STAGE/pf"
mkdir -p "$STAGE/home" "$STAGE/lad" "$STAGE/pf"
make_fake_bash "$STAGE/pf/Git/bin/bash.exe"
if ! HOME="$STAGE/home" USERPROFILE="$STAGE/home" \
  PATH="$NO_BASH_PATH" \
  LOCALAPPDATA="$STAGE/lad" \
  ProgramFiles="$STAGE/pf" \
  TARX_INSTALL_RAW="http://127.0.0.1:${PORT}" \
  TARX_INSTALL_SKIP_USER_PATH=1 \
  TARX_INSTALL_EVENT_URL="http://127.0.0.1:${PORT}/no-event" \
  "$ENVBIN" "ProgramFiles(x86)=$STAGE/pfx86" \
  "$PWSH" -NoProfile -File "$ROOT/install.ps1" > "$STAGE/git-pf.out" 2> "$STAGE/git-pf.err"; then
  printf 'Program Files Git bash fallback failed\n%s\n%s\n' "$(cat "$STAGE/git-pf.out")" "$(cat "$STAGE/git-pf.err")" >&2
  exit 1
fi
grep -q 'tarx --version: 1.5.2' "$STAGE/git-pf.out"

# WindowsApps Store stub on PATH must not hide a real Git bash.
rm -rf "$STAGE/home/.tarx" "$STAGE/lad" "$STAGE/pf" "$STAGE/windowsapps"
mkdir -p "$STAGE/home" "$STAGE/lad" "$STAGE/pf" "$STAGE/windowsapps/Microsoft/WindowsApps"
cat > "$STAGE/windowsapps/Microsoft/WindowsApps/bash" <<'EOF'
#!/bin/sh
printf 'windowsapps stub executed\n' >&2
exit 99
EOF
cp "$STAGE/windowsapps/Microsoft/WindowsApps/bash" "$STAGE/windowsapps/Microsoft/WindowsApps/bash.exe"
chmod +x "$STAGE/windowsapps/Microsoft/WindowsApps/bash" "$STAGE/windowsapps/Microsoft/WindowsApps/bash.exe"
make_fake_bash "$STAGE/lad/Programs/Git/bin/bash.exe"
if ! HOME="$STAGE/home" USERPROFILE="$STAGE/home" \
  PATH="$STAGE/windowsapps/Microsoft/WindowsApps:$STAGE/path:$STAGE/syspath" \
  LOCALAPPDATA="$STAGE/lad" \
  ProgramFiles="$STAGE/pf" \
  TARX_INSTALL_RAW="http://127.0.0.1:${PORT}" \
  TARX_INSTALL_SKIP_USER_PATH=1 \
  TARX_INSTALL_EVENT_URL="http://127.0.0.1:${PORT}/no-event" \
  "$ENVBIN" "ProgramFiles(x86)=$STAGE/pfx86" \
  "$PWSH" -NoProfile -File "$ROOT/install.ps1" > "$STAGE/git-stub.out" 2> "$STAGE/git-stub.err"; then
  printf 'WindowsApps stub hid Git bash\n%s\n%s\n' "$(cat "$STAGE/git-stub.out")" "$(cat "$STAGE/git-stub.err")" >&2
  exit 1
fi
grep -q 'tarx help: ok' "$STAGE/git-stub.out"

# Non-interactive Windows with winget: print the exact one-liner and WSL alternative.
# Do not invoke winget unless the user opted in.
# Isolate ProgramFiles / LOCALAPPDATA so Windows CI cannot rediscover
# C:\Program Files\Git\bin\bash.exe after PATH is scrubbed.
rm -rf "$STAGE/home/.tarx" "$STAGE/lad" "$STAGE/pf" "$STAGE/pfx86"
mkdir -p "$STAGE/home" "$STAGE/lad" "$STAGE/pf" "$STAGE/pfx86"
write_fake_winget noop
: > "$STAGE/winget.log"
WINGET_LINE='winget install -e --id Git.Git --accept-source-agreements --accept-package-agreements'
if run_isolated_install "$STAGE/missing.out" "$STAGE/missing.err" "$NO_BASH_PATH" \
  OS=Windows_NT CI=true < /dev/null; then
  printf 'missing bash on Windows succeeded unexpectedly\nstdout:\n%s\nstderr:\n%s\n' \
    "$(cat "$STAGE/missing.out")" "$(cat "$STAGE/missing.err")" >&2
  exit 1
fi
if ! grep -F -q "$WINGET_LINE" "$STAGE/missing.out" && ! grep -F -q "$WINGET_LINE" "$STAGE/missing.err"; then
  printf 'missing exact winget one-liner\nstdout:\n%s\nstderr:\n%s\n' "$(cat "$STAGE/missing.out")" "$(cat "$STAGE/missing.err")" >&2
  exit 1
fi
if ! grep -Eiq 'wsl' "$STAGE/missing.out" "$STAGE/missing.err"; then
  printf 'missing WSL alternative\nstdout:\n%s\nstderr:\n%s\n' "$(cat "$STAGE/missing.out")" "$(cat "$STAGE/missing.err")" >&2
  exit 1
fi
if grep -Eiq 'login|password|api[_-]?key' "$STAGE/missing.out" "$STAGE/missing.err"; then
  printf 'missing-bash path asked for credentials\n' >&2
  exit 1
fi
if [ -s "$STAGE/winget.log" ]; then
  printf 'non-interactive installer invoked winget without opt-in\n%s\n' "$(cat "$STAGE/winget.log")" >&2
  exit 1
fi

# Opt-in auto install runs winget, then re-checks Git bash paths.
rm -rf "$STAGE/lad" "$STAGE/pf" "$STAGE/pfx86"
mkdir -p "$STAGE/lad" "$STAGE/pf" "$STAGE/pfx86"
write_fake_winget install
: > "$STAGE/winget.log"
# Full Windows success needs tarx.cmd; on non-Windows hosts, stop after bash resolution
# by asserting winget ran and Git bash was installed. The installer may still fail later
# when OS=Windows_NT and cmd.exe is absent.
run_isolated_install "$STAGE/auto.out" "$STAGE/auto.err" "$NO_BASH_PATH" \
  OS=Windows_NT CI=true TARX_AUTO_INSTALL_GIT=1 < /dev/null || true
if ! grep -q 'winget invoked: install -e --id Git.Git' "$STAGE/winget.log"; then
  printf 'TARX_AUTO_INSTALL_GIT did not run winget install -e --id Git.Git\nlog:\n%s\nstdout:\n%s\nstderr:\n%s\n' \
    "$(cat "$STAGE/winget.log")" "$(cat "$STAGE/auto.out")" "$(cat "$STAGE/auto.err")" >&2
  exit 1
fi
test -x "$STAGE/lad/Programs/Git/bin/bash.exe"

printf 'PASS: install.ps1 staged CLI, PATH, version/help; Git bash fallback; winget guidance. No login.\n'
