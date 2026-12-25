# Place the CLI only. Personal routing requires an existing configured local runtime.
#   irm https://raw.githubusercontent.com/tarx-ai/tarx-cli/main/install.ps1 | iex
# Zero login. No daemon or model is installed or started.
$ErrorActionPreference = 'Stop'

$Repo = if ($env:TARX_INSTALL_REPO) { $env:TARX_INSTALL_REPO } else { 'tarx-ai/tarx-cli' }
$Ref = if ($env:TARX_INSTALL_REF) { $env:TARX_INSTALL_REF } else { 'main' }
$Raw = if ($env:TARX_INSTALL_RAW) { $env:TARX_INSTALL_RAW.TrimEnd('/') } else { "https://raw.githubusercontent.com/$Repo/$Ref" }

$HomeDir = if ($env:USERPROFILE) { $env:USERPROFILE } elseif ($env:HOME) { $env:HOME } else { throw 'ERROR: HOME or USERPROFILE is required' }
$BinDir = Join-Path $HomeDir '.tarx\bin'
if ($env:TARX_BIN) {
  $Dest = $env:TARX_BIN
  $BinDir = Split-Path -Parent $Dest
} else {
  $Dest = Join-Path $BinDir 'tarx'
}

function Write-TarxError([string]$Message) {
  [Console]::Error.WriteLine($Message)
}

function Test-TarxWindowsAppsStub([string]$Path) {
  if (-not $Path) { return $false }
  return $Path -match '(?i)[\\/]Microsoft[\\/]WindowsApps[\\/]bash(\.exe)?$'
}

function Find-TarxBash {
  $candidates = New-Object System.Collections.Generic.List[string]
  $cmd = Get-Command bash -ErrorAction SilentlyContinue
  if ($cmd -and $cmd.Source) {
    $source = $cmd.Source
    $resolved = $source
    try {
      $item = Get-Item -LiteralPath $source -Force -ErrorAction Stop
      if ($item.LinkTarget) { $resolved = [string]$item.LinkTarget }
      elseif ($item.Target) { $resolved = [string](@($item.Target)[0]) }
    } catch {
      $resolved = $source
    }
    if (-not (Test-TarxWindowsAppsStub $source) -and -not (Test-TarxWindowsAppsStub $resolved)) {
      [void]$candidates.Add($source)
    }
  }
  foreach ($root in @(${env:ProgramFiles}, ${env:ProgramFiles(x86)}, $env:LOCALAPPDATA)) {
    if (-not $root) { continue }
    [void]$candidates.Add((Join-Path $root 'Git\bin\bash.exe'))
    [void]$candidates.Add((Join-Path $root 'Git\usr\bin\bash.exe'))
  }
  if ($env:LOCALAPPDATA) {
    [void]$candidates.Add((Join-Path $env:LOCALAPPDATA 'Programs\Git\bin\bash.exe'))
    [void]$candidates.Add((Join-Path $env:LOCALAPPDATA 'Programs\Git\usr\bin\bash.exe'))
  }
  foreach ($candidate in $candidates) {
    if ($candidate -and (Test-Path -LiteralPath $candidate) -and -not (Test-TarxWindowsAppsStub $candidate)) {
      return $candidate
    }
  }
  return $null
}

function Test-TarxInstallInteractive {
  if ($env:TARX_AUTO_INSTALL_GIT -eq '1') { return $false }
  if ($env:CI -eq 'true' -or $env:GITHUB_ACTIONS -eq 'true') { return $false }
  if ($env:TARX_INSTALL_NONINTERACTIVE -eq '1') { return $false }
  try {
    if ([Console]::IsInputRedirected) { return $false }
  } catch {
    return $false
  }
  return [Environment]::UserInteractive
}

