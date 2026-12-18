<#
.SYNOPSIS
  Stores the TaskMind backup token for this Windows user, protected with DPAPI.

.DESCRIPTION
  Asks for the token with a hidden prompt and writes it with ConvertFrom-SecureString (DPAPI, current user only) to
  %LOCALAPPDATA%\TaskMindBackup\token.dat, outside any repository. Only this Windows user on this PC can read it back.
  -Token and -Path exist for tests; a person runs it with no arguments.
#>
[CmdletBinding()]
param(
    [string]$Path = (Join-Path $env:LOCALAPPDATA 'TaskMindBackup\token.dat'),
    [System.Security.SecureString]$Token
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

try {
    if ($null -eq $Token) { $Token = Read-Host -AsSecureString -Prompt 'TaskMind backup token' }
    if ($null -eq $Token -or $Token.Length -lt 16) { throw 'that is not a token (too short); nothing saved' }
    $dir = Split-Path -Parent ([System.IO.Path]::GetFullPath($Path))
    if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    $tmp = Join-Path $dir ('.token.{0}.tmp' -f ([guid]::NewGuid().ToString('N')))
    try {
        [System.IO.File]::WriteAllText($tmp, (ConvertFrom-SecureString -SecureString $Token), (New-Object System.Text.UTF8Encoding $false))
        if (Test-Path -LiteralPath $Path) { [System.IO.File]::Replace($tmp, $Path, [NullString]::Value) }
        else { [System.IO.File]::Move($tmp, $Path) }
    } finally {
        if (Test-Path -LiteralPath $tmp) { Remove-Item -LiteralPath $tmp -Force }
    }
    Write-Output "Token saved for $env:USERNAME (DPAPI) at $Path"
    exit 0
} catch {
    [Console]::Error.WriteLine("Set-BackupToken failed: $($_.Exception.Message)")
    exit 1
}
