<#
.SYNOPSIS
  Registers the shortsmith MCP server and plugin with Codex.

.DESCRIPTION
  1. Backs up ~/.codex/config.toml (config.toml.bak-<timestamp>).
  2. Adds (or refreshes) two marked blocks in it:
     - approval_policy with granular mcp_elicitations = true, so shortsmith's approval prompts reach you
     - [mcp_servers.shortsmith]: node bin/shortsmith-mcp.js, tool_timeout_sec = 1800, SHORTSMITH_HOME,
       SHORTSMITH_TTS, SHORTSMITH_BUDGET_USD, SHORTSMITH_TEXT_TO_3D, and env_vars forwarding ELEVENLABS_API_KEY
       and MESHY_API_KEY from your environment
     Free mode is the default: the local Kokoro voice, a $0 budget (every paid call is refused) and text-to-3D off.
     -Mode paid switches to ElevenLabs, a $5 budget per video and Meshy text-to-3D.
  3. Writes plugin/mcp.json with this repo's absolute path.
  4. Registers this repo as the local plugin marketplace "shortsmith-local" (codex plugin marketplace add).
  Running it again replaces its own blocks and changes nothing else. Use -DryRun to see the result first.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\install-codex.ps1 -DryRun
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\install-codex.ps1
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\install-codex.ps1 -Mode paid -BudgetUsd 2
#>
[CmdletBinding()]
param(
  # Workspace for the shared asset library and the video projects.
  [string]$ShortsmithHome = (Join-Path $HOME 'shortsmith'),
  # free (default): Kokoro voice, $0 budget, text-to-3D off. paid: ElevenLabs, $5 budget per video, Meshy text-to-3D.
  [ValidateSet('free', 'paid')][string]$Mode = 'free',
  # Override the mode's voice: kokoro (free, local), elevenlabs (paid, needs ELEVENLABS_API_KEY), fake (placeholder tones).
  [ValidateSet('', 'kokoro', 'elevenlabs', 'fake')][string]$Tts = '',
  # Override the mode's per-video spending limit in USD.
  [string]$BudgetUsd = '',
  [string]$CodexConfig = (Join-Path $HOME '.codex\config.toml'),
  # Skip `codex plugin marketplace add`.
  [switch]$SkipMarketplace,
  # Print the new config.toml and change nothing.
  [switch]$DryRun
)
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
Import-Module (Join-Path $PSScriptRoot 'codex-config.psm1') -Force
$utf8 = New-Object System.Text.UTF8Encoding $false

# Preconditions
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) { throw 'Node.js is not on PATH. Install Node.js 22.18 or newer, then run this again.' }
$ver = [version]((& node -p 'process.versions.node').Trim())
if ($ver -lt [version]'22.18.0') { throw "Node.js $ver is too old; shortsmith needs 22.18 or newer." }
$server = Join-Path $repo 'bin\shortsmith-mcp.js'
if (-not (Test-Path $server)) { throw "Missing $server. Run this script from the shortsmith repo." }
if (-not (Test-Path (Join-Path $repo 'node_modules'))) { Write-Warning 'node_modules is missing: run "npm install" in the repo first.' }
if (-not (Test-Path (Join-Path $repo 'dist\render-page\index.html')) -or -not (Test-Path (Join-Path $repo 'dist\bake\bake.js'))) {
  Write-Warning 'The render pages are not built: run "npm run build:page" in the repo first.'
}

# config.toml
$old = if (Test-Path $CodexConfig) { [IO.File]::ReadAllText($CodexConfig) } else { '' }
if (-not $Tts) { $Tts = if ($Mode -eq 'paid') { 'elevenlabs' } else { 'kokoro' } }
if (-not $BudgetUsd) { $BudgetUsd = if ($Mode -eq 'paid') { '5' } else { '0' } }
if ($BudgetUsd -notmatch '^\d+(\.\d+)?$') { throw "-BudgetUsd must be a number, not '$BudgetUsd'." }
$textTo3d = if ($Mode -eq 'paid') { 'meshy' } else { 'off' }
$r = Update-ShortsmithCodexConfig -Text $old -ServerScript $server -ShortsmithHome $ShortsmithHome -Tts $Tts -BudgetUsd $BudgetUsd -TextTo3d $textTo3d
if ($DryRun) {
  Write-Host "--- $CodexConfig would become: ---"
  Write-Host $r.Text
  foreach ($w in $r.Warnings) { Write-Warning $w }
  Write-Host '--- plugin/mcp.json would become: ---'
  Write-Host (New-ShortsmithPluginMcpJson $server)
  return
}