function Update-TarxSessionPathFromMachine {
  $chunks = New-Object System.Collections.Generic.List[string]
  foreach ($scope in @('Machine', 'User')) {
    try {
      $value = [Environment]::GetEnvironmentVariable('Path', $scope)
      if ($value) { [void]$chunks.Add($value) }
    } catch {
      # Non-Windows hosts have no Machine/User Path store.
    }
  }
  if ($env:Path) { [void]$chunks.Add($env:Path) }
  $seen = New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::OrdinalIgnoreCase)
  $parts = New-Object System.Collections.Generic.List[string]
  foreach ($chunk in $chunks) {
    foreach ($part in ($chunk -split [IO.Path]::PathSeparator)) {
      if (-not $part) { continue }
      if ($seen.Add($part)) { [void]$parts.Add($part) }
    }
  }
  foreach ($root in @(${env:ProgramFiles}, ${env:ProgramFiles(x86)})) {
    if (-not $root) { continue }
    foreach ($suffix in @('Git\cmd', 'Git\bin')) {
      $dir = Join-Path $root $suffix
      if ((Test-Path -LiteralPath $dir) -and $seen.Add($dir)) { [void]$parts.Insert(0, $dir) }
    }
  }
  if ($env:LOCALAPPDATA) {
    foreach ($suffix in @('Programs\Git\cmd', 'Programs\Git\bin', 'Git\cmd', 'Git\bin')) {
      $dir = Join-Path $env:LOCALAPPDATA $suffix
      if ((Test-Path -LiteralPath $dir) -and $seen.Add($dir)) { [void]$parts.Insert(0, $dir) }
    }
  }
  $env:Path = ($parts -join [IO.Path]::PathSeparator)
}

function Write-TarxGitInstallHelp([bool]$WingetAvailable) {
  $wingetLine = 'winget install -e --id Git.Git --accept-source-agreements --accept-package-agreements'
  Write-Output 'bash is required to run tarx on Windows.'
  if ($WingetAvailable) {
    Write-Output 'Install Git for Windows with:'
    Write-Output $wingetLine
  } else {
    Write-Output 'Install Git for Windows from https://git-scm.com/install/windows, then re-run this installer.'
  }
  Write-Output 'WSL alternative: wsl --install'
  Write-Output 'Then run the Linux installer inside WSL: curl -fsSL https://raw.githubusercontent.com/tarx-ai/tarx-cli/main/install.sh | sh'
}

function Resolve-TarxWindowsBash {
  $bash = Find-TarxBash
  if ($bash) { return $bash }

  $winget = Get-Command winget -ErrorAction SilentlyContinue
  $wingetAvailable = [bool]$winget
  $auto = $env:TARX_AUTO_INSTALL_GIT -eq '1'
  $interactive = Test-TarxInstallInteractive

  if ($wingetAvailable) {
    Write-Output 'bash was not found on PATH or in standard Git for Windows locations.'
    Write-Output 'Install Git for Windows with:'
    Write-Output 'winget install -e --id Git.Git --accept-source-agreements --accept-package-agreements'

    $shouldInstall = $false
    if ($auto) {
      $shouldInstall = $true
    } elseif ($interactive) {
      $answer = ''
      try {
        $answer = Read-Host 'Install Git for Windows now with winget? [Y/n]'
      } catch {
        $answer = 'n'
      }
      if (-not $answer -or $answer -match '^(?i)y(es)?$') { $shouldInstall = $true }
    }

    if ($shouldInstall) {
      Write-Output 'Installing Git for Windows with winget...'
      $wingetExit = 1
      try {
        & winget install -e --id Git.Git
        if ($null -ne $LASTEXITCODE) { $wingetExit = $LASTEXITCODE }
      } catch {
        $wingetExit = 1
      }
      Update-TarxSessionPathFromMachine
      $bash = Find-TarxBash
      if ($bash) { return $bash }
      if ($wingetExit -ne 0) {
        Write-TarxError "ERROR: winget install -e --id Git.Git exited with code $wingetExit."
      } else {
        Write-TarxError 'ERROR: Git for Windows install finished, but bash is still not available.'
      }
      Write-TarxGitInstallHelp $true
      exit 1
    }
  }

  Write-TarxError 'ERROR: bash is required to run tarx on Windows.'
  Write-TarxGitInstallHelp $wingetAvailable
  exit 1
}

function Add-TarxSessionPath([string]$Directory) {
  $parts = @($Directory) + @($env:Path -split [IO.Path]::PathSeparator | Where-Object { $_ -and ($_ -ne $Directory) })
  $env:Path = ($parts -join [IO.Path]::PathSeparator)
}

function Add-TarxUserPath([string]$Directory) {
  if ($env:TARX_INSTALL_SKIP_USER_PATH -eq '1') { return }
  if ($env:OS -ne 'Windows_NT') { return }
  $current = [Environment]::GetEnvironmentVariable('Path', 'User')
  if (-not $current) { $current = '' }
  $entries = @($current -split ';' | Where-Object { $_ })
  if ($entries -contains $Directory) { return }
  $updated = if ($current.Trim()) { "$Directory;$current" } else { $Directory }
  [Environment]::SetEnvironmentVariable('Path', $updated, 'User')
}

