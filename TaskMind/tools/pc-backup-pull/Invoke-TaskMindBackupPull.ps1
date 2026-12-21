<#
.SYNOPSIS
  Pulls TaskMind's daily server backups onto this PC (contract: dev-notes handoffs/taskmind-backup-contract.md).

.DESCRIPTION
  Lists the server's backups (GET ?list=1), downloads every backup that is not already here with the same sha256,
  verifies each download (Content-Length, the list's sha256, X-Backup-Sha256, the zip's MANIFEST.json, whose names
  may carry the interim/ prefix) and only then renames it into place. After a fully successful run it keeps the
  newest 60 backup files. Logs to pull.log beside the backups (rotated at about 1 MB). Exits 0 on success, 1 with a
  one-line message on any failure. Every request carries the token twice, as `Authorization: Bearer <token>` and as
  `X-TaskMind-Backup-Token: <token>` (the host's PHP can drop Authorization). The token is read from a DPAPI file
  written by Set-BackupToken.ps1 and is never logged.

  A 429 (rate limited) is retryable: with a Retry-After of at most -MaxRetryAfterSeconds the run waits it out
  (twice at most) and tries again; otherwise it falls to -RetryCount, or exits 1 saying it will retry on the next
  scheduled run. Nothing is pruned on a run that did not fully succeed.
#>
[CmdletBinding()]
param(
    [string]$BaseUrl = 'https://seancheren.com/TaskMind/backup.php',
    [string]$Destination = (Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'TaskMind Backups'),
    [string]$TokenPath = (Join-Path $env:LOCALAPPDATA 'TaskMindBackup\token.dat'),
    [ValidateRange(1, 100000)][int]$Keep = 60,
    [ValidateRange(0, 100)][int]$RetryCount = 0,
    [ValidateRange(0, 86400)][int]$RetryDelaySeconds = 1800,
    [ValidateRange(0, 3600)][int]$MaxRetryAfterSeconds = 900,
    [ValidateRange(1, 3600)][int]$TimeoutSeconds = 120
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

$script:NamePattern = '^taskmind-backup-\d{4}-\d{2}-\d{2}\.zip$'
$script:PartialPattern = '^taskmind-backup-\d{4}-\d{2}-\d{2}\.zip\.[0-9a-f]{32}\.partial$'
$script:LogMaxBytes = 1MB
$script:LogKeep = 3
$script:MaxListBytes = 4MB
$script:MaxBackupBytes = 2GB
$script:MaxRateWaits = 2
# A name inside the zip: a top-level file, or one file under the interim board's folder (the server's zip_bytes()).
$script:InterimPrefix = 'interim/'

# A failure the scheduled retries cannot fix (bad token, bad configuration).
class PullFatal : System.Exception { PullFatal([string]$m) : base($m) {} }

# HTTP 429: retryable. RetryAfter is the server's Retry-After in seconds, or -1 when it sent none we can read.
class PullRateLimited : System.Exception {
    [int]$RetryAfter
    PullRateLimited([string]$m, [int]$ra) : base($m) { $this.RetryAfter = $ra }
}

function Write-PullLog {
    param([string]$Message)
    try {
        $log = Join-Path $Destination 'pull.log'
        if ((Test-Path -LiteralPath $log) -and (Get-Item -LiteralPath $log).Length -ge $script:LogMaxBytes) {
            for ($i = $script:LogKeep; $i -ge 1; $i--) {
                $older = "$log.$i"
                if ($i -eq $script:LogKeep) {
                    if (Test-Path -LiteralPath $older) { Remove-Item -LiteralPath $older -Force }
                } elseif (Test-Path -LiteralPath $older) {
                    Move-Item -LiteralPath $older -Destination "$log.$($i + 1)" -Force
                }
            }
            Move-Item -LiteralPath $log -Destination "$log.1" -Force
        }
        $line = '{0} {1}' -f (Get-Date).ToString('yyyy-MM-ddTHH:mm:sszzz'), $Message
        [System.IO.File]::AppendAllText($log, $line + "`n", (New-Object System.Text.UTF8Encoding $false))
    } catch {
        # Logging must never turn a good pull into a failure.
    }
}

function Get-HexSha256 {
    param([System.IO.Stream]$Stream)
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try { return ([BitConverter]::ToString($sha.ComputeHash($Stream)) -replace '-', '').ToLowerInvariant() }
    finally { $sha.Dispose() }
}

function Get-FileSha256 {
    param([string]$Path)
    $fs = [System.IO.File]::OpenRead($Path)
    try { return Get-HexSha256 $fs } finally { $fs.Dispose() }
}

function Read-BackupToken {
    if (-not (Test-Path -LiteralPath $TokenPath)) {
        throw [PullFatal]::new("no token at $TokenPath; run Set-BackupToken.ps1 once")
    }
    try {
        $secure = ConvertTo-SecureString -String ((Get-Content -LiteralPath $TokenPath -Raw).Trim())
    } catch {
        throw [PullFatal]::new("token file $TokenPath cannot be read by this Windows user; run Set-BackupToken.ps1 again")
    }
    $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try { $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
    if ($plain -notmatch '^[A-Za-z0-9._~+/=-]{16,512}$') {
        throw [PullFatal]::new("token file $TokenPath holds no usable token; run Set-BackupToken.ps1 again")
    }
    return $plain
}

function Test-BaseUrl {
    $uri = $null
    if (-not [Uri]::TryCreate($BaseUrl, [UriKind]::Absolute, [ref]$uri)) { throw [PullFatal]::new("BaseUrl is not an absolute URL") }
    if ($uri.Query -or $uri.Fragment) { throw [PullFatal]::new("BaseUrl must not carry a query or fragment") }
    if ($uri.Scheme -eq 'https') { return $uri }
    $local = @('localhost', '127.0.0.1', '[::1]', '::1')
    if ($uri.Scheme -eq 'http' -and $local -contains $uri.Host.ToLowerInvariant()) { return $uri }
    throw [PullFatal]::new("BaseUrl must be https (plain http only for localhost)")
}

function New-PullRequest {
    param([string]$Query, [string]$Token)
    $req = [System.Net.HttpWebRequest]::Create($BaseUrl + '?' + $Query)
    $req.Method = 'GET'
    $req.AllowAutoRedirect = $false
    $req.Timeout = $TimeoutSeconds * 1000
    $req.ReadWriteTimeout = $TimeoutSeconds * 1000
    $req.UserAgent = 'TaskMind-backup-pull/1'
    # Both, always: the server accepts either, and NFSN's PHP can drop Authorization.
    $req.Headers.Add('Authorization', 'Bearer ' + $Token)
    $req.Headers.Add('X-TaskMind-Backup-Token', $Token)
    $req.AutomaticDecompression = [System.Net.DecompressionMethods]::None
    return $req
}

function Get-RetryAfterSeconds {
    param($Value)
    # Delta-seconds only (what the server sends); anything else, or out of range, is unknown (-1).
    $s = [string]$Value
    if ($s -match '^\s*(\d{1,6})\s*$') { return [int]$Matches[1] }
    return -1
}

function Get-PullResponse {
    param([System.Net.HttpWebRequest]$Request, [string]$What)
    try {
        $resp = $Request.GetResponse()
    } catch [System.Net.WebException] {
        $e = $_.Exception
        if ($e.Response) {
            $code = [int]$e.Response.StatusCode
            $ra = -1
            if ($code -eq 429) { $ra = Get-RetryAfterSeconds $e.Response.Headers['Retry-After'] }
            $e.Response.Close()
            if ($code -eq 401) { throw [PullFatal]::new("server refused the token (401) for $What; mint a new one and run Set-BackupToken.ps1") }
            if ($code -eq 429) {
                $after = 'no Retry-After'
                if ($ra -ge 0) { $after = "Retry-After $ra s" }
                throw [PullRateLimited]::new("rate limited by the server (HTTP 429, $after) for $What", $ra)
            }
            throw "server answered HTTP $code for $What"
        }
        throw "cannot reach the server for ${What}: $($e.Status) $($e.Message)"
    }
    $code = [int]$resp.StatusCode
    if ($code -ne 200) { $resp.Close(); throw "server answered HTTP $code for $What" }
    return $resp
}

function Get-BackupList {
    param([string]$Token)
    $resp = Get-PullResponse (New-PullRequest 'list=1' $Token) 'the list'
    try {
        $ms = New-Object System.IO.MemoryStream
        $in = $resp.GetResponseStream()
        $buf = New-Object byte[] 65536
        while (($n = $in.Read($buf, 0, $buf.Length)) -gt 0) {
            $ms.Write($buf, 0, $n)
            if ($ms.Length -gt $script:MaxListBytes) { throw "the list is larger than $($script:MaxListBytes) bytes" }
        }
        if ($resp.ContentLength -ge 0 -and $ms.Length -ne $resp.ContentLength) { throw "the list was cut short ($($ms.Length) of $($resp.ContentLength) bytes)" }
        $text = [System.Text.Encoding]::UTF8.GetString($ms.ToArray())
    } finally { $resp.Close() }
    try { $json = $text | ConvertFrom-Json } catch { throw "the list is not valid JSON" }
    if ($null -eq $json -or $json -isnot [System.Management.Automation.PSCustomObject] -or -not ($json.PSObject.Properties.Name -contains 'backups')) { throw "the list has no 'backups' array" }
    return @($json.backups)
}

function Test-ListEntry {
    param($Entry)
    if ($null -eq $Entry -or $Entry -isnot [System.Management.Automation.PSCustomObject]) { return 'an entry is not an object' }
    $names = $Entry.PSObject.Properties.Name
    foreach ($k in 'name', 'bytes', 'sha256') { if ($names -notcontains $k) { return "an entry has no '$k'" } }
    if ($Entry.name -isnot [string] -or $Entry.name -cnotmatch $script:NamePattern) {
        $shown = ([string]$Entry.name) -replace '[^\x20-\x7e]', '?'
        if ($shown.Length -gt 80) { $shown = $shown.Substring(0, 80) + '...' }
        return "rejected server name '$shown'"
    }
    if (-not ($Entry.bytes -is [int] -or $Entry.bytes -is [long]) -or $Entry.bytes -le 0 -or $Entry.bytes -gt $script:MaxBackupBytes) { return "$($Entry.name): bad size in the list" }
    if ($Entry.sha256 -isnot [string] -or $Entry.sha256 -notmatch '^[0-9a-fA-F]{64}$') { return "$($Entry.name): bad sha256 in the list" }
    return $null
}

function Format-ShownName {
    param([string]$Name)
    $shown = $Name -replace '[^\x20-\x7e]', '?'
    if ($shown.Length -gt 80) { $shown = $shown.Substring(0, 80) + '...' }
    return $shown
}

function Test-MemberName {
    # A file name inside the backup: top level, or one file under interim/. No absolute path, drive, backslash, '..',
    # control character or further folder, so unzipping it can never land outside the target dir.
    param([string]$Name)
    if ([string]::IsNullOrEmpty($Name) -or $Name.Length -gt 255) { return $false }
    if ($Name -match '[\x00-\x1f\x7f]') { return $false }
    $base = $Name
    if ($Name.StartsWith($script:InterimPrefix, [StringComparison]::Ordinal)) { $base = $Name.Substring($script:InterimPrefix.Length) }
    if ($base -eq '' -or $base -match '[/\\:]' -or $base.Trim('.') -eq '') { return $false }
    return $true
}

function Test-BackupZip {
    param([string]$Path)
    Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
    try { $zip = [System.IO.Compression.ZipFile]::OpenRead($Path) } catch { throw "not a readable zip" }
    try {
        # Every entry: a safe name, once; folder entries only for interim/ itself.
        $inZip = New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::Ordinal)
        foreach ($z in $zip.Entries) {
            if ($z.FullName -ceq $script:InterimPrefix -and $z.Length -eq 0) { continue }
            if (-not (Test-MemberName $z.FullName)) { throw "the zip holds an unsafe name '$(Format-ShownName $z.FullName)'" }
            if (-not $inZip.Add($z.FullName)) { throw "the zip holds '$(Format-ShownName $z.FullName)' twice" }
        }
        $mEntry = $zip.GetEntry('MANIFEST.json')
        if ($null -eq $mEntry) { throw "MANIFEST.json missing from the zip" }
        if ($mEntry.Length -gt 4MB) { throw "MANIFEST.json is too large" }
        try {
            $r = New-Object System.IO.StreamReader($mEntry.Open(), [System.Text.Encoding]::UTF8)
            try { $mText = $r.ReadToEnd() } finally { $r.Dispose() }
        } catch { throw "MANIFEST.json cannot be read from the zip" }
        try { $m = $mText | ConvertFrom-Json } catch { throw "MANIFEST.json is not valid JSON" }
        if ($null -eq $m -or $m -isnot [System.Management.Automation.PSCustomObject]) { throw "MANIFEST.json is not an object" }
        $props = $m.PSObject.Properties.Name
        if ($props -notcontains 'version' -or $m.version -isnot [int] -or $m.version -ne 1) { throw "MANIFEST.json is not version 1" }
        if ($props -notcontains 'files' -or $null -eq $m.files) { throw "MANIFEST.json has no files list" }
        $files = @($m.files)
        if ($files.Count -eq 0) { throw "MANIFEST.json lists no files" }
        $listed = New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::Ordinal)
        foreach ($f in $files) {
            if ($null -eq $f -or $f -isnot [System.Management.Automation.PSCustomObject] -or -not ($f.PSObject.Properties.Name -contains 'name') -or $f.name -isnot [string] -or $f.name -eq '') { throw "MANIFEST.json has an entry without a name" }
            if (-not (Test-MemberName $f.name) -or $f.name -ceq 'MANIFEST.json') { throw "MANIFEST.json lists an unsafe name '$(Format-ShownName $f.name)'" }
            if (-not $listed.Add($f.name)) { throw "MANIFEST.json lists '$(Format-ShownName $f.name)' twice" }
            foreach ($k in 'bytes', 'sha256') { if (-not ($f.PSObject.Properties.Name -contains $k)) { throw "MANIFEST.json has no $k for '$($f.name)'" } }
            $e = $zip.GetEntry($f.name)
            if ($null -eq $e) { throw "MANIFEST.json lists '$($f.name)' but the zip lacks it" }
            if ($e.Length -ne $f.bytes) { throw "'$($f.name)' is $($e.Length) bytes, MANIFEST.json says $($f.bytes)" }
            try { $s = $e.Open(); try { $h = Get-HexSha256 $s } finally { $s.Dispose() } }
            catch { throw "'$($f.name)' cannot be read from the zip" }
            if ($f.sha256 -isnot [string] -or $h -ne $f.sha256.ToLowerInvariant()) { throw "'$($f.name)' does not match its sha256 in MANIFEST.json" }
        }
        foreach ($n in $inZip) {
            if ($n -cne 'MANIFEST.json' -and -not $listed.Contains($n)) { throw "the zip holds '$(Format-ShownName $n)', which MANIFEST.json does not list" }
        }
        return $files.Count
    } finally { $zip.Dispose() }
}

function Save-Backup {
    param($Entry, [string]$Token)
    $name = $Entry.name
    $want = $Entry.sha256.ToLowerInvariant()
    $partial = Join-Path $Destination ('{0}.{1}.partial' -f $name, ([guid]::NewGuid().ToString('N')))
    $resp = $null
    try {
        $resp = Get-PullResponse (New-PullRequest ('name=' + [Uri]::EscapeDataString($name)) $Token) $name
        $len = $resp.ContentLength
        if ($len -lt 0) { throw "${name}: no Content-Length" }
        if ($len -ne $Entry.bytes) { throw "${name}: Content-Length $len differs from the list's $($Entry.bytes)" }
        $hdr = $resp.Headers['X-Backup-Sha256']
        if (-not $hdr -or $hdr.Trim().ToLowerInvariant() -ne $want) { throw "${name}: X-Backup-Sha256 differs from the list's sha256" }
        $got = 0L
        $out = New-Object System.IO.FileStream($partial, [System.IO.FileMode]::CreateNew, [System.IO.FileAccess]::Write)
        try {
            $in = $resp.GetResponseStream()
            $buf = New-Object byte[] 262144
            try {
                while (($n = $in.Read($buf, 0, $buf.Length)) -gt 0) {
                    $got += $n
                    if ($got -gt $len) { throw "${name}: server sent more than Content-Length" }
                    $out.Write($buf, 0, $n)
                }
            } catch [System.IO.IOException] { throw "${name}: download cut short after $got of $len bytes" }
              catch [System.Net.WebException] { throw "${name}: download cut short after $got of $len bytes" }
            $out.Flush($true)
        } finally { $out.Dispose() }
        $resp.Close(); $resp = $null
        if ($got -ne $len) { throw "${name}: download cut short after $got of $len bytes" }
        if ((Get-FileSha256 $partial) -ne $want) { throw "${name}: sha256 of the download does not match the list" }
        try { $count = Test-BackupZip $partial } catch { throw "${name}: $($_.Exception.Message)" }
        $final = Join-Path $Destination $name
        if (Test-Path -LiteralPath $final) {
            [System.IO.File]::Replace($partial, $final, [NullString]::Value)
        } else {
            [System.IO.File]::Move($partial, $final)
        }
        Write-PullLog "saved $name ($len bytes, $count files verified)"
    } finally {
        if ($resp) { $resp.Close() }
        if (Test-Path -LiteralPath $partial) { Remove-Item -LiteralPath $partial -Force }
    }
}

function Remove-OldBackup {
    $all = @(Get-ChildItem -LiteralPath $Destination -File | Where-Object { $_.Name -cmatch $script:NamePattern } | Sort-Object Name -Descending)
    if ($all.Count -le $Keep) { return }
    foreach ($f in $all[$Keep..($all.Count - 1)]) {
        Remove-Item -LiteralPath $f.FullName -Force
        Write-PullLog "pruned $($f.Name)"
    }
}

function Invoke-PullOnce {
    $token = Read-BackupToken
    $list = @(Get-BackupList $token)   # @(): PowerShell hands back a list of one as the bare entry, which has no Count
    $problems = New-Object System.Collections.Generic.List[string]
    $saved = 0; $present = 0
    $seen = @{}
    foreach ($entry in $list) {
        $bad = Test-ListEntry $entry
        if ($bad) { $problems.Add($bad); continue }
        if ($seen.ContainsKey($entry.name)) { $problems.Add("$($entry.name) is listed twice"); continue }
        $seen[$entry.name] = $true
        $final = Join-Path $Destination $entry.name
        if ((Test-Path -LiteralPath $final) -and (Get-FileSha256 $final) -eq $entry.sha256.ToLowerInvariant()) { $present++; continue }
        try { Save-Backup $entry $token; $saved++ }
        catch [PullFatal] { throw }
        catch [PullRateLimited] { throw }   # every further request would be refused too; this pass stops here
        catch { $problems.Add($_.Exception.Message) }
    }
    if ($problems.Count -gt 0) {
        foreach ($p in $problems) { Write-PullLog "problem: $p" }
        $more = ''
        if ($problems.Count -gt 1) { $more = " (and $($problems.Count - 1) more, see pull.log)" }
        throw ($problems[0] + $more)
    }
    Remove-OldBackup
    return "ok: $saved new, $present already here, $($list.Count) listed"
}

# --- main ---
try {
    $dest = [System.IO.Path]::GetFullPath($Destination)
    $Destination = $dest
    if (-not (Test-Path -LiteralPath $Destination)) { New-Item -ItemType Directory -Path $Destination -Force | Out-Null }
} catch {
    [Console]::Error.WriteLine("TaskMind backup pull failed: cannot use the backup folder $Destination")
    exit 1
}

$code = 1
$message = ''
try {
    $null = Test-BaseUrl
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    # Leftovers from a run that was killed mid-download.
    Get-ChildItem -LiteralPath $Destination -File | Where-Object { $_.Name -cmatch $script:PartialPattern } | ForEach-Object { Remove-Item -LiteralPath $_.FullName -Force }

    $attempt = 0
    $rateWaits = 0
    while ($true) {
        try {
            $message = Invoke-PullOnce
            $code = 0
            break
        } catch [PullFatal] {
            $message = $_.Exception.Message
            break
        } catch [PullRateLimited] {
            $ra = $_.Exception.RetryAfter
            $message = $_.Exception.Message
            if ($ra -ge 0 -and $ra -le $MaxRetryAfterSeconds -and $rateWaits -lt $script:MaxRateWaits) {
                $rateWaits++
                Write-PullLog "$message; waiting $ra s, then trying again"
                Start-Sleep -Seconds ($ra + 1)
                continue
            }
            if ($attempt -ge $RetryCount) { $message += '; will retry on the next scheduled run'; break }
            $attempt++
            $delay = $RetryDelaySeconds
            if ($ra -gt $delay) { $delay = [Math]::Min($ra, 86400) }
            Write-PullLog "$message; retry $attempt of $RetryCount in $delay s"
            Start-Sleep -Seconds $delay
        } catch {
            $message = $_.Exception.Message
            if ($attempt -ge $RetryCount) { break }
            $attempt++
            Write-PullLog "failed: $message; retry $attempt of $RetryCount in $RetryDelaySeconds s"
            Start-Sleep -Seconds $RetryDelaySeconds
        }
    }
} catch {
    $message = $_.Exception.Message
}

if ($code -eq 0) {
    Write-PullLog $message
    Write-Output "TaskMind backup pull $message"
} else {
    Write-PullLog "FAILED: $message"
    [Console]::Error.WriteLine("TaskMind backup pull failed: $message")
}
exit $code
