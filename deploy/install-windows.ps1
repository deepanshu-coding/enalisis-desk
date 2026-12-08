#Requires -RunAsAdministrator
<#
 Installs Enalisis Desk Dashboard as always-on Windows services.
 Prerequisites (install once): Node.js 20+ LTS, PostgreSQL 16 (with pg_dump on PATH), Nginx for Windows in C:\nginx, NSSM (nssm.cc) on PATH.
 Usage:  powershell -ExecutionPolicy Bypass -File deploy\install-windows.ps1
#>
$ErrorActionPreference = 'Stop'
$app = (Resolve-Path "$PSScriptRoot\..").Path
if (-not (Test-Path "$app\.env")) { throw "Create $app\.env from .env.example first." }
foreach ($t in 'node','npm','nssm') { if (-not (Get-Command $t -ErrorAction SilentlyContinue)) { throw "$t not found on PATH" } }
Push-Location $app; npm ci --omit=dev; npm run migrate; Pop-Location
New-Item -ItemType Directory -Force "$app\logs","$app\backups" | Out-Null

# Application service: auto-start at boot, restart on crash
$node = (Get-Command node).Source
nssm install EnalisisDesk $node "src\index.js" | Out-Null
nssm set EnalisisDesk AppDirectory $app | Out-Null
nssm set EnalisisDesk Start SERVICE_AUTO_START | Out-Null
nssm set EnalisisDesk AppExit Default Restart | Out-Null
nssm set EnalisisDesk AppRestartDelay 3000 | Out-Null
nssm set EnalisisDesk AppStdout "$app\logs\app.log" | Out-Null
nssm set EnalisisDesk AppStderr "$app\logs\app.err.log" | Out-Null
nssm set EnalisisDesk AppRotateFiles 1 | Out-Null
nssm set EnalisisDesk AppRotateBytes 10485760 | Out-Null
nssm set EnalisisDesk DependOnService postgresql-x64-16 | Out-Null

# Nginx service
if (Test-Path C:\nginx\nginx.exe) {
  Copy-Item "$app\deploy\nginx.conf" C:\nginx\conf\nginx.conf -Force
  Copy-Item "$app\deploy\proxy_common.conf" C:\nginx\conf\proxy_common.conf -Force
  nssm install EnalisisNginx C:\nginx\nginx.exe | Out-Null
  nssm set EnalisisNginx AppDirectory C:\nginx | Out-Null
  nssm set EnalisisNginx Start SERVICE_AUTO_START | Out-Null
  nssm set EnalisisNginx AppExit Default Restart | Out-Null
} else { Write-Warning "C:\nginx\nginx.exe not found - skipping Nginx service." }

Start-Service EnalisisDesk
if (Get-Service EnalisisNginx -ErrorAction SilentlyContinue) { Start-Service EnalisisNginx }

# Scheduled tasks: daily DB backup (03:00) and health monitor (every 2 minutes)
$ps = "powershell.exe"
$bk = New-ScheduledTaskAction -Execute $ps -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$app\deploy\backup.ps1`""
Register-ScheduledTask -TaskName "EnalisisDesk-Backup" -Action $bk -Trigger (New-ScheduledTaskTrigger -Daily -At 3am) -User "SYSTEM" -RunLevel Highest -Force | Out-Null
$hc = New-ScheduledTaskAction -Execute $ps -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$app\deploy\healthcheck.ps1`""
$tr = New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 2)
Register-ScheduledTask -TaskName "EnalisisDesk-Health" -Action $hc -Trigger $tr -User "SYSTEM" -RunLevel Highest -Force | Out-Null

# Keep the PC awake (server duty)
powercfg /change standby-timeout-ac 0; powercfg /change hibernate-timeout-ac 0
Write-Host "Done. Check http://127.0.0.1:3000/healthz"
