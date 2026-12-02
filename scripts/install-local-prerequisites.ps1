#Requires -RunAsAdministrator
# Installs only prerequisites for the local Supabase stack. Never restarts Windows.
$ErrorActionPreference = 'Stop'
$projectRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$stateFolder = Join-Path $projectRoot '.test-artifacts/local-stack'
New-Item -ItemType Directory -Force -Path $stateFolder | Out-Null
$stateFile = Join-Path $stateFolder 'prerequisites-status.json'
$logFile = Join-Path $stateFolder 'prerequisites-install.log'
Start-Transcript -Path $logFile -Append | Out-Null
try {
    @{ status = 'installing'; automaticRestart = $false } | ConvertTo-Json | Set-Content -LiteralPath $stateFile
    $feature = Enable-WindowsOptionalFeature -Online -FeatureName VirtualMachinePlatform -All -NoRestart
    $restartNeeded = [bool]$feature.RestartNeeded
    & winget install --id Microsoft.WSL --exact --source winget --silent --accept-source-agreements --accept-package-agreements --disable-interactivity
    if ($LASTEXITCODE -ne 0 -and $LASTEXITCODE -ne 3010 -and $LASTEXITCODE -ne -1978335189) { throw "WSL: instalador retornou $LASTEXITCODE. Consulte o log." }
    if ($LASTEXITCODE -eq 3010) { $restartNeeded = $true }
    & winget install --id Docker.DockerDesktop --exact --source winget --silent --accept-source-agreements --accept-package-agreements --disable-interactivity
    if ($LASTEXITCODE -ne 0 -and $LASTEXITCODE -ne 3010 -and $LASTEXITCODE -ne -1978335189) { throw "Docker: instalador retornou $LASTEXITCODE. Consulte o log." }
    if ($LASTEXITCODE -eq 3010) { $restartNeeded = $true }
    @{ status = 'installed'; restartNeeded = $restartNeeded; automaticRestart = $false } | ConvertTo-Json | Set-Content -LiteralPath $stateFile
} catch {
    @{ status = 'failed'; message = $_.Exception.Message; automaticRestart = $false } | ConvertTo-Json | Set-Content -LiteralPath $stateFile
    Write-Error $_
} finally {
    Stop-Transcript | Out-Null
}
