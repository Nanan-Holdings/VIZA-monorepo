param(
  [int]$FrontendPort = 3000,
  [int]$AgentPort = 3002,
  [int]$SubmissionPort = 18080,
  [int]$TravelPort = 8000,
  [switch]$NoBackend,
  [switch]$NoSubmission,
  [switch]$NoTravel,
  [switch]$NoBrowser,
  [switch]$CleanNext,
  [switch]$Reset,
  [switch]$Stop,
  # Local AI-feature check: DeepSeek for every AI feature, nothing that submits
  # applications or writes probe/enrichment data to the shared database.
  [switch]$AiCheck,
  [string]$DbPoolerHost = "aws-1-ap-south-1.pooler.supabase.com",
  [int]$StartupTimeoutSeconds = 120
)

$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
$frontendDir = Join-Path $repoRoot "viza-fe\internal-website"
$agentBackendDir = Join-Path $repoRoot "viza-be\agent-backend"
$submissionServiceDir = Join-Path $repoRoot "viza-be\submission-service"
$travelServiceDir = Join-Path $repoRoot "viza-be\travel-service"
$logDir = Join-Path $repoRoot ".dev-logs"

function Write-Step {
  param([string]$Message)
  Write-Host $Message -ForegroundColor Cyan
}

function Write-Warn {
  param([string]$Message)
  Write-Host $Message -ForegroundColor Yellow
}

function Assert-Directory {
  param([string]$Path)
  if (!(Test-Path $Path)) {
    throw "Missing directory: $Path"
  }
}

function Test-PortInUse {
  param([int]$Port)
  $connection = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
  return $null -ne $connection
}

function Test-TcpPortBindable {
  param([int]$Port)

  $listener = $null
  try {
    $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Any, $Port)
    $listener.Start()
    return $true
  } catch {
    return $false
  } finally {
    if ($listener) {
      $listener.Stop()
    }
  }
}

function Find-FreePort {
  param(
    [int]$PreferredPort,
    [int[]]$AvoidPorts = @()
  )

  for ($port = $PreferredPort; $port -lt ($PreferredPort + 30); $port++) {
    if ($AvoidPorts -contains $port) {
      continue
    }
    if (Test-TcpPortBindable -Port $port) {
      return $port
    }
  }

  throw "Could not find a free port near $PreferredPort"
}

function Stop-StartedProcesses {
  if (!(Test-Path $logDir)) {
    Write-Warn "No .dev-logs directory found. Nothing to stop."
    return
  }

  $pidFiles = Get-ChildItem -Path $logDir -Filter "*.pid" -ErrorAction SilentlyContinue
  if ($pidFiles.Count -eq 0) {
    Write-Warn "No pid files found in .dev-logs. Nothing to stop."
    return
  }

  foreach ($pidFile in $pidFiles) {
    $rawPid = (Get-Content -Raw $pidFile.FullName).Trim()
    if (!$rawPid) {
      continue
    }

    # A PID file can outlive its process (or come from another machine), and the
    # number may now belong to an unrelated program: stop it only when the
    # process still runs from this repository.
    $process = Get-CimInstance Win32_Process -Filter "ProcessId = $rawPid" -ErrorAction SilentlyContinue
    $repoPattern = "*$([WildcardPattern]::Escape($repoRoot))*"
    $startedWithPidFile = $false
    if ($process -and $process.CreationDate) {
      $secondsBeforeFile = ($pidFile.LastWriteTime - $process.CreationDate).TotalSeconds
      $startedWithPidFile = $secondsBeforeFile -ge -10 -and $secondsBeforeFile -le 120
    }
    if ($process -and ($startedWithPidFile -or $process.CommandLine -like $repoPattern)) {
      Write-Step "Stopping process tree from $($pidFile.Name): PID $rawPid"
      cmd /c "taskkill /PID $rawPid /T /F >nul 2>nul"
    } else {
      Write-Warn "Skipping $($pidFile.Name): PID $rawPid is not a VIZA process from this repository."
    }
    Remove-Item -LiteralPath $pidFile.FullName -Force -ErrorAction SilentlyContinue
  }
}

