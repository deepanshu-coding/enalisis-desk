# Daily PostgreSQL backup with 30-day retention. Reads DATABASE_URL from ..\.env. Copy the backups folder off-machine regularly.
$app = (Resolve-Path "$PSScriptRoot\..").Path
$line = (Get-Content "$app\.env" | Where-Object { $_ -match '^DATABASE_URL=' }) -replace '^DATABASE_URL=',''
if (-not $line) { throw 'DATABASE_URL missing' }
$dir = "$app\backups"; New-Item -ItemType Directory -Force $dir | Out-Null
$file = Join-Path $dir ("enalisis_{0:yyyyMMdd_HHmm}.dump" -f (Get-Date))
& pg_dump --format=custom --file=$file $line
if ($LASTEXITCODE -ne 0) { Add-Content "$app\logs\backup.log" "$(Get-Date -Format s) BACKUP FAILED"; exit 1 }
Add-Content "$app\logs\backup.log" "$(Get-Date -Format s) ok $file"
Get-ChildItem $dir -Filter *.dump | Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-30) } | Remove-Item -Force
# Restore:  pg_restore --clean --if-exists -d "<DATABASE_URL>" backups\enalisis_YYYYMMDD_HHMM.dump
