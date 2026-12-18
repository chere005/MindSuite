<#
  Test-only fake of the TaskMind backup endpoint (contract: GET /TaskMind/backup.php ?list=1, ?name=<name>|latest;
  the token as `Authorization: Bearer <token>` or `X-TaskMind-Backup-Token: <token>`, either accepted; 429 with
  Retry-After when rate limited, checked before the token). Any other path is a 404.
  Serves the *.zip files in -Root. The behaviour is read from <StateDir>\mode.txt on every request so one server
  covers every case: normal, wrong-list-sha, wrong-header-sha, wrong-body, partial, short-length, badjson, badnames,
  fail-once, auth-only (only Authorization counts), header-only (only X-TaskMind-Backup-Token counts),
  ratelimit:<s|none> (every request a 429), ratelimit-once:<s> (the first request a 429, then normal),
  ratelimit-download:<s> (the list answers, every download is a 429).
  Appends one line per request to <StateDir>\headers.log saying whether each token header was ok, wrong or missing
  (never the token itself).
  Writes <StateDir>\ready once listening; exits 2 when the port is taken. Localhost only, plain http.
#>
param(
    [Parameter(Mandatory)][int]$Port,
    [Parameter(Mandatory)][string]$Root,
    [Parameter(Mandatory)][string]$StateDir,
    [Parameter(Mandatory)][string]$Token
)
$ErrorActionPreference = 'Stop'

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://localhost:$Port/")
try { $listener.Start() } catch { exit 2 }
[System.IO.File]::WriteAllText((Join-Path $StateDir 'ready'), "$Port")

