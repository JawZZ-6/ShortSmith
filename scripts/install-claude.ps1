<#
.SYNOPSIS
  Installs ShortSmith as a Claude Code plugin, so Claude Code can make videos with it.

.DESCRIPTION
  1. Checks Node, npm install and the built render pages.
  2. Adds shortsmith's entries to Claude Code's user settings (~/.claude/settings.json, backed up first):
     - every shortsmith tool runs without a Claude Code prompt, except asset_remove (it deletes from the library)
     - SHORTSMITH_HOME, the voice, the per-video budget and text-to-3D (free mode by default)
     - a 2-hour idle limit for one tool call, so a long final render is not cut off
     ShortSmith's own approval forms (script, storyboard, final render, paid spends) still appear.
  3. Registers this repo as the local plugin marketplace "shortsmith-local" and installs the "shortsmith" plugin
     from it. Claude Code reads the plugin from this folder, so a later git pull updates it: start a new
     Claude Code session (or run /reload-plugins) to pick it up.
  4. Checks Poly Pizza and Blender, and records the graphics card tier.
  Running it again refreshes its own entries and changes nothing else. Use -DryRun to see the settings first.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\install-claude.ps1
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\install-claude.ps1 -Mode paid -BudgetUsd 2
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
  # Claude Code's user settings file.
  [string]$ClaudeSettings = (Join-Path $(if ($env:CLAUDE_CONFIG_DIR) { $env:CLAUDE_CONFIG_DIR } else { Join-Path $HOME '.claude' }) 'settings.json'),
  # Skip `claude plugin marketplace add` and `claude plugin install`.
  [switch]$SkipPlugin,
  # Print the new settings and change nothing.
  [switch]$DryRun
)
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
Import-Module (Join-Path $PSScriptRoot 'shortsmith-machine.psm1') -Force
$null = Assert-ShortsmithRepo $repo

# Claude Code settings (pure merge in scripts/claude-settings.ts)
$settingsArgs = @((Join-Path $repo 'scripts\claude-settings.ts'), '--file', $ClaudeSettings, '--home', $ShortsmithHome, '--mode', $Mode)
if ($Tts) { $settingsArgs += @('--tts', $Tts) }
if ($BudgetUsd) { $settingsArgs += @('--budget', $BudgetUsd) }
if ($DryRun) { $settingsArgs += '--dry-run' }
& node @settingsArgs
if ($LASTEXITCODE -ne 0) { throw "Could not update $ClaudeSettings (see the message above)." }
if ($DryRun) { return }
if (-not (Test-Path $ShortsmithHome)) { New-Item -ItemType Directory -Path $ShortsmithHome | Out-Null }

# Plugin
if (-not $SkipPlugin) {
  if (Get-Command claude -ErrorAction SilentlyContinue) {
    & claude plugin marketplace add $repo
    if ($LASTEXITCODE -ne 0) { Write-Warning "claude plugin marketplace add failed (exit $LASTEXITCODE). It may already be added; continuing." }
    & claude plugin install 'shortsmith@shortsmith-local'
    if ($LASTEXITCODE -ne 0) { Write-Warning "claude plugin install failed (exit $LASTEXITCODE). In Claude Code, run: /plugin install shortsmith@shortsmith-local" }
  } else {
    Write-Warning "claude is not on PATH. In Claude Code, run: /plugin marketplace add `"$repo`"  then  /plugin install shortsmith@shortsmith-local"
  }
}

Set-ShortsmithMachine -Mode $Mode
Write-Host "Mode: $Mode. The free Kokoro voice downloads its model (about 90 MB) on the first narration, and the word aligner (about 280 MB) too."
Write-Host ''
Write-Host 'Next: open a NEW terminal (so it sees SHORTSMITH_GPU_TIER), run "claude" in the folder where you keep your videos, and ask:'
Write-Host '  "Make a short about ..."   (run /mcp to check that plugin:shortsmith:shortsmith is connected)'
Write-Host 'Approval forms only appear in an interactive Claude Code session, not with claude -p.'
Write-Host 'After a git pull: npm install, npm run build:page, then start a new Claude Code session. See docs/claude-code-setup.md.'
