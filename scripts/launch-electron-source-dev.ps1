[CmdletBinding()]
param([switch]$TestInayaPlayback, [switch]$TestThreeVoices, [switch]$OpenVoiceSettings, [switch]$TestUiDesign)

$ErrorActionPreference = 'Stop'
$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$runtimeRoot = Join-Path $projectRoot '.local\runtime'
$electronExe = Join-Path $projectRoot 'node_modules\electron\dist\electron.exe'
$profilePath = Join-Path $env:LOCALAPPDATA 'LUNA-Sanitized-Source-Dev'
$port = 3018
$runId = [Guid]::NewGuid().ToString()
$viteProcess = $null
$electronProcess = $null

function Quote-ProcessArgument([string]$value) {
  return '"' + $value.Replace('"', '\"') + '"'
}

try {
  if (-not (Test-Path -LiteralPath $electronExe -PathType Leaf)) {
    throw 'Electron 45.2.3 is missing. Provision the export dependencies as documented; no automatic download was attempted.'
  }
  # Querying --version starts Chromium in a short-lived process and can trip a
  # Windows breakpoint in the isolated test runtime. Read the signed bundle's
  # version metadata instead; this verifies the pinned runtime without launch.
  $runtimeVersion = (Get-Item -LiteralPath $electronExe).VersionInfo.ProductVersion
  if ($runtimeVersion -ne '45.2.3') {
    throw 'The temporary Electron runtime is not version 45.2.3. No project runtime will be used as a substitute.'
  }

  $nodeCommand = Get-Command 'node.exe' -ErrorAction Stop
  $nodeExe = $nodeCommand.Source
  $viteCli = Join-Path $projectRoot 'node_modules\vite\bin\vite.js'
  $viteConfig = Join-Path $projectRoot 'vite.config.ts'
  if (-not (Test-Path -LiteralPath $viteCli -PathType Leaf) -or -not (Test-Path -LiteralPath $viteConfig -PathType Leaf)) {
    throw 'The existing local Vite runtime or source configuration is missing. No dependencies were installed.'
  }

  $indusRoot = if ($env:LUNA_INDUS_ROOT) { $env:LUNA_INDUS_ROOT } else { Join-Path $env:LOCALAPPDATA 'LunaModelRuntimes\indus' }
  $indusRuntime = Join-Path $indusRoot 'venv'
  $indusModelDirectory = Join-Path $indusRoot 'model-39899d3'
  $indusRuntimeReady = (Test-Path -LiteralPath (Join-Path $indusRuntime 'Scripts\python.exe') -PathType Leaf) -and (Test-Path -LiteralPath (Join-Path $indusModelDirectory 'model.safetensors') -PathType Leaf) -and (Test-Path -LiteralPath (Join-Path $indusModelDirectory 'voices\inaya.safetensors') -PathType Leaf) -and (Test-Path -LiteralPath (Join-Path $indusModelDirectory 'speak.py') -PathType Leaf)
  if (-not $indusRuntimeReady) {
    Write-Warning 'Inaya is not provisioned. The UI can open; local Inaya speech will be unavailable. See docs/LOCAL_RUNTIME_SETUP.md.'
  }

  $resolvedProfile = [IO.Path]::GetFullPath($profilePath)
  $approvedProfile = [IO.Path]::GetFullPath((Join-Path $env:LOCALAPPDATA 'LUNA-Sanitized-Source-Dev'))
  if (-not [String]::Equals($resolvedProfile, $approvedProfile, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'The development profile is not the approved dedicated LUNA-Sanitized-Source-Dev folder. The normal LUNA profile will not be used.'
  }
  if (-not (Test-Path -LiteralPath $resolvedProfile -PathType Container)) {
    New-Item -ItemType Directory -Path $resolvedProfile | Out-Null
  }
  if (Test-Path -LiteralPath (Join-Path $resolvedProfile 'credentials.vault') -PathType Leaf) {
    Write-Host 'The isolated profile has an encrypted credential vault. Electron sends credentials only to the trusted loopback backend for provider requests; values stay masked in the UI and are not logged or returned to the renderer.'
  }
  if ((Test-Path -LiteralPath (Join-Path $resolvedProfile '.env.local')) -or (Test-Path -LiteralPath (Join-Path $resolvedProfile '.env'))) {
    throw 'The isolated profile contains an environment file. This launcher will not load or inspect it.'
  }

  $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, $port)
  try { $listener.Start(); $listener.Stop() }
  catch { throw "Local port $port is already in use. The existing process was left untouched." }

  $logDirectory = Join-Path $runtimeRoot 'source-dev-logs'
  New-Item -ItemType Directory -Path $logDirectory -Force | Out-Null
  $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
  $viteStdout = Join-Path $logDirectory "vite-$stamp-$($runId.Substring(0,8)).out.log"
  $viteStderr = Join-Path $logDirectory "vite-$stamp-$($runId.Substring(0,8)).err.log"
  $envDirectory = Join-Path $runtimeRoot "source-env-$($runId.Replace('-', ''))"
  New-Item -ItemType Directory -Path $envDirectory | Out-Null
  $viteConfigForRun = Join-Path $envDirectory 'vite.config.mjs'
  $projectUri = ([Uri]$projectRoot).AbsoluteUri.TrimEnd('/')
  $projectPathForConfig = $projectRoot.Replace('\', '/')
  $viteConfigSource = @"
import { mergeConfig } from "$projectUri/node_modules/vite/dist/node/index.js";
import lunaConfig from "$projectUri/vite.config.ts";
const projectRoot = "$projectPathForConfig";
export default async (environment) => mergeConfig(await lunaConfig(environment), {
  root: projectRoot,
  envDir: "$($envDirectory.Replace('\', '/'))",
  envPrefix: 'LUNA_DEV_',
  resolve: { alias: { '@': projectRoot } },
  server: { host: '127.0.0.1', port: $port, strictPort: true },
});
"@
  Set-Content -LiteralPath $viteConfigForRun -Value $viteConfigSource -Encoding UTF8
  $diagnosticLog = Join-Path $resolvedProfile 'electron-dev.log'

  # Launch children without inheriting provider credentials from the user's shell.
  foreach ($name in @(
    'API_KEY', 'GEMINI_API_KEY', 'ELEVENLABS_API_KEY', 'ELEVENLABS_VOICE_ID', 'ELEVENLABS_MODEL',
    'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'VITE_SUPABASE_URL', 'VITE_SUPABASE_PUBLISHABLE_KEY',
    'DATABASE_URL', 'LUNA_REFERENCE_VOICE_OWNER_ID', 'LUNA_PREBUILT_VOICE'
  )) {
    [Environment]::SetEnvironmentVariable($name, $null, 'Process')
  }
  $handoffBytes = New-Object byte[] 32
  $handoffRng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  try { $handoffRng.GetBytes($handoffBytes) } finally { $handoffRng.Dispose() }
  $handoffToken = [Convert]::ToBase64String($handoffBytes).TrimEnd('=').Replace('+', '-').Replace('/', '_')
  [Array]::Clear($handoffBytes, 0, $handoffBytes.Length)
  $env:LUNA_BACKEND_HANDOFF_TOKEN = $handoffToken
  $env:LUNA_BACKEND_TRUSTED_ORIGIN = "http://127.0.0.1:$port"
  $env:LUNA_CONFIG_DIR = $envDirectory
  $env:LUNA_DESKTOP_MODE = 'false'
  $env:NODE_ENV = 'development'

  $viteArguments = @(
    $viteCli, '--config', $viteConfigForRun
  ) | ForEach-Object { Quote-ProcessArgument $_ }
  $viteProcess = Start-Process -FilePath $nodeExe -ArgumentList ($viteArguments -join ' ') -WorkingDirectory $projectRoot -WindowStyle Hidden -PassThru -RedirectStandardOutput $viteStdout -RedirectStandardError $viteStderr

  $readyUrl = "http://127.0.0.1:$port/api/ready"
  $backendReady = $false
  for ($attempt = 0; $attempt -lt 40; $attempt++) {
    $viteProcess.Refresh()
    if ($viteProcess.HasExited) { throw "The Vite/API source server exited early. Logs: $logDirectory" }
    try {
      $response = Invoke-WebRequest -Uri $readyUrl -UseBasicParsing -TimeoutSec 2
      if ([int]$response.StatusCode -eq 200) { $backendReady = $true; break }
    } catch { }
    Start-Sleep -Milliseconds 500
  }
  if (-not $backendReady) { throw "The source API did not become ready at the local health endpoint. Logs: $logDirectory" }

  $env:LUNA_SOURCE_DEV = '1'
  $env:LUNA_DEV_USER_DATA_DIR = $resolvedProfile
  $env:LUNA_DEV_SERVER_URL = "http://127.0.0.1:$port"
  $env:LUNA_KOKORO_RUNTIME_DIR = $null
  $env:LUNA_KOKORO_MODEL_DIR = $null
  $env:LUNA_INDUS_RUNTIME_DIR = if ($indusRuntimeReady) { $indusRuntime } else { $null }
  $env:LUNA_INDUS_MODEL_DIR = if ($indusRuntimeReady) { $indusModelDirectory } else { $null }
  $env:LUNA_DEV_RUN_ID = $runId
  $env:LUNA_DEV_OPEN_DEVTOOLS = '0'
  $entry = if ($TestUiDesign) { Join-Path $PSScriptRoot 'ui-design-electron-check.cjs' } elseif ($OpenVoiceSettings) { Join-Path $PSScriptRoot 'voice-settings-electron-check.cjs' } elseif ($TestThreeVoices) { Join-Path $PSScriptRoot 'three-voice-electron-check.cjs' } elseif ($TestInayaPlayback) { Join-Path $PSScriptRoot 'inaya-electron-check.cjs' } else { $projectRoot }
  $electronProcess = Start-Process -FilePath $electronExe -ArgumentList (Quote-ProcessArgument $entry) -WorkingDirectory $projectRoot -WindowStyle Normal -PassThru
  Remove-Item Env:\LUNA_BACKEND_HANDOFF_TOKEN -ErrorAction SilentlyContinue
  Remove-Item Env:\LUNA_BACKEND_TRUSTED_ORIGIN -ErrorAction SilentlyContinue

  $rendererReady = $false
  $rendererFailure = $false
  $electronExitCode = $null
  for ($attempt = 0; $attempt -lt 40; $attempt++) {
    $electronProcess.Refresh()
    if ($electronProcess.HasExited) {
      $rendererFailure = $true
      $electronExitCode = $electronProcess.ExitCode
      break
    }
    if (Test-Path -LiteralPath $diagnosticLog -PathType Leaf) {
      $events = Get-Content -LiteralPath $diagnosticLog -Tail 80 -ErrorAction SilentlyContinue
      foreach ($line in $events) {
        try { $entry = $line | ConvertFrom-Json -ErrorAction Stop } catch { continue }
        if ($entry.runId -ne $runId) { continue }
        if ($entry.event -eq 'renderer-loaded' -and $entry.hasPreloadBridge -and $entry.rendererMounted) { $rendererReady = $true; break }
        if ($entry.event -in @('startup-failed', 'renderer-process-gone')) { $rendererFailure = $true }
        if ($entry.event -eq 'did-fail-load' -and $entry.category -eq 'main-frame') { $rendererFailure = $true }
      }
    }
    if ($rendererReady -or $rendererFailure) { break }
    Start-Sleep -Milliseconds 500
  }
  if (-not $rendererReady) {
    if ($electronProcess -and -not $electronProcess.HasExited) {
      Write-Warning 'The source window is open, but UI readiness was not confirmed. It is being left open for inspection; the temporary API server will remain available until you close the window.'
      Write-Host "Safe diagnostics: $diagnosticLog"
      Write-Host "Vite logs: $logDirectory"
      Wait-Process -Id $electronProcess.Id
    }
    if ($null -ne $electronExitCode) {
      $status = ([int]$electronExitCode).ToString('X8')
      throw "Electron exited before the source renderer mounted (Windows status 0x$status)."
    }
    throw "Electron did not report a mounted source renderer. Check the sanitized diagnostic log at $diagnosticLog and the Vite logs at $logDirectory."
  }

  Write-Host 'LUNA source Electron is open.'
  Write-Host 'Electron: 45.2.3; source renderer and Vite/API health check passed.'
  Write-Host "Isolated profile: $resolvedProfile"
  Write-Host "Safe diagnostics: $diagnosticLog"
  Write-Host "Vite logs: $logDirectory"
  Write-Host 'Close the LUNA source window to stop its temporary Vite/API server cleanly.'
  Wait-Process -Id $electronProcess.Id
}
catch {
  Write-Error $_.Exception.Message
  exit 1
}
finally {
  Remove-Item Env:\LUNA_BACKEND_HANDOFF_TOKEN -ErrorAction SilentlyContinue
  Remove-Item Env:\LUNA_BACKEND_TRUSTED_ORIGIN -ErrorAction SilentlyContinue
  $handoffToken = $null
  if ($viteProcess) {
    $viteProcess.Refresh()
    if (-not $viteProcess.HasExited) { Stop-Process -Id $viteProcess.Id -Force -ErrorAction SilentlyContinue }
  }
}