function Get-Sha {
    param([string]$Path)
    (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

function Send-Bytes {
    param($Res, [int]$Code, [string]$Type, [byte[]]$Body)
    $Res.StatusCode = $Code
    $Res.ContentType = $Type
    $Res.ContentLength64 = $Body.Length
    $Res.OutputStream.Write($Body, 0, $Body.Length)
    $Res.Close()
}

function Send-Text {
    param($Res, [int]$Code, [string]$Type, [string]$Text)
    Send-Bytes $Res $Code $Type ([System.Text.Encoding]::UTF8.GetBytes($Text))
}

while ($listener.IsListening) {
    try { $ctx = $listener.GetContext() } catch { break }
    $res = $ctx.Response
    try {
        $modeFile = Join-Path $StateDir 'mode.txt'
        $mode = 'normal'
        if (Test-Path -LiteralPath $modeFile) { $mode = (Get-Content -LiteralPath $modeFile -Raw).Trim() }
        $modeArg = ''
        if ($mode -match '^([a-z-]+):(.*)$') { $mode = $Matches[1]; $modeArg = $Matches[2] }
        $q = $ctx.Request.QueryString
        $authHdr = $ctx.Request.Headers['Authorization']
        $xHdr = $ctx.Request.Headers['X-TaskMind-Backup-Token']
        $authState = if ($null -eq $authHdr) { 'missing' } elseif ($authHdr -ceq "Bearer $Token") { 'ok' } else { 'wrong' }
        $xState = if ($null -eq $xHdr) { 'missing' } elseif ($xHdr -ceq $Token) { 'ok' } else { 'wrong' }
        [System.IO.File]::AppendAllText((Join-Path $StateDir 'headers.log'), "path=$($ctx.Request.Url.AbsolutePath) auth=$authState x=$xState`n")
        if ($q['quit'] -eq '1' -and $authState -eq 'ok') { Send-Text $res 200 'text/plain' 'bye'; break }
        if ($ctx.Request.Url.AbsolutePath -cne '/TaskMind/backup.php') { Send-Text $res 404 'text/plain' ''; continue }
        # The rate limit comes before the token, as on the server: a 429 can stand in for a 401.
        $limited = $false
        if ($mode -eq 'ratelimit') { $limited = $true }
        if ($mode -eq 'ratelimit-once') {
            $flag = Join-Path $StateDir 'limited-once'
            if (-not (Test-Path -LiteralPath $flag)) { [System.IO.File]::WriteAllText($flag, '1'); $limited = $true }
        }
        if ($mode -eq 'ratelimit-download' -and $q['list'] -ne '1') { $limited = $true }
        if ($limited) {
            if ($modeArg -ne 'none') { $res.Headers.Add('Retry-After', $modeArg) }
            Send-Text $res 429 'text/plain' ''
            continue
        }
        $admitted = ($authState -eq 'ok' -and $mode -ne 'header-only') -or ($xState -eq 'ok' -and $mode -ne 'auth-only')
        if (-not $admitted) { Send-Text $res 401 'text/plain' ''; continue }
        if ($mode -eq 'fail-once') {
            $flag = Join-Path $StateDir 'failed-once'
            if (-not (Test-Path -LiteralPath $flag)) { [System.IO.File]::WriteAllText($flag, '1'); Send-Text $res 503 'text/plain' 'busy'; continue }
        }
        $files = @(Get-ChildItem -LiteralPath $Root -File -Filter '*.zip' | Sort-Object Name -Descending)
        if ($q['list'] -eq '1') {
            if ($mode -eq 'badjson') { Send-Text $res 200 'application/json' '{"backups":[{"name":'; continue }
            $items = New-Object System.Collections.ArrayList
            foreach ($f in $files) {
                $sha = Get-Sha $f.FullName
                if ($mode -eq 'wrong-list-sha' -and $items.Count -eq 0) { $sha = ('0' * 64) }
                $created = $f.LastWriteTimeUtc.ToString('yyyy-MM-ddTHH:mm:ssZ')
                [void]$items.Add(('{{"name":"{0}","bytes":{1},"sha256":"{2}","created":"{3}"}}' -f $f.Name, $f.Length, $sha, $created))
            }
            if ($mode -eq 'badnames') {
                $z = '"bytes":10,"sha256":"' + ('a' * 64) + '","created":"2026-12-18T00:00:00Z"'
                foreach ($bad in '../taskmind-backup-2026-12-18.zip', 'taskmind-backup-2026-12-1.zip', 'C:\\Windows\\taskmind-backup-2026-12-18.zip', 'TASKMIND-BACKUP-2026-12-18.ZIP', 'taskmind-backup-2026-12-18.zip.exe') {
                    [void]$items.Add('{"name":"' + $bad + '",' + $z + '}')
                }
            }
            Send-Text $res 200 'application/json; charset=utf-8' ('{"backups":[' + ($items -join ',') + "]}`n")
            continue
        }
        $name = $q['name']
        if ($name -eq 'latest' -and $files.Count -gt 0) { $name = $files[0].Name }
        $file = $files | Where-Object { $_.Name -ceq $name } | Select-Object -First 1
        if ($null -eq $name -or $name -cnotmatch '^taskmind-backup-\d{4}-\d{2}-\d{2}\.zip$' -or $null -eq $file) { Send-Text $res 404 'text/plain' ''; continue }
        $bytes = [System.IO.File]::ReadAllBytes($file.FullName)
        $sha = Get-Sha $file.FullName
        if ($mode -eq 'wrong-header-sha') { $sha = ('f' * 64) }
        $res.Headers.Add('X-Backup-Sha256', $sha)
        if ($mode -eq 'partial') {
            $res.StatusCode = 200
            $res.ContentType = 'application/zip'
            $res.ContentLength64 = $bytes.Length
            $half = [int]($bytes.Length / 2)
            $res.OutputStream.Write($bytes, 0, $half)
            $res.OutputStream.Flush()
            $res.Abort()
            continue
        }
        if ($mode -eq 'wrong-body') {
            # List, header and length all describe the real file; one byte of the body differs.
            $bytes[[int]($bytes.Length / 2)] = $bytes[[int]($bytes.Length / 2)] -bxor 0xff
        }
        if ($mode -eq 'short-length') {
            # Content-Length agrees with the list, but the body is one byte short and then the connection closes.
            $res.StatusCode = 200
            $res.ContentType = 'application/zip'
            $res.ContentLength64 = $bytes.Length
            $res.OutputStream.Write($bytes, 0, $bytes.Length - 1)
            $res.Abort()
            continue
        }
        Send-Bytes $res 200 'application/zip' $bytes
    } catch {
        try { $res.Abort() } catch { }
    }
}
$listener.Stop()
$listener.Close()