try {
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
} catch {
  # PowerShell 7 already prefers TLS 1.2+.
}

$Bash = $null
if ($env:OS -eq 'Windows_NT') {
  $Bash = Resolve-TarxWindowsBash
}

New-Item -ItemType Directory -Force -Path $BinDir | Out-Null
$tmp = Join-Path ([IO.Path]::GetTempPath()) ('tarx-install-' + [guid]::NewGuid().ToString('N'))
try {
  Invoke-WebRequest -Uri "$Raw/tarx" -OutFile $tmp -UseBasicParsing
  $bytes = [IO.File]::ReadAllBytes($tmp)
  if ($bytes.Length -le 8000) {
    Write-TarxError 'ERROR: downloaded tarx is incomplete'
    exit 1
  }
  $text = [IO.File]::ReadAllText($tmp)
  $first = ($text -split "`n", 2)[0].TrimEnd("`r")
  if ($first -notmatch '^#!') {
    Write-TarxError 'ERROR: downloaded tarx is not a script'
    exit 1
  }
  if ($text -notmatch 'TARX_FRONT_DOOR=1') {
    Write-TarxError 'ERROR: downloaded tarx is incomplete'
    exit 1
  }
  Copy-Item -LiteralPath $tmp -Destination $Dest -Force
} finally {
  if (Test-Path -LiteralPath $tmp) { Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue }
}

if (-not $Bash) { $Bash = Find-TarxBash }
$CmdPath = Join-Path $BinDir 'tarx.cmd'
if ($env:OS -eq 'Windows_NT') {
  if (-not $Bash) {
    $Bash = Resolve-TarxWindowsBash
  }
  $cmd = @"
@echo off
setlocal
"$Bash" "%~dp0tarx" %*
"@
  Set-Content -LiteralPath $CmdPath -Value $cmd -Encoding ASCII
}

Add-TarxUserPath $BinDir
Add-TarxSessionPath $BinDir

Write-Output "installed $Dest"
Write-Output 'CLI copied. No daemon or model was installed or started.'
Write-Output "PATH includes $BinDir"
Write-Output "Check local health: tarx readiness"
Write-Output 'Remote compute: https://compute.tarx.com (account and availability not verified)'

$versionOut = $null
$helpOut = $null
if ($env:OS -eq 'Windows_NT') {
  $versionOut = & $CmdPath --version
  if ($LASTEXITCODE -ne 0) {
    Write-TarxError 'ERROR: tarx --version failed'
    exit 1
  }
  $helpOut = & $CmdPath help | Out-String
  if ($LASTEXITCODE -ne 0) {
    Write-TarxError 'ERROR: tarx help failed'
    exit 1
  }
} else {
  if (-not $Bash) {
    Write-TarxError 'ERROR: bash is required to run tarx'
    exit 1
  }
  $versionOut = & $Bash $Dest --version
  if ($LASTEXITCODE -ne 0) {
    Write-TarxError 'ERROR: tarx --version failed'
    exit 1
  }
  $helpOut = & $Bash $Dest help | Out-String
  if ($LASTEXITCODE -ne 0) {
    Write-TarxError 'ERROR: tarx help failed'
    exit 1
  }
}

Write-Output ("tarx --version: " + (($versionOut | Out-String).Trim()))
if ($helpOut -notmatch 'tarx-local') {
  Write-TarxError 'ERROR: tarx help did not print the expected command list'
  exit 1
}
Write-Output 'tarx help: ok'

# Metadata-only activation event: a CLI install completed. No email, hostname,
# path, or user identifier is sent. Failure here never fails the install.
$ref = $env:TARX_REF
if ($ref -and ($ref -notmatch '^[A-Za-z0-9_-]+$')) { $ref = '' }
$eventUrl = if ($env:TARX_INSTALL_EVENT_URL) { $env:TARX_INSTALL_EVENT_URL } else { 'https://tarx.com/api/install-started' }
try {
  $body = if ($ref) { "{`"ref`":`"$ref`"}" } else { '{}' }
  Invoke-WebRequest -Uri $eventUrl -Method POST -ContentType 'application/json' -Body $body -TimeoutSec 3 -UseBasicParsing | Out-Null
} catch {
  # Ignore telemetry failures.
}
