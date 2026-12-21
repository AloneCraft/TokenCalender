# Optional Antigravity CLI statusLine command. Never record stdin or chat data.
$ErrorActionPreference = 'Stop'
$payload = [Console]::In.ReadToEnd() | ConvertFrom-Json
if ($null -eq $payload.quota) { exit 0 }
$quota = @{}
foreach ($item in $payload.quota.PSObject.Properties) {
    if ($item.Name -notmatch '^gemini-[a-z0-9-]+$' -or $item.Value.disabled -or $null -eq $item.Value.remaining_fraction) { continue }
    $quota[$item.Name] = @{
        remaining_fraction = $item.Value.remaining_fraction
        reset_time = $item.Value.reset_time
        reset_in_seconds = $item.Value.reset_in_seconds
    }
}
if ($quota.Count -eq 0) { exit 0 }
$folder = Join-Path $HOME '.gemini/antigravity-cli/token-calendar'
[void][IO.Directory]::CreateDirectory($folder)
$line = @{ ts = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); quota = $quota } | ConvertTo-Json -Compress -Depth 4
[IO.File]::AppendAllText((Join-Path $folder 'quota.jsonl'), $line + [Environment]::NewLine)
