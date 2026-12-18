<#
  Tests for the TaskMind PC backup pull. Run:
    powershell -NoProfile -ExecutionPolicy Bypass -File TaskMind\tools\pc-backup-pull\tests\Run-Tests.ps1
  Uses a temp dir under $env:TEMP, a fake token and a local fake server (FakeBackupServer.ps1); never the real
  backup folder, the real token file or the real task name. Exits 0 only when every check passes.
#>
[CmdletBinding()]
param([switch]$SkipScheduledTask)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

$here = $PSScriptRoot
$tool = Split-Path -Parent $here
$puller = Join-Path $tool 'Invoke-TaskMindBackupPull.ps1'
$setToken = Join-Path $tool 'Set-BackupToken.ps1'
$register = Join-Path $tool 'Register-TaskMindBackupTask.ps1'
$unregister = Join-Path $tool 'Unregister-TaskMindBackupTask.ps1'
$psExe = Join-Path $PSHOME 'powershell.exe'

$script:Pass = 0
$script:Fail = 0
$script:AllOutput = New-Object System.Collections.Generic.List[string]

function Assert-True {
    param([bool]$Condition, [string]$Name, [string]$Detail = '')
    if ($Condition) { $script:Pass++; Write-Host "PASS $Name" }
    else { $script:Fail++; Write-Host "FAIL $Name $Detail" -ForegroundColor Red }
}

function Invoke-Script {
    param([string]$Path, [string[]]$Arguments)
    $argv = @('-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', $Path) + $Arguments
    $ErrorActionPreference = 'Continue'   # native stderr arrives as error records under 2>&1
    $out =& $psExe @argv 2>&1 | ForEach-Object { "$_" }
    $code = $LASTEXITCODE
    $text = ($out -join "`n")
    $script:AllOutput.Add($text)
    return [pscustomobject]@{ Code = $code; Text = $text }
}

function ConvertTo-JsonText {
    param([string]$Text)
    '"' + $Text.Replace('\', '\\').Replace('"', '\"') + '"'
}

function New-TestBackup {
    # A backup like the server's: the data dir's files, the interim board's under interim/ (no folder entry), MANIFEST.json.
    param([string]$Dir, [string]$Date, [ValidateSet('good', 'corrupt', 'manifest-sha', 'manifest-v2', 'manifest-missing-file', 'no-manifest', 'manifest-name', 'manifest-duplicate', 'zip-extra', 'zip-unsafe')][string]$Kind = 'good', [int]$Seed = 1, [string]$BadName = '')
    Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
    $path = Join-Path $Dir "taskmind-backup-$Date.zip"
    if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path -Force }
    $rng = New-Object System.Random ($Seed + [int]($Date -replace '-', '') % 100000)
    if ($Kind -eq 'corrupt') {
        $junk = New-Object byte[] 3000; $rng.NextBytes($junk)
        [System.IO.File]::WriteAllBytes($path, $junk)
        return $path
    }
    $enc = New-Object byte[] 4096; $rng.NextBytes($enc)
    $key = New-Object byte[] 32; $rng.NextBytes($key)
    $ver = [System.Text.Encoding]::ASCII.GetBytes("1`n")
    $shared = [System.Text.Encoding]::ASCII.GetBytes('ENC1:shared-' + $Seed + '-' + $Date)
    $me = [System.Text.Encoding]::ASCII.GetBytes('ENC1:me-alex-' + $Seed + '-' + $Date)
    $content = [ordered]@{ 'workspace.enc' = $enc; '.key' = $key; 'workspace.version' = $ver; 'interim/taskmind-me-alex.json' = $me; 'interim/taskmind-shared.json' = $shared }
    if ($Kind -eq 'zip-unsafe') { $content['../evil.txt'] = $ver }
    $sha = [System.Security.Cryptography.SHA256]::Create()
    $list = @()
    foreach ($k in $content.Keys) {
        $h = ([BitConverter]::ToString($sha.ComputeHash($content[$k])) -replace '-', '').ToLowerInvariant()
        if ($Kind -eq 'manifest-sha' -and $k -eq '.key') { $h = ('1' * 64) }
        $list += '{"name":' + (ConvertTo-JsonText $k) + ',"bytes":' + $content[$k].Length + ',"sha256":"' + $h + '"}'
        if ($Kind -eq 'manifest-duplicate' -and $k -eq '.key') { $list += $list[-1] }
    }
    if ($Kind -eq 'manifest-missing-file') { $list += '{"name":"attempts.enc","bytes":5,"sha256":"' + ('2' * 64) + '"}' }
    if ($Kind -eq 'manifest-name') { $list += '{"name":' + (ConvertTo-JsonText $BadName) + ',"bytes":5,"sha256":"' + ('3' * 64) + '"}' }
    $version = 1; if ($Kind -eq 'manifest-v2') { $version = 2 }
    $manifest = '{"version":' + $version + ',"created":"' + $Date + 'T03:00:00Z","app_version":"1.4.0","files":[' + ($list -join ',') + ']}'
    $fs = [System.IO.File]::Open($path, [System.IO.FileMode]::CreateNew)
    try {
        $zip = New-Object System.IO.Compression.ZipArchive($fs, [System.IO.Compression.ZipArchiveMode]::Create)
        try {
            foreach ($k in $content.Keys) {
                $s = $zip.CreateEntry($k).Open(); $s.Write($content[$k], 0, $content[$k].Length); $s.Dispose()
            }
            if ($Kind -eq 'zip-extra') { $s = $zip.CreateEntry('extra.txt').Open(); $s.Write($ver, 0, $ver.Length); $s.Dispose() }
            if ($Kind -ne 'no-manifest') {
                $mb = [System.Text.Encoding]::UTF8.GetBytes($manifest)
                $s = $zip.CreateEntry('MANIFEST.json').Open(); $s.Write($mb, 0, $mb.Length); $s.Dispose()
            }
        } finally { $zip.Dispose() }
    } finally { $fs.Dispose() }
    return $path
}

