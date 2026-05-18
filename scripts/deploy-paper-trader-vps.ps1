param(
  [string]$RemoteHost = "trader@77.42.81.202",
  [string]$KeyPath = "C:\Users\Hola Consultores\.ssh\id_ed25519",
  [string]$RemoteDir = "/home/trader/trading-str-tester",
  [switch]$SkipTests
)

$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
$tempTar = Join-Path $env:TEMP "paper-trader-deploy.tar.gz"

Write-Host "==> Deploying paper-trader to ${RemoteHost}:${RemoteDir}"

function Invoke-Checked {
  param(
    [Parameter(Mandatory = $true)]
    [scriptblock]$Command,
    [Parameter(Mandatory = $true)]
    [string]$Step
  )

  & $Command
  if ($LASTEXITCODE -ne 0) {
    throw "Step failed: $Step (exit code $LASTEXITCODE)"
  }
}

if (-not $SkipTests) {
  Write-Host "==> Running paper-trader tests..."
  Push-Location (Join-Path $repoRoot "paper-trader")
  try {
    npm run test
  } finally {
    Pop-Location
  }
}

if (Test-Path $tempTar) {
  Remove-Item $tempTar -Force
}

Write-Host "==> Packing repository (excluding local artifacts)..."
tar -czf $tempTar `
  --exclude=.git `
  --exclude=node_modules `
  --exclude=paper-trader/node_modules `
  --exclude=dist `
  --exclude=paper-trader/dist `
  --exclude=coverage `
  --exclude=paper-trader/coverage `
  -C $repoRoot .

Write-Host "==> Uploading archive..."
Invoke-Checked -Step "scp upload" -Command {
  & scp -i $KeyPath $tempTar "${RemoteHost}:/tmp/paper-trader-deploy.tar.gz"
}

Write-Host "==> Extracting and deploying on VPS..."
Invoke-Checked -Step "remote extract" -Command {
  & ssh -i $KeyPath $RemoteHost "mkdir -p $RemoteDir && tar -xzf /tmp/paper-trader-deploy.tar.gz -C $RemoteDir && rm -f /tmp/paper-trader-deploy.tar.gz"
}
Invoke-Checked -Step "docker compose up" -Command {
  & ssh -i $KeyPath $RemoteHost "cd $RemoteDir/paper-trader && docker compose up -d --build"
}

Write-Host "==> Checking container health..."
Invoke-Checked -Step "docker ps check" -Command {
  & ssh -i $KeyPath $RemoteHost "docker ps --filter name=paper-trader --format 'table {{.Names}}\t{{.Status}}\t{{.Ports}}'"
}
Invoke-Checked -Step "docker logs check" -Command {
  & ssh -i $KeyPath $RemoteHost "docker logs --tail 60 paper-trader"
}

Write-Host "==> Deploy completed."
