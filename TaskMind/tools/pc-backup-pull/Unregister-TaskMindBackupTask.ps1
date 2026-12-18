<#
.SYNOPSIS
  Removes the scheduled task registered by Register-TaskMindBackupTask.ps1. Backups and the token are left alone.
#>
[CmdletBinding()]
param([string]$TaskName = 'TaskMind Backup Pull')

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

try {
    if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
        Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
        Write-Output "Removed scheduled task '$TaskName'"
    } else {
        Write-Output "No scheduled task '$TaskName'"
    }
    exit 0
} catch {
    [Console]::Error.WriteLine("Unregister-TaskMindBackupTask failed: $($_.Exception.Message)")
    exit 1
}
