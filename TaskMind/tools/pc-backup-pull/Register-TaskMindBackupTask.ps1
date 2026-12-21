<#
.SYNOPSIS
  Registers the per-user scheduled task that runs Invoke-TaskMindBackupPull.ps1 (no admin needed).

.DESCRIPTION
  Runs only while this user is logged on, with limited rights, in a hidden window. Triggers: daily at -At, at this
  user's logon, and when the PC wakes (System log, Microsoft-Windows-Power-Troubleshooter event 1). A missed run starts
  as soon as possible. Retries: the puller itself retries every 30 minutes up to 6 times (Task Scheduler's own
  restart-on-failure, also set, only fires when the action cannot start, not on a non-zero exit). Re-running replaces
  the task.
#>
[CmdletBinding()]
param(
    [string]$TaskName = 'TaskMind Backup Pull',
    [string]$ScriptPath,
    [string]$Destination,
    [string]$BaseUrl,
    [string]$At = '10:00',
    [int]$RetryCount = 6,
    [int]$RetryDelayMinutes = 30
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

try {
    # Not a parameter default: Windows PowerShell leaves $PSScriptRoot empty there when run with -File.
    if (-not $ScriptPath) { $ScriptPath = Join-Path $PSScriptRoot 'Invoke-TaskMindBackupPull.ps1' }
    $ScriptPath = [System.IO.Path]::GetFullPath($ScriptPath)
    if (-not (Test-Path -LiteralPath $ScriptPath)) { throw "no script at $ScriptPath" }
    $user = "$env:USERDOMAIN\$env:USERNAME"

    $argList = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "{0}" -RetryCount {1} -RetryDelaySeconds {2}' -f $ScriptPath, $RetryCount, ($RetryDelayMinutes * 60)
    if ($Destination) { $argList += ' -Destination "{0}"' -f ([System.IO.Path]::GetFullPath($Destination)) }
    if ($BaseUrl) { $argList += ' -BaseUrl "{0}"' -f $BaseUrl }
    $action = New-ScheduledTaskAction -Execute (Join-Path $PSHOME 'powershell.exe') -Argument $argList -WorkingDirectory (Split-Path -Parent $ScriptPath)

    $daily = New-ScheduledTaskTrigger -Daily -At $At
    $logon = New-ScheduledTaskTrigger -AtLogOn -User $user
    $class = Get-CimClass -ClassName MSFT_TaskEventTrigger -Namespace 'Root/Microsoft/Windows/TaskScheduler'
    $wake = New-CimInstance -CimClass $class -ClientOnly
    $wake.Enabled = $true
    $wake.Subscription = '<QueryList><Query Id="0" Path="System"><Select Path="System">*[System[Provider[@Name=''Microsoft-Windows-Power-Troubleshooter''] and (EventID=1)]]</Select></Query></QueryList>'
    $wake.Delay = 'PT2M'

    $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
        -RestartInterval (New-TimeSpan -Minutes 30) -RestartCount 6 -MultipleInstances IgnoreNew `
        -ExecutionTimeLimit (New-TimeSpan -Hours 4)
    $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited

    $task = New-ScheduledTask -Action $action -Trigger @($daily, $logon, $wake) -Settings $settings -Principal $principal `
        -Description 'Pulls TaskMind server backups into the local backup folder (MindSuite TaskMind tools/pc-backup-pull).'
    Register-ScheduledTask -TaskName $TaskName -InputObject $task -Force | Out-Null
    Write-Output "Registered scheduled task '$TaskName' for $user"
    exit 0
} catch {
    [Console]::Error.WriteLine("Register-TaskMindBackupTask failed: $($_.Exception.Message)")
    exit 1
}