$dir = Split-Path -Parent $CodexConfig
if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir | Out-Null }
if (Test-Path $CodexConfig) {
  $backup = "$CodexConfig.bak-$(Get-Date -Format 'yyyyMMdd-HHmmss')"
  Copy-Item $CodexConfig $backup
  Write-Host "Backed up $CodexConfig to $backup"
}
[IO.File]::WriteAllText($CodexConfig, $r.Text, $utf8)
Write-Host "Updated $CodexConfig"
foreach ($w in $r.Warnings) { Write-Warning $w }

[IO.File]::WriteAllText((Join-Path $repo 'plugin\mcp.json'), (New-ShortsmithPluginMcpJson $server), $utf8)
if (-not (Test-Path $ShortsmithHome)) { New-Item -ItemType Directory -Path $ShortsmithHome | Out-Null }

# Plugin marketplace
if (-not $SkipMarketplace) {
  if (Get-Command codex -ErrorAction SilentlyContinue) {
    & codex plugin marketplace add $repo
    if ($LASTEXITCODE -ne 0) { Write-Warning "codex plugin marketplace add failed (exit $LASTEXITCODE). See docs/codex-setup.md." }
  } else {
    Write-Warning "codex is not on PATH. Add the marketplace yourself: codex plugin marketplace add `"$repo`""
  }
}

# Poly Pizza (free artist-made models) needs a free key in any mode.
$pp = [Environment]::GetEnvironmentVariable('POLYPIZZA_API_KEY', 'User') -or [Environment]::GetEnvironmentVariable('POLYPIZZA_API_KEY', 'Process')
if (-not $pp) {
  Write-Host 'POLYPIZZA_API_KEY is not set (free Poly Pizza models stay off). Get a free key at https://poly.pizza/settings/api, then:'
  Write-Host "  [Environment]::SetEnvironmentVariable('POLYPIZZA_API_KEY', '<key>', 'User')   and run this script again."
} else {
  Write-Host 'Poly Pizza: key found (free artist-made models on).'
}

# Blender (free) builds smoother, crafted props. Optional.
$blender = Get-ChildItem -Path "$env:ProgramFiles\Blender Foundation\*\blender.exe" -ErrorAction SilentlyContinue | Select-Object -Last 1
if (-not $blender -and -not $env:SHORTSMITH_BLENDER -and -not (Get-Command blender -ErrorAction SilentlyContinue)) {
  Write-Host 'Blender not found (crafted Blender models stay off). It is free: winget install BlenderFoundation.Blender'
} else {
  Write-Host 'Blender: found (crafted Blender models on).'
}

# Graphics card: a dedicated card (Radeon RX, GeForce/RTX, Arc...) handles several times more triangles before
# previews and renders slow down, so the model-size warnings are raised there. Onboard graphics keep the lower limits.
$gpus = @(Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue | ForEach-Object { $_.Name })
$dedicated = $gpus | Where-Object { $_ -match 'Radeon RX|Radeon Pro|GeForce|RTX|Quadro|Arc A|Arc B' } | Select-Object -First 1
$tier = if ($dedicated) { 'high' } else { 'standard' }
[Environment]::SetEnvironmentVariable('SHORTSMITH_GPU_TIER', $tier, 'User')
if ($dedicated) {
  Write-Host "Graphics: $dedicated (dedicated card: higher model-size limits, 200k triangles a model and 2M a scene)."
} else {
  Write-Host "Graphics: $(if ($gpus) { $gpus -join ', ' } else { 'unknown' }) (onboard: model-size limits 50k triangles a model, 500k a scene)."
}

# API keys: only needed in paid mode; forwarded from the environment Codex starts in.
if ($Mode -eq 'paid') {
  foreach ($k in 'ELEVENLABS_API_KEY', 'MESHY_API_KEY') {
    $set = [Environment]::GetEnvironmentVariable($k, 'User') -or [Environment]::GetEnvironmentVariable($k, 'Process')
    if (-not $set) {
      Write-Host "$k is not set. To set it for your user: [Environment]::SetEnvironmentVariable('$k', '<key>', 'User')"
    }
  }
}
Write-Host "Mode: $Mode (voice $Tts, budget `$$BudgetUsd per video, text-to-3D $textTo3d)."
if ($Tts -eq 'kokoro') { Write-Host 'The free Kokoro voice downloads its model (about 90 MB) on the first narration, and the word aligner (about 280 MB) too.' }
Write-Host ''
Write-Host 'Next: restart Codex, then install "Shortsmith" from the plugin browser (marketplace "shortsmith-local") - also after an update:'
Write-Host 'Codex keeps its own copy of the skills, and only clicking Install again refreshes it. See docs/TESTING-TOMORROW.md.'