function Get-Sha {
    param([string]$Path)
    (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

function Set-Mode {
    param([string]$Mode)
    [System.IO.File]::WriteAllText((Join-Path $script:State 'mode.txt'), $Mode)
}

function Get-Backups {
    param([string]$Dir)
    @(Get-ChildItem -LiteralPath $Dir -File | Where-Object { $_.Name -cmatch '^taskmind-backup-\d{4}-\d{2}-\d{2}\.zip$' } | Sort-Object Name)
}

function Get-Partials {
    param([string]$Dir)
    @(Get-ChildItem -LiteralPath $Dir -File -Force | Where-Object { $_.Name -like '*.partial' })
}

function Clear-Dir {
    param([string]$Dir)
    if (Test-Path -LiteralPath $Dir) { Remove-Item -LiteralPath $Dir -Recurse -Force }
    New-Item -ItemType Directory -Path $Dir | Out-Null
}

$tmp = Join-Path $env:TEMP ('tmbp-test-' + [guid]::NewGuid().ToString('N'))
$server = $null
$testTask = $null
$token = 'fake-test-token-' + [guid]::NewGuid().ToString('N')
try {
    New-Item -ItemType Directory -Path $tmp | Out-Null
    $root = Join-Path $tmp 'server'; New-Item -ItemType Directory -Path $root | Out-Null
    $script:State = Join-Path $tmp 'state'; New-Item -ItemType Directory -Path $script:State | Out-Null
    $dest = Join-Path $tmp 'backups'
    $tokenFile = Join-Path $tmp 'token\token.dat'
    $badTokenFile = Join-Path $tmp 'badtoken\token.dat'

    # --- Set-BackupToken round trip ---
    $sec = ConvertTo-SecureString -String $token -AsPlainText -Force
    $r = & $setToken -Path $tokenFile -Token $sec
    Assert-True ($LASTEXITCODE -eq 0) 'Set-BackupToken stores a token' "$r"
    $stored = Get-Content -LiteralPath $tokenFile -Raw
    Assert-True ($stored -notmatch [regex]::Escape($token)) 'token file does not hold the token in clear'
    $back = ConvertTo-SecureString -String $stored.Trim()
    $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($back))
    Assert-True ($plain -ceq $token) 'token file reads back (DPAPI, this user)'
    $r = & $setToken -Path (Join-Path $tmp 'short\token.dat') -Token (ConvertTo-SecureString -String 'short' -AsPlainText -Force) 2>$null
    Assert-True ($LASTEXITCODE -ne 0 -and -not (Test-Path (Join-Path $tmp 'short\token.dat'))) 'Set-BackupToken refuses a too-short token'
    $r = & $setToken -Path $badTokenFile -Token (ConvertTo-SecureString -String ('wrong-token-' + [guid]::NewGuid().ToString('N')) -AsPlainText -Force)
    Assert-True ($LASTEXITCODE -eq 0) 'Set-BackupToken stores a second (wrong) token'

    # --- start the fake server ---
    $port = 0
    for ($try = 0; $try -lt 10 -and -not $port; $try++) {
        $p = Get-Random -Minimum 20000 -Maximum 60000
        $readyFile = Join-Path $script:State 'ready'
        if (Test-Path $readyFile) { Remove-Item -LiteralPath $readyFile -Force }
        $server = Start-Process -FilePath $psExe -WindowStyle Hidden -PassThru -ArgumentList @('-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ('"{0}"' -f (Join-Path $here 'FakeBackupServer.ps1')), '-Port', $p, '-Root', ('"{0}"' -f $root), '-StateDir', ('"{0}"' -f $script:State), '-Token', $token)
        $deadline = (Get-Date).AddSeconds(20)
        while ((Get-Date) -lt $deadline -and -not (Test-Path $readyFile) -and -not $server.HasExited) { Start-Sleep -Milliseconds 100 }
        if (Test-Path $readyFile) { $port = $p } else { if (-not $server.HasExited) { $server.Kill() }; $server = $null }
    }
    if (-not $port) { throw 'the fake server did not start' }
    $url = "http://localhost:$port/TaskMind/backup.php"
    $headersLog = Join-Path $script:State 'headers.log'
    $common = @('-BaseUrl', $url, '-Destination', $dest, '-TokenPath', $tokenFile, '-TimeoutSeconds', '15')

    # --- argument and token checks (no server needed) ---
    $r = Invoke-Script $puller @('-BaseUrl', 'http://example.com/taskmind/backup.php', '-Destination', $dest, '-TokenPath', $tokenFile)
    Assert-True ($r.Code -eq 1 -and $r.Text -match 'must be https') 'plain http to a remote host is refused' $r.Text
    $r = Invoke-Script $puller @('-BaseUrl', $url, '-Destination', $dest, '-TokenPath', (Join-Path $tmp 'none\token.dat'))
    Assert-True ($r.Code -eq 1 -and $r.Text -match 'no token') 'missing token file fails clearly' $r.Text

    # --- success: several fresh downloads ---
    foreach ($d in '2026-12-15', '2026-12-16', '2026-12-17') { $null = New-TestBackup $root $d }
    Clear-Dir $dest
    $stale = Join-Path $dest ('taskmind-backup-2026-12-01.zip.' + [guid]::NewGuid().ToString('N') + '.partial')
    [System.IO.File]::WriteAllText($stale, 'left by a killed run')
    $bigLog = Join-Path $dest 'pull.log'
    [System.IO.File]::WriteAllText($bigLog, ('x' * 1100000))
    Set-Mode 'normal'
    $r = Invoke-Script $puller $common
    Assert-True ($r.Code -eq 0 -and $r.Text -match '3 new') 'fresh pull downloads all three' $r.Text
    $got = @(Get-Backups $dest)
    Assert-True ($got.Count -eq 3) 'three backups in the folder' "$($got.Count)"
    $same = $true
    foreach ($f in $got) { if ((Get-Sha $f.FullName) -ne (Get-Sha (Join-Path $root $f.Name))) { $same = $false } }
    Assert-True $same 'downloaded files equal the server files'
    Assert-True (@(Get-Partials $dest).Count -eq 0) 'no partial files left (stale one cleaned)'
    Assert-True ((Test-Path "$bigLog.1") -and (Get-Item $bigLog).Length -lt 100000) 'log rotated at 1 MB'
    Assert-True ((Get-Content -LiteralPath $bigLog -Raw) -match '5 files verified') 'interim/ entries verified with the rest (5 files)'
    $hl = @(Get-Content -LiteralPath $headersLog)
    Assert-True ($hl.Count -ge 4 -and @($hl | Where-Object { $_ -cne 'path=/TaskMind/backup.php auth=ok x=ok' }).Count -eq 0) 'every request sends the token as Authorization and X-TaskMind-Backup-Token at /TaskMind/backup.php' ($hl -join ' | ')

    # --- nothing new ---
    $before = @{}; foreach ($f in $got) { $before[$f.Name] = $f.LastWriteTimeUtc }
    $r = Invoke-Script $puller $common
    Assert-True ($r.Code -eq 0 -and $r.Text -match '0 new, 3 already here') 'second run downloads nothing' $r.Text
    $unchanged = $true
    foreach ($f in (Get-Backups $dest)) { if ($before[$f.Name] -ne $f.LastWriteTimeUtc) { $unchanged = $false } }
    Assert-True $unchanged 'existing backups untouched'

    # --- the server accepts either header: a server that reads only one of them still works ---
    foreach ($m in 'auth-only', 'header-only') {
        Set-Mode $m
        $r = Invoke-Script $puller $common
        Assert-True ($r.Code -eq 0 -and $r.Text -match '0 new, 3 already here') "server reading only one token header ($m): exit 0" $r.Text
    }
    Set-Mode 'normal'
    $r = Invoke-Script $puller @('-BaseUrl', ($url -replace '/TaskMind/', '/taskmind/'), '-Destination', $dest, '-TokenPath', $tokenFile, '-TimeoutSeconds', '15')
    Assert-True ($r.Code -eq 1 -and $r.Text -match 'HTTP 404') 'the old lower-case /taskmind/ path is not the door' $r.Text

    # --- a same-day backup remade on the server replaces the local copy ---
    $null = New-TestBackup $root '2026-12-17' -Seed 7
    $r = Invoke-Script $puller $common
    Assert-True ($r.Code -eq 0 -and $r.Text -match '1 new') 'remade backup is pulled again' $r.Text
    Assert-True ((Get-Sha (Join-Path $dest 'taskmind-backup-2026-12-17.zip')) -eq (Get-Sha (Join-Path $root 'taskmind-backup-2026-12-17.zip'))) 'remade backup replaced the old copy'

    # --- 401 ---
    $null = New-TestBackup $root '2026-12-18'
    $r = Invoke-Script $puller @('-BaseUrl', $url, '-Destination', $dest, '-TokenPath', $badTokenFile, '-RetryCount', '3', '-RetryDelaySeconds', '30')
    Assert-True ($r.Code -eq 1 -and $r.Text -match '401') 'wrong token: exit 1 with 401 (and no retry wait)' $r.Text
    Assert-True (-not (Test-Path (Join-Path $dest 'taskmind-backup-2026-12-18.zip'))) 'wrong token saves nothing'

    # --- 429: retryable; a long Retry-After ends the run (exit 1, "will retry"), prunes nothing even with -Keep 1 ---
    $rlCases = @(
        @{ Mode = 'ratelimit:600'; Expect = 'HTTP 429, Retry-After 600 s'; Name = '429 on the list, long Retry-After' },
        @{ Mode = 'ratelimit:none'; Expect = 'HTTP 429, no Retry-After'; Name = '429 without Retry-After' },
        @{ Mode = 'ratelimit-download:600'; Expect = 'HTTP 429, Retry-After 600 s'; Name = '429 on the download' }
    )
    foreach ($c in $rlCases) {
        Set-Mode $c.Mode
        $r = Invoke-Script $puller ($common + @('-MaxRetryAfterSeconds', '5', '-Keep', '1'))
        Assert-True ($r.Code -eq 1 -and $r.Text -match [regex]::Escape($c.Expect) -and $r.Text -match 'rate limited' -and $r.Text -match 'will retry on the next scheduled run') "$($c.Name): exit 1, rate limited, will retry" $r.Text
        Assert-True (@(Get-Backups $dest).Count -eq 3 -and @(Get-Partials $dest).Count -eq 0 -and -not (Test-Path (Join-Path $dest 'taskmind-backup-2026-12-18.zip'))) "$($c.Name): nothing pruned, saved or left partial"
    }
    Set-Mode 'normal'

    # --- server failures, each leaves no partial and no new file ---
    $cases = @(
        @{ Mode = 'wrong-list-sha'; Expect = 'X-Backup-Sha256 differs'; Name = 'list sha256 differs from the header' },
        @{ Mode = 'wrong-header-sha'; Expect = 'X-Backup-Sha256 differs'; Name = 'header sha256 differs from the list' },
        @{ Mode = 'wrong-body'; Expect = 'sha256 of the download does not match'; Name = 'body differs from list and header sha256' },
        @{ Mode = 'partial'; Expect = 'cut short'; Name = 'connection cut half way' },
        @{ Mode = 'short-length'; Expect = 'cut short'; Name = 'body one byte short of Content-Length' },
        @{ Mode = 'badjson'; Expect = 'not valid JSON'; Name = 'bad JSON list' }
    )
    foreach ($c in $cases) {
        Set-Mode $c.Mode
        $r = Invoke-Script $puller $common
        Assert-True ($r.Code -eq 1 -and $r.Text -match [regex]::Escape($c.Expect)) "$($c.Name): exit 1" $r.Text
        Assert-True (@(Get-Partials $dest).Count -eq 0 -and -not (Test-Path (Join-Path $dest 'taskmind-backup-2026-12-18.zip'))) "$($c.Name): nothing saved, no partial"
        Assert-True (@(Get-Backups $dest).Count -eq 3) "$($c.Name): earlier backups kept"
    }
    Set-Mode 'normal'

    # --- corrupt zip and MANIFEST problems (the list and header agree with the bad file) ---
    $zipCases = @(
        @{ Kind = 'corrupt'; Expect = 'not a readable zip' },
        @{ Kind = 'manifest-sha'; Expect = 'does not match its sha256 in MANIFEST.json' },
        @{ Kind = 'manifest-v2'; Expect = 'not version 1' },
        @{ Kind = 'manifest-missing-file'; Expect = 'the zip lacks it' },
        @{ Kind = 'no-manifest'; Expect = 'MANIFEST.json missing' },
        @{ Kind = 'manifest-duplicate'; Expect = "MANIFEST.json lists '.key' twice" },
        @{ Kind = 'zip-extra'; Expect = 'which MANIFEST.json does not list' },
        @{ Kind = 'zip-unsafe'; Expect = "the zip holds an unsafe name '../evil.txt'" }
    )
    # Unsafe names in MANIFEST.json: absolute, parent, backslash, drive, a deeper or other folder, empty, the manifest itself.
    foreach ($bad in '/etc/passwd', '../workspace.enc', 'interim/../.key', 'interim\taskmind-shared.json', 'C:x.json', 'interim/sub/taskmind.json', 'interim/', '..', 'MANIFEST.json') {
        $zipCases += @{ Kind = 'manifest-name'; BadName = $bad; Expect = 'MANIFEST.json lists an unsafe name' }
    }
    foreach ($c in $zipCases) {
        $badName = ''; if ($c.ContainsKey('BadName')) { $badName = $c.BadName }
        $null = New-TestBackup $root '2026-12-18' -Kind $c.Kind -BadName $badName
        $r = Invoke-Script $puller $common
        $label = $c.Kind; if ($badName) { $label += " '$badName'" }
        Assert-True ($r.Code -eq 1 -and $r.Text -match [regex]::Escape($c.Expect)) "zip ${label}: exit 1" $r.Text
        Assert-True (@(Get-Partials $dest).Count -eq 0 -and -not (Test-Path (Join-Path $dest 'taskmind-backup-2026-12-18.zip'))) "zip ${label}: nothing saved"
    }
    $null = New-TestBackup $root '2026-12-18'

    # --- bad names from the server are rejected; good ones still arrive; nothing written outside the folder ---
    Set-Mode 'badnames'
    $r = Invoke-Script $puller $common
    Assert-True ($r.Code -eq 1 -and $r.Text -match 'rejected server name') 'bad server names fail the run' $r.Text
    Assert-True (Test-Path (Join-Path $dest 'taskmind-backup-2026-12-18.zip')) 'valid entries still downloaded beside bad names'
    Assert-True (-not (Test-Path (Join-Path $tmp 'taskmind-backup-2026-12-18.zip'))) 'no file written outside the backup folder'
    $odd = @(Get-ChildItem -LiteralPath $dest -File | Where-Object { $_.Name -notmatch '^taskmind-backup-\d{4}-\d{2}-\d{2}\.zip$' -and $_.Name -notlike 'pull.log*' })
    Assert-True ($odd.Count -eq 0) 'no oddly named file in the backup folder' (($odd | ForEach-Object Name) -join ',')
    Set-Mode 'normal'

    # --- 429 with a short Retry-After: the run waits it out and succeeds ---
    Set-Mode 'ratelimit-once:2'
    $sw = [Diagnostics.Stopwatch]::StartNew()
    $r = Invoke-Script $puller ($common + @('-MaxRetryAfterSeconds', '10'))
    $sw.Stop()
    Assert-True ($r.Code -eq 0 -and $r.Text -match '0 new, 4 already here' -and $sw.Elapsed.TotalSeconds -ge 2) '429 with a short Retry-After: waited, then exit 0' "$($r.Text) ($([int]$sw.Elapsed.TotalSeconds) s)"
    Assert-True ((Get-Content -LiteralPath (Join-Path $dest 'pull.log') -Raw) -match 'HTTP 429, Retry-After 2 s\) for the list; waiting 2 s') 'the wait is logged'
    Set-Mode 'normal'

    # --- server down ---
    $dead = "http://localhost:$(Get-Random -Minimum 1025 -Maximum 1999)/TaskMind/backup.php"
    $r = Invoke-Script $puller @('-BaseUrl', $dead, '-Destination', $dest, '-TokenPath', $tokenFile, '-TimeoutSeconds', '5')
    Assert-True ($r.Code -eq 1 -and $r.Text -match 'cannot reach the server') 'server down: exit 1' $r.Text

    # --- retry: 503 once, then fine ---
    Set-Mode 'fail-once'
    $r = Invoke-Script $puller $common
    Assert-True ($r.Code -eq 1 -and $r.Text -match 'HTTP 503') 'server error without retries: exit 1' $r.Text
    Remove-Item -LiteralPath (Join-Path $script:State 'failed-once') -Force
    $r = Invoke-Script $puller ($common + @('-RetryCount', '2', '-RetryDelaySeconds', '1'))
    Assert-True ($r.Code -eq 0) 'server error then success with a retry: exit 0' $r.Text
    Set-Mode 'normal'

    # --- retention: a failed pull deletes nothing; a good one keeps the newest 60 and leaves other files alone ---
    $start = [datetime]'2026-08-01'
    for ($i = 0; $i -lt 62; $i++) { [System.IO.File]::WriteAllText((Join-Path $dest ('taskmind-backup-{0}.zip' -f $start.AddDays($i).ToString('yyyy-MM-dd'))), 'old') }
    foreach ($keepName in 'notes.txt', 'taskmind-backup-2026-01-01.zip.bak', 'Taskmind-Backup-2026-01-01.zip', 'taskmind-backup-2026-01-01.zip.copy') {
        [System.IO.File]::WriteAllText((Join-Path $dest $keepName), 'not a backup')
    }
    $n = @(Get-Backups $dest).Count
    Set-Mode 'badjson'
    $r = Invoke-Script $puller $common
    Assert-True ($r.Code -eq 1 -and @(Get-Backups $dest).Count -eq $n) 'failed pull prunes nothing' "$n vs $(@(Get-Backups $dest).Count)"
    Set-Mode 'normal'
    $r = Invoke-Script $puller $common
    $left = @(Get-Backups $dest)
    Assert-True ($r.Code -eq 0 -and $left.Count -eq 60) 'good pull keeps 60 backups' "$($left.Count) $($r.Text)"
    Assert-True ($left[-1].Name -eq 'taskmind-backup-2026-12-18.zip' -and $left[0].Name -eq 'taskmind-backup-2026-08-07.zip') 'the newest 60 are the ones kept' "$($left[0].Name)..$($left[-1].Name)"
    $kept = $true
    foreach ($keepName in 'notes.txt', 'taskmind-backup-2026-01-01.zip.bak', 'Taskmind-Backup-2026-01-01.zip', 'taskmind-backup-2026-01-01.zip.copy') { if (-not (Test-Path -LiteralPath (Join-Path $dest $keepName))) { $kept = $false } }
    Assert-True $kept 'files outside the name pattern are never pruned'

    # --- the token never appears in the logs or the output ---
    $logText = (Get-ChildItem -LiteralPath $dest -File -Filter 'pull.log*' | ForEach-Object { Get-Content -LiteralPath $_.FullName -Raw }) -join "`n"
    Assert-True ($logText.Length -gt 0 -and $logText -notmatch 'fake-test-token' -and $logText -notmatch 'wrong-token') 'token never in pull.log'
    Assert-True (-not (($script:AllOutput -join "`n") -match 'fake-test-token|wrong-token')) 'token never in the script output'

    # --- scheduled task under a test-only name, pointing at a harmless script ---
    if (-not $SkipScheduledTask) {
        $harmless = Join-Path $tmp 'harmless.ps1'
        [System.IO.File]::WriteAllText($harmless, "exit 0`n")
        $testTask = 'TaskMindBackupPull-TEST-' + (Get-Random -Minimum 100000 -Maximum 999999)
        $r = Invoke-Script $register @('-TaskName', $testTask, '-ScriptPath', $harmless, '-Destination', (Join-Path $tmp 'taskdest'), '-BaseUrl', 'http://localhost:1/x.php', '-At', '03:17')
        Assert-True ($r.Code -eq 0) 'Register-TaskMindBackupTask registers a test task' $r.Text
        $t = Get-ScheduledTask -TaskName $testTask -ErrorAction SilentlyContinue
        if ($t) { $null = Disable-ScheduledTask -TaskName $testTask }
        Assert-True ($null -ne $t) 'test task exists'
        if ($t) {
            $types = @($t.Triggers | ForEach-Object { $_.CimClass.CimClassName })
            Assert-True ($types.Count -eq 3 -and $types -contains 'MSFT_TaskDailyTrigger' -and $types -contains 'MSFT_TaskLogonTrigger' -and $types -contains 'MSFT_TaskEventTrigger') 'daily, logon and wake triggers' ($types -join ',')
            $ev = $t.Triggers | Where-Object { $_.CimClass.CimClassName -eq 'MSFT_TaskEventTrigger' }
            Assert-True ($ev.Subscription -match 'Microsoft-Windows-Power-Troubleshooter' -and $ev.Subscription -match 'EventID=1' -and $ev.Subscription -match 'Path="System"') 'wake trigger watches Power-Troubleshooter event 1'
            $lg = $t.Triggers | Where-Object { $_.CimClass.CimClassName -eq 'MSFT_TaskLogonTrigger' }
            Assert-True ($lg.UserId -match [regex]::Escape($env:USERNAME)) 'logon trigger is for this user only' "$($lg.UserId)"
            $dl = $t.Triggers | Where-Object { $_.CimClass.CimClassName -eq 'MSFT_TaskDailyTrigger' }
            Assert-True ($dl.StartBoundary -match 'T03:17:00') 'daily trigger at the given time' "$($dl.StartBoundary)"
            Assert-True ($t.Settings.StartWhenAvailable -eq $true) 'missed runs start when available'
            Assert-True ($t.Settings.RestartCount -eq 6 -and $t.Settings.RestartInterval -eq 'PT30M') 'restart every 30 minutes up to 6 times' "$($t.Settings.RestartCount) $($t.Settings.RestartInterval)"
            Assert-True ($t.Settings.MultipleInstances -eq 'IgnoreNew') 'one run at a time'
            Assert-True ("$($t.Principal.LogonType)" -eq 'Interactive' -and "$($t.Principal.RunLevel)" -eq 'Limited') 'runs only when logged on, least privilege' "$($t.Principal.LogonType) $($t.Principal.RunLevel)"
            $a = $t.Actions[0]
            Assert-True ($a.Execute -match 'powershell\.exe$' -and $a.Arguments -match '-WindowStyle Hidden' -and $a.Arguments -match '-NoProfile' -and $a.Arguments -match [regex]::Escape("-File `"$harmless`"")) 'hidden powershell running the given script' $a.Arguments
            Assert-True ($a.Arguments -match '-RetryCount 6 -RetryDelaySeconds 1800') 'puller retries every 30 minutes up to 6 times' $a.Arguments
            Assert-True ($a.Arguments -notmatch 'fake-test-token|wrong-token') 'task arguments carry no token'
        }
        $r = Invoke-Script $unregister @('-TaskName', $testTask)
        Assert-True ($r.Code -eq 0) 'Unregister-TaskMindBackupTask succeeds' $r.Text
        Assert-True ($null -eq (Get-ScheduledTask -TaskName $testTask -ErrorAction SilentlyContinue)) 'test task is gone'
        $testTask = $null
    }
} catch {
    $script:Fail++
    Write-Host "FAIL harness error: $($_.Exception.Message) at line $($_.InvocationInfo.ScriptLineNumber)" -ForegroundColor Red
} finally {
    if ($testTask) { try { Unregister-ScheduledTask -TaskName $testTask -Confirm:$false -ErrorAction Stop } catch { } }
    if ($server -and -not $server.HasExited) { try { $server.Kill(); $server.WaitForExit(5000) | Out-Null } catch { } }
    if (Test-Path -LiteralPath $tmp) {
        for ($i = 0; $i -lt 10 -and (Test-Path -LiteralPath $tmp); $i++) {
            try { Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction Stop } catch { Start-Sleep -Milliseconds 300 }
        }
    }
}

Write-Host ''
Write-Host "passed $($script:Pass), failed $($script:Fail)"
if ($script:Fail -eq 0) { exit 0 } else { exit 1 }
