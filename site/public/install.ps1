# offdesk installer for Windows (PowerShell 5.1 or 7).
#   irm https://offdesk.so/install.ps1 | iex
#
# Installs offdesk-hub, the offdesk-node machine agent and the offdesk CLI from
# the latest release to %LOCALAPPDATA%\offdesk\bin, puts that folder on your
# PATH, and starts the hub as a logon task in Task Scheduler: it runs while you
# are signed in, comes back after a crash, and this machine is registered with
# it. No administrator rights are needed.
#
# Windows 10 1809 or later or Windows 11 on x64; Windows 11 on Arm (it runs
# the x64 build).
#
# Options are environment variables, since `irm … | iex` passes no arguments:
#   $env:OFFDESK_ONLY = "hub" | "node" | "cli"   one part only
#   $env:OFFDESK_VERSION = "v2026.1222.0"        a specific release
#   $env:OFFDESK_INSTALL_DIR = "D:\tools\offdesk" somewhere else
#   $env:OFFDESK_NO_SERVICE = "1"                 binaries only; start nothing
#   $env:OFFDESK_JOIN_URL = "https://…"; $env:OFFDESK_JOIN_TOKEN = "…"
#                                                 join a hub: install the agent,
#                                                 register this machine, keep
#                                                 the agent running
# (OFFDESK_TOKEN is the CLI's own API token: the installer leaves it alone.)
# Downloaded and run as a file, the same options are parameters:
#   .\install.ps1 -Only node -HubUrl https://… -Token …

param(
    [string]$Only = $env:OFFDESK_ONLY,
    [string]$Version = $env:OFFDESK_VERSION,
    [string]$InstallDir = $env:OFFDESK_INSTALL_DIR,
    [string]$HubUrl = $env:OFFDESK_JOIN_URL,
    [string]$Token = $env:OFFDESK_JOIN_TOKEN,
    [switch]$NoService = [bool]$env:OFFDESK_NO_SERVICE
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$Repo = 'zalify/offdesk'
$Releases = "https://github.com/$Repo/releases"
$Api = "https://api.github.com/repos/$Repo/releases"
$Mirror = 'https://offdesk.so'
$MirrorReleases = "$Mirror/updates/releases.json"

function Say([string]$Text) { Write-Host $Text }
function Die([string]$Text) { Write-Host "error: $Text" -ForegroundColor Red; throw "offdesk install failed" }

# TLS 1.2 for Windows PowerShell 5.1, which may still default to TLS 1.0
try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
} catch {}

function Get-Target {
    $build = [Environment]::OSVersion.Version.Build
    if ($build -lt 17763) {
        Die "offdesk needs Windows 10 version 1809 (build 17763) or later; this is build $build."
    }
    $arch = $env:PROCESSOR_ARCHITEW6432
    if (-not $arch) { $arch = $env:PROCESSOR_ARCHITECTURE }
    switch ($arch) {
        'AMD64' { return 'windows-x64' }
        # Windows 11 on Arm runs the x64 build; Windows 10 on Arm can't
        'ARM64' {
            if ($build -lt 22000) { Die "offdesk on Arm needs Windows 11 (Windows 10 on Arm can't run x64 programs)." }
            return 'windows-x64'
        }
        default { Die "offdesk has no Windows build for $arch." }
    }
}

function Get-NewestTag([object[]]$Listing) {
    $tags = @($Listing | ForEach-Object { $_.tag_name } | Where-Object { $_ -match '^v\d+\.\d+\.\d+$' })
    if ($tags.Count -eq 0) { return $null }
    return ($tags | Sort-Object { [version]($_.Substring(1)) } | Select-Object -Last 1)
}

# Newest vX.Y.Z tag: the mirror's listing (GitHub's shape), with GitHub asked
# briefly in case the mirror lags. desktop-v*, mobile-v* … carry no binaries.
function Get-LatestVersion {
    $found = @()
    try { $found += Get-NewestTag (Invoke-RestMethod -Uri $MirrorReleases -TimeoutSec 30) } catch {}
    try { $found += Get-NewestTag (Invoke-RestMethod -Uri $Api -TimeoutSec 15) } catch {}
    $found = @($found | Where-Object { $_ })
    if ($found.Count -eq 0) {
        Die "could not find an offdesk release. Check your network or proxy, or download the binaries from $Releases"
    }
    return ($found | Sort-Object { [version]($_.Substring(1)) } | Select-Object -Last 1)
}

function Get-Binary([string]$Name, [string]$Target, [string]$Dest) {
    $asset = "$Name-$Target.exe"
    $urls = @("$Mirror/download/$Version/$asset", "$Releases/download/$Version/$asset")
    # Tests serve the binaries themselves
    if ($env:OFFDESK_DOWNLOAD_BASE) { $urls = @("$env:OFFDESK_DOWNLOAD_BASE/$Version/$asset") }
    foreach ($url in $urls) {
        try {
            Invoke-WebRequest -Uri $url -OutFile $Dest -UseBasicParsing -TimeoutSec 300
            if ((Get-Item $Dest).Length -gt 1MB) { return }
        } catch {}
    }
    Die "release $Version has no $asset. Releases: $Releases"
}

# A running .exe can't be overwritten or deleted on Windows, but it can be
# renamed: the old one moves aside to <name>.old (deleted next time once
# nothing runs it; a copy still running keeps its own <name>.old-<n>).
function Install-Binary([string]$Source, [string]$Dest) {
    Get-ChildItem -Path "$Dest.old*" -ErrorAction SilentlyContinue |
        ForEach-Object { Remove-Item $_.FullName -Force -ErrorAction SilentlyContinue }
    if (Test-Path $Dest) {
        try { Remove-Item $Dest -Force } catch {
            $old = "$Dest.old"
            if (Test-Path $old) { $old = "$Dest.old-$([DateTime]::UtcNow.Ticks)" }
            Move-Item $Dest $old -Force
        }
    }
    Move-Item $Source $Dest -Force
}