function Stop-RepoDevProcesses {
  $repoPattern = [WildcardPattern]::Escape($repoRoot)
  $frontendPattern = "*$repoPattern*viza-fe*internal-website*"
  $agentPattern = "*$repoPattern*viza-be*agent-backend*"
  $submissionPattern = "*$repoPattern*viza-be*submission-service*"
  $travelPattern = "*$repoPattern*viza-be*travel-service*"

  $processes = Get-CimInstance Win32_Process |
    Where-Object {
      $_.ProcessId -ne $PID -and
      (
        ($_.Name -eq "node.exe" -and $_.CommandLine -like $frontendPattern) -or
        ($_.Name -eq "node.exe" -and $_.CommandLine -like $agentPattern) -or
        ($_.Name -eq "node.exe" -and $_.CommandLine -like $submissionPattern) -or
        (($_.Name -eq "python.exe" -or $_.Name -eq "uvicorn.exe") -and $_.CommandLine -like $travelPattern)
      )
    }

  if (!$processes -or $processes.Count -eq 0) {
    Write-Warn "No running VIZA dev processes found."
    return
  }

  foreach ($process in $processes) {
    Write-Step "Stopping VIZA dev process PID $($process.ProcessId): $($process.Name)"
    cmd /c "taskkill /PID $($process.ProcessId) /T /F >nul 2>nul"
  }
}

function Clear-NextCache {
  $nextDir = Join-Path $frontendDir ".next"
  if (!(Test-Path $nextDir)) {
    return
  }

  $resolvedNextDir = [System.IO.Path]::GetFullPath($nextDir)
  $resolvedFrontendDir = [System.IO.Path]::GetFullPath($frontendDir)
  $isFrontendChild = $resolvedNextDir.StartsWith($resolvedFrontendDir, [System.StringComparison]::OrdinalIgnoreCase)
  $isNextCache = (Split-Path -Leaf $resolvedNextDir) -eq ".next"

  if (!$isFrontendChild -or !$isNextCache) {
    throw "Refusing to delete unexpected path: $resolvedNextDir"
  }

  Write-Step "Removing stale Next.js cache: $resolvedNextDir"
  Remove-Item -LiteralPath $resolvedNextDir -Recurse -Force
}

