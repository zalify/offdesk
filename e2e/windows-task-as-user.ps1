# Registers and runs a logon task the way `offdesk-hub service install` does
# (crates/protocol/src/service.rs render_windows_task), as whoever runs this:
# CI runs it as a standard, non-administrator account, since GitHub's runner
# account is an elevated administrator. Writes "ok" or the error to $Out.
param([string]$Out)
$ErrorActionPreference = 'Stop'
try {
    $user = [Security.Principal.WindowsIdentity]::GetCurrent().Name
    $xml = @"
<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <Triggers><LogonTrigger><Enabled>true</Enabled><UserId>$user</UserId></LogonTrigger></Triggers>
  <Principals><Principal id="Author"><UserId>$user</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>StopExisting</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <RestartOnFailure><Interval>PT1M</Interval><Count>999</Count></RestartOnFailure>
  </Settings>
  <Actions Context="Author"><Exec><Command>cmd.exe</Command><Arguments>/c exit 0</Arguments></Exec></Actions>
</Task>
"@
    # This user's own folder: Start-Process -Credential passes the caller's TEMP on
    $own = [Environment]::GetFolderPath('LocalApplicationData')
    New-Item -ItemType Directory -Force -Path $own | Out-Null
    $file = Join-Path $own 'offdesk-probe.xml'
    [IO.File]::WriteAllText($file, $xml, [Text.Encoding]::Unicode)
    $name = "Offdesk\probe-" + ($user -split '\\')[-1]
    $created = & cmd.exe /d /c "schtasks /Create /TN `"$name`" /XML `"$file`" /F 2>&1"
    if ($LASTEXITCODE -ne 0) { throw "schtasks /Create: $created" }
    $ran = & cmd.exe /d /c "schtasks /Run /TN `"$name`" 2>&1"
    if ($LASTEXITCODE -ne 0) { throw "schtasks /Run: $ran" }
    & cmd.exe /d /c "schtasks /Delete /TN `"$name`" /F >nul 2>&1"
    Set-Content -Path $Out -Value 'ok'
} catch {
    Set-Content -Path $Out -Value "$_"
}