function Add-ToUserPath([string]$Dir) {
    $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
    $parts = @()
    if ($userPath) { $parts = $userPath -split ';' | Where-Object { $_ } }
    if ($parts -notcontains $Dir) {
        [Environment]::SetEnvironmentVariable('Path', (@($Dir) + $parts) -join ';', 'User')
        Say "Added $Dir to your PATH (new terminals pick it up)."
    }
    if (($env:Path -split ';') -notcontains $Dir) { $env:Path = "$Dir;$env:Path" }
}

# Through cmd's own redirection: Windows PowerShell 5.1 with
# ErrorActionPreference Stop turns a native program's stderr into an error
function Invoke-Schtasks([string]$Arguments) {
    & cmd.exe /d /c "schtasks.exe $Arguments >nul 2>&1"
    return $LASTEXITCODE -eq 0
}

function Test-Task([string]$Name) {
    return (Invoke-Schtasks "/Query /TN `"Offdesk\$Name`"")
}

# The tasks replace a running instance when run (StopExisting)
function Restart-Task([string]$Name) {
    if (Test-Task $Name) {
        if (Invoke-Schtasks "/Run /TN `"Offdesk\$Name`"") {
            Say "Restarted $Name on the new version."
        }
    }
}

# ── main ─────────────────────────────────────────────────────────────

$wantCli = $true; $wantNode = $true; $wantHub = $true
switch ($Only) {
    { -not $_ } { break }
    'hub' { $wantCli = $false; $wantNode = $false }
    'node' { $wantCli = $false; $wantHub = $false }
    'cli' { $wantNode = $false; $wantHub = $false }
    default { Die "OFFDESK_ONLY must be hub, node or cli, not '$Only'" }
}
if ($HubUrl -or $Token) {
    if (-not ($HubUrl -and $Token)) { Die "joining a hub needs both OFFDESK_JOIN_URL and OFFDESK_JOIN_TOKEN" }
    $wantHub = $false; $wantNode = $true
}
if (-not $InstallDir) { $InstallDir = Join-Path $env:LOCALAPPDATA 'offdesk\bin' }

$target = Get-Target
if (-not $Version) { $Version = Get-LatestVersion }
Say "Installing offdesk $Version ($target) to $InstallDir"

$names = @()
if ($wantCli) { $names += 'offdesk' }
if ($wantNode) { $names += 'offdesk-node' }
if ($wantHub) { $names += 'offdesk-hub' }

New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
$tmp = Join-Path ([IO.Path]::GetTempPath()) ("offdesk-install-" + [Guid]::NewGuid())
New-Item -ItemType Directory -Force -Path $tmp | Out-Null
try {
    foreach ($name in $names) {
        Say "Downloading $name"
        Get-Binary $name $target (Join-Path $tmp "$name.exe")
    }
    foreach ($name in $names) {
        Install-Binary (Join-Path $tmp "$name.exe") (Join-Path $InstallDir "$name.exe")
        Say "Installed $(Join-Path $InstallDir "$name.exe")"
    }
} finally {
    Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
}
Add-ToUserPath $InstallDir
if ($NoService) {
    Say "Installed; nothing started (OFFDESK_NO_SERVICE)."
    return
}

$hubExe = Join-Path $InstallDir 'offdesk-hub.exe'
$nodeExe = Join-Path $InstallDir 'offdesk-node.exe'
Say ""
if ($HubUrl) {
    Say "Registering this machine with $HubUrl."
    & $nodeExe register --hub-url $HubUrl --token $Token
    if ($LASTEXITCODE -ne 0) {
        Say "Registration did not go through. The token works once and expires after"
        Say "24 hours; take a fresh line from the hub's Add host page."
        return
    }
    & $nodeExe service install
    if ($LASTEXITCODE -ne 0) {
        Say "The agent is registered but not running. Start it: offdesk-node service install"
        return
    }
    Say "This machine is connected. It shows up on the hub now, and the agent starts"
    Say "when you sign in to Windows from here on."
} elseif ($wantHub) {
    # Installs the logon task, starts the hub, registers this machine's agent
    # with it and prints the sign-in link and QR code
    Say "Starting the hub and registering this machine with it."
    & $hubExe service install
    if ($LASTEXITCODE -ne 0) {
        Say ""
        Say "The hub did not start. Run it in the foreground to see why:"
        Say "  offdesk-hub"
        return
    }
    Say ""
    Say "The hub and the agent start when you sign in to Windows. Logs:"
    Say "  $(Join-Path $env:LOCALAPPDATA 'offdesk\logs')"
} else {
    # An update of one part: whatever already runs it moves to the new binary
    if ($wantHub) { Restart-Task 'offdesk-hub' }
    if ($wantNode) { Restart-Task 'offdesk-node' }
    if ($wantHub -and -not (Test-Task 'offdesk-hub')) {
        Say "Next: start the hub, and keep it running from sign-in on:"
        Say "  offdesk-hub service install"
    }
    if ($wantNode -and -not $wantHub -and -not (Test-Task 'offdesk-node')) {
        Say "Next: register this machine with your hub (its Add host page has the line):"
        Say "  offdesk-node register --hub-url https://your-hub.example.com --token <token>"
        Say "  offdesk-node service install"
    }
}