function Start-DevProcess {
  param(
    [Parameter(Mandatory = $true)][string]$Name,
    [Parameter(Mandatory = $true)][string]$WorkingDirectory,
    [Parameter(Mandatory = $true)][string]$Command
  )

  $safeName = $Name.ToLowerInvariant().Replace(" ", "-")
  $stdout = Join-Path $logDir "$safeName.out.log"
  $stderr = Join-Path $logDir "$safeName.err.log"
  $pidFile = Join-Path $logDir "$safeName.pid"
  $wrapped = "`$ErrorActionPreference = 'Continue'; $Command"

  $process = Start-Process `
    -FilePath "powershell.exe" `
    -ArgumentList @("-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", $wrapped) `
    -WorkingDirectory $WorkingDirectory `
    -RedirectStandardOutput $stdout `
    -RedirectStandardError $stderr `
    -WindowStyle Hidden `
    -PassThru

  Set-Content -LiteralPath $pidFile -Value $process.Id
  Write-Host ("Started {0} (PID {1})" -f $Name, $process.Id) -ForegroundColor Green
  Write-Host "  stdout: $stdout" -ForegroundColor DarkGray
  Write-Host "  stderr: $stderr" -ForegroundColor DarkGray

  return [PSCustomObject]@{
    Name = $Name
    Pid = $process.Id
    Stdout = $stdout
    Stderr = $stderr
  }
}

function Write-Ok {
  param([string]$Message)
  Write-Host $Message -ForegroundColor Green
}

function Write-LogTail {
  param(
    [string]$Path,
    [int]$Tail = 80
  )

  if (!(Test-Path -LiteralPath $Path -PathType Leaf)) {
    return
  }

  $content = @(Get-Content -LiteralPath $Path -Tail $Tail -ErrorAction SilentlyContinue)
  if ($content.Count -eq 0) {
    return
  }

  Write-Warn "Last $Tail lines from $Path"
  foreach ($line in $content) {
    Write-Host $line -ForegroundColor DarkYellow
  }
}

function Wait-ProcessAlive {
  param(
    [string]$Name,
    [int]$ProcessId,
    [string]$Stdout = "",
    [string]$Stderr = "",
    [int]$Seconds = 8
  )

  for ($i = 0; $i -lt $Seconds; $i++) {
    $process = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue
    if (!$process) {
      Write-LogTail -Path $Stderr
      Write-LogTail -Path $Stdout
      throw "$Name exited during startup. Check logs in $logDir."
    }
    Start-Sleep -Seconds 1
  }

  Write-Ok "$Name process is still running (PID $ProcessId)"
}

function Wait-HttpReady {
  param(
    [string]$Name,
    [string]$Uri,
    [int]$TimeoutSeconds
  )

  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    try {
      $response = Invoke-WebRequest -Uri $Uri -UseBasicParsing -TimeoutSec 5 -ErrorAction Stop
      if ($response.StatusCode -ge 200 -and $response.StatusCode -lt 500) {
        Write-Ok "$Name ready: $Uri"
        return
      }
    } catch {
      Start-Sleep -Seconds 2
      continue
    }

    Start-Sleep -Seconds 2
  }

  throw "$Name did not become ready before timeout: $Uri"
}

function Wait-HttpJsonFieldReady {
  param(
    [string]$Name,
    [string]$Uri,
    [string]$FieldName,
    [object]$ExpectedValue,
    [int]$TimeoutSeconds
  )

  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  $lastMessage = ""
  while ((Get-Date) -lt $deadline) {
    try {
      $response = Invoke-WebRequest -Uri $Uri -UseBasicParsing -TimeoutSec 8 -ErrorAction Stop
      if ($response.StatusCode -ge 200 -and $response.StatusCode -lt 500) {
        $json = $response.Content | ConvertFrom-Json
        if ($json.PSObject.Properties.Name -contains $FieldName -and $json.$FieldName -eq $ExpectedValue) {
          Write-Ok "$Name ready: $Uri ($FieldName=$ExpectedValue)"
          return
        }
        $lastMessage = "$FieldName was '$($json.$FieldName)'"
      }
    } catch {
      $lastMessage = $_.Exception.Message
    }

    Start-Sleep -Seconds 2
  }

  throw "$Name did not report $FieldName=$ExpectedValue before timeout: $Uri. Last result: $lastMessage"
}

function Wait-AgentSocketReady {
  param(
    [string]$ServerUrl,
    [int]$TimeoutSeconds
  )

  $socketModule = Join-Path $frontendDir "node_modules\socket.io-client"
  if (!(Test-Path -LiteralPath $socketModule -PathType Container)) {
    throw "socket.io-client is missing under frontend node_modules: $socketModule"
  }

  $probePath = Join-Path $logDir "probe-agent-socket.cjs"
  $escapedSocketModule = $socketModule.Replace("\", "\\")
  Set-Content -LiteralPath $probePath -Value @"
const { io } = require("$escapedSocketModule");
const url = process.argv[2];
const timeoutMs = Number(process.argv[3] || "10000");
const socket = io(url + "/visa", {
  path: "/socket.io",
  transports: ["polling", "websocket"],
  timeout: timeoutMs,
  forceNew: true
});
const timer = setTimeout(() => {
  console.error("timeout waiting for Socket.IO /visa connection");
  socket.close();
  process.exit(1);
}, timeoutMs + 2000);
socket.on("connect", () => {
  console.log(JSON.stringify({
    connected: true,
    id: socket.id,
    transport: socket.io.engine.transport.name
  }));
  clearTimeout(timer);
  socket.close();
  process.exit(0);
});
socket.on("connect_error", (error) => {
  console.error(error && error.message ? error.message : String(error));
  clearTimeout(timer);
  socket.close();
  process.exit(1);
});
"@

  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  $lastOutput = ""
  while ((Get-Date) -lt $deadline) {
    $output = & node $probePath $ServerUrl 8000 2>&1
    $lastOutput = ($output | Out-String).Trim()
    if ($LASTEXITCODE -eq 0) {
      Write-Ok "VIZA agent Socket.IO namespace ready: $ServerUrl/visa"
      Write-Host "  $lastOutput" -ForegroundColor DarkGray
      return
    }

    Start-Sleep -Seconds 2
  }

  throw "VIZA agent Socket.IO namespace did not connect before timeout: $ServerUrl/visa. Last output: $lastOutput"
}

Assert-Directory -Path $frontendDir
Assert-Directory -Path $agentBackendDir
Assert-Directory -Path $submissionServiceDir
Assert-Directory -Path $travelServiceDir

New-Item -ItemType Directory -Force -Path $logDir | Out-Null

if ($Stop) {
  Stop-StartedProcesses
  Stop-RepoDevProcesses
  exit 0
}

function Get-EnvFileValue {
  param([string]$Path, [string]$Key)
  if (!(Test-Path $Path)) { return $null }
  foreach ($line in Get-Content -LiteralPath $Path) {
    if ($line -match "^\s*$([regex]::Escape($Key))\s*=\s*(.*)$") {
      $value = $Matches[1].Trim().Trim('"').Trim("'")
      if ($value) { return $value }
    }
  }
  return $null
}

function Find-SecretValue {
  param([string]$Key, [string[]]$Files)
  $fromProcess = [Environment]::GetEnvironmentVariable($Key)
  if ($fromProcess) { return $fromProcess }
  foreach ($file in $Files) {
    $value = Get-EnvFileValue -Path $file -Key $Key
    if ($value) { return $value }
  }
  return $null
}

function Initialize-AiCheckEnvironment {
  $envFiles = @(
    (Join-Path $frontendDir ".env.local"),
    (Join-Path $agentBackendDir ".env.local"),
    (Join-Path $agentBackendDir ".env")
  )

  # Child processes inherit these, so no value ever appears on a command line.
  $deepSeekKey = Find-SecretValue -Key "DEEPSEEK_API_KEY" -Files $envFiles
  if (!$deepSeekKey) {
    throw "DEEPSEEK_API_KEY is missing. Add DEEPSEEK_API_KEY=... to viza-fe\internal-website\.env.local (or set it in this shell), then run again."
  }
  $env:DEEPSEEK_API_KEY = $deepSeekKey

  # Background jobs that write to the shared database stay off.
  $env:STATUS_PROBE_SCHEDULER_ENABLED = "false"
  $env:TRAVEL_GOOGLE_FALLBACK_ENABLED = "false"
  $env:INDONESIA_LIVE_SUBMISSION_ENABLED = "false"
  $env:NEXT_PUBLIC_INDONESIA_LIVE_SUBMISSION_ENABLED = "false"
  # Local OpenAI proxies are usually not running; call the providers directly.
  $env:OPENAI_FORM_ASSISTANT_PROXY_URL = ""
  $env:PASSPORT_OCR_PROXY_URL = ""

  # The direct database host is IPv6-only; use the pooler when it does not resolve.
  $databaseUrl = Find-SecretValue -Key "DATABASE_URL" -Files @((Join-Path $agentBackendDir ".env.local"), (Join-Path $agentBackendDir ".env"))
  if ($databaseUrl) {
    $uri = [Uri]$databaseUrl
    $resolves = $null -ne (Resolve-DnsName -Name $uri.Host -Type A -ErrorAction SilentlyContinue | Where-Object { $_.Type -eq "A" } | Select-Object -First 1)
    if (!$resolves -and $uri.Host -match "^db\.([a-z0-9]+)\.supabase\.co$") {
      $projectRef = $Matches[1]
      $builder = [UriBuilder]$uri
      $builder.UserName = "$($builder.UserName).$projectRef"
      $builder.Host = $DbPoolerHost
      $builder.Port = 6543
      $env:DATABASE_URL = $builder.Uri.AbsoluteUri
      Write-Warn "Database host has no IPv4 address; agent-backend uses the Supabase pooler."
    }
  }

  foreach ($key in @("SUPABASE_SERVICE_ROLE_KEY", "OPENAI_API_KEY", "RAPIDAPI_KEY")) {
    $files = $envFiles + @((Join-Path $travelServiceDir ".env"))
    $state = if (Find-SecretValue -Key $key -Files $files) { "set" } else { "missing (features that need it use their fallback)" }
    Write-Host "  ${key}: $state" -ForegroundColor DarkGray
  }
  Write-Host "  DEEPSEEK_API_KEY: set" -ForegroundColor DarkGray
}

if ($AiCheck) {
  $NoSubmission = $true
  Write-Step "AI check mode: DeepSeek for AI features, no submissions, no probe or enrichment writes."
  Initialize-AiCheckEnvironment
}

if ($Reset) {
  Stop-StartedProcesses
  Stop-RepoDevProcesses
  $CleanNext = $true
  Start-Sleep -Seconds 2
}

Write-Step "Starting VIZA development services..."
Write-Host "Repo root: $repoRoot" -ForegroundColor DarkGray

if ($CleanNext) {
  Clear-NextCache
}

$selectedAgentPort = $AgentPort
if (!$NoBackend) {
  if (Test-PortInUse -Port $selectedAgentPort) {
    $selectedAgentPort = Find-FreePort -PreferredPort ($AgentPort + 1) -AvoidPorts @($FrontendPort, $TravelPort)
    Write-Warn "Agent backend port $AgentPort is busy. Using $selectedAgentPort."
  }
}

$selectedTravelPort = $TravelPort
if (!$NoTravel) {
  if (Test-PortInUse -Port $selectedTravelPort) {
    $selectedTravelPort = Find-FreePort -PreferredPort ($TravelPort + 1) -AvoidPorts @($FrontendPort, $selectedAgentPort)
    Write-Warn "Travel service port $TravelPort is busy. Using $selectedTravelPort."
  }
}

$selectedFrontendPort = $FrontendPort
if (Test-PortInUse -Port $selectedFrontendPort) {
  $selectedFrontendPort = Find-FreePort -PreferredPort ($FrontendPort + 1) -AvoidPorts @($selectedAgentPort, $selectedTravelPort)
  Write-Warn "Frontend port $FrontendPort is busy. Using $selectedFrontendPort."
}

$started = @()

if (!$NoBackend) {
  $started += Start-DevProcess `
    -Name "VIZA Agent Backend" `
    -WorkingDirectory $agentBackendDir `
    -Command "`$env:PORT = '$selectedAgentPort'; `$env:CORS_ORIGINS = 'http://localhost:$selectedFrontendPort,http://127.0.0.1:$selectedFrontendPort'; npm run dev"
}

