# Restarts the app if /healthz fails twice in a row. Logs to logs\health.log
$app = (Resolve-Path "$PSScriptRoot\..").Path
function Ping { try { (Invoke-WebRequest -UseBasicParsing -TimeoutSec 8 http://127.0.0.1:3000/healthz).StatusCode -eq 200 } catch { $false } }
if (-not (Ping)) { Start-Sleep 10; if (-not (Ping)) {
  Add-Content "$app\logs\health.log" "$(Get-Date -Format s) healthz failed - restarting EnalisisDesk"
  Restart-Service EnalisisDesk -Force
} }