if (!$NoSubmission) {
  if (!(Test-TcpPortBindable -Port $SubmissionPort)) {
    $SubmissionPort = Find-FreePort -PreferredPort ($SubmissionPort + 1) -AvoidPorts @($FrontendPort, $selectedAgentPort, $selectedTravelPort)
    Write-Warn "Submission service port is busy. Using $SubmissionPort."
  }
  $started += Start-DevProcess `
    -Name "VIZA Submission Service" `
    -WorkingDirectory $submissionServiceDir `
    -Command "`$env:PORT = '$SubmissionPort'; npm run dev"
}

if (!$NoTravel) {
  $venvActivate = Join-Path $travelServiceDir ".venv\Scripts\Activate.ps1"
  if (Test-Path $venvActivate) {
    $started += Start-DevProcess `
      -Name "VIZA Travel Service" `
      -WorkingDirectory $travelServiceDir `
      -Command ". '.\.venv\Scripts\Activate.ps1'; uvicorn main:app --host 0.0.0.0 --port $selectedTravelPort --reload"
  } else {
    throw "Travel service .venv not found. Setup with: cd viza-be\travel-service; python -m venv .venv; .\.venv\Scripts\activate; pip install -r requirements.txt"
  }
}

$liveSubmission = if ($AiCheck) { "false" } else { "true" }
$started += Start-DevProcess `
  -Name "VIZA Frontend" `
  -WorkingDirectory $frontendDir `
  -Command "`$env:NEXT_PUBLIC_AGENT_BACKEND_URL = 'http://127.0.0.1:$selectedAgentPort'; `$env:AGENT_BACKEND_URL = 'http://127.0.0.1:$selectedAgentPort'; `$env:TRAVEL_BACKEND_URL = 'http://127.0.0.1:$selectedTravelPort'; `$env:NEXT_PUBLIC_APP_URL = 'http://127.0.0.1:$selectedFrontendPort'; `$env:APP_BASE_URL = 'http://127.0.0.1:$selectedFrontendPort'; `$env:SUBMISSION_SERVICE_LOCAL_URL = 'http://127.0.0.1:$SubmissionPort'; `$env:INDONESIA_LIVE_SUBMISSION_ENABLED = '$liveSubmission'; `$env:NEXT_PUBLIC_INDONESIA_LIVE_SUBMISSION_ENABLED = '$liveSubmission'; npm run dev -- -p $selectedFrontendPort"

foreach ($process in $started) {
  Wait-ProcessAlive -Name $process.Name -ProcessId $process.Pid -Stdout $process.Stdout -Stderr $process.Stderr
}

$clientLoginUrl = "http://127.0.0.1:$selectedFrontendPort/client/login"
$clientHomeUrl = "http://127.0.0.1:$selectedFrontendPort/client/home"
$adminLoginUrl = "http://127.0.0.1:$selectedFrontendPort/admin/login"

Write-Host ""
Write-Host "VIZA dev services are starting." -ForegroundColor Green
Write-Host "Client login: $clientLoginUrl" -ForegroundColor Green
Write-Host "Client home:  $clientHomeUrl" -ForegroundColor Green
Write-Host "Admin login:  $adminLoginUrl" -ForegroundColor Green
Write-Host "Logs:         $logDir" -ForegroundColor Green
Write-Host ""
Write-Host "Stop later with:" -ForegroundColor Yellow
Write-Host "  .\scripts\start-viza-dev.ps1 -Stop" -ForegroundColor Yellow
Write-Host "Clean restart later with:" -ForegroundColor Yellow
Write-Host "  .\scripts\start-viza-dev.ps1 -Reset" -ForegroundColor Yellow

if (!$NoBackend) {
  Wait-HttpReady -Name "agent-backend" -Uri "http://127.0.0.1:$selectedAgentPort/health" -TimeoutSeconds $StartupTimeoutSeconds
  Wait-AgentSocketReady -ServerUrl "http://127.0.0.1:$selectedAgentPort" -TimeoutSeconds $StartupTimeoutSeconds
}

if (!$NoTravel) {
  Wait-HttpReady -Name "travel-service" -Uri "http://127.0.0.1:$selectedTravelPort/docs" -TimeoutSeconds $StartupTimeoutSeconds
}

if (!$NoSubmission) {
  Wait-HttpReady -Name "submission-service" -Uri "http://127.0.0.1:$SubmissionPort/health" -TimeoutSeconds $StartupTimeoutSeconds
}

Wait-HttpReady -Name "frontend" -Uri $clientLoginUrl -TimeoutSeconds $StartupTimeoutSeconds

if (!$NoTravel) {
  Wait-HttpJsonFieldReady `
    -Name "frontend travel proxy" `
    -Uri "http://127.0.0.1:$selectedFrontendPort/api/travel/health" `
    -FieldName "travelBackendReachable" `
    -ExpectedValue $true `
    -TimeoutSeconds $StartupTimeoutSeconds
}

if (!$NoBrowser) {
  Start-Process $clientLoginUrl | Out-Null
}
