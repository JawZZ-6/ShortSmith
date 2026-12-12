# Machine checks shared by install-codex.ps1 and install-claude.ps1: Node and the build, the free extras (Poly Pizza,
# Blender) and the graphics card tier.

function Assert-ShortsmithRepo([Parameter(Mandatory)][string]$Repo) {
  # Throws when Node is missing or too old; warns when the install or the render pages are missing. Returns the server script.
  $node = Get-Command node -ErrorAction SilentlyContinue
  if (-not $node) { throw 'Node.js is not on PATH. Install Node.js 22.18 or newer, then run this again.' }
  $ver = [version]((& node -p 'process.versions.node').Trim())
  if ($ver -lt [version]'22.18.0') { throw "Node.js $ver is too old; shortsmith needs 22.18 or newer." }
  $server = Join-Path $Repo 'bin\shortsmith-mcp.js'
  if (-not (Test-Path $server)) { throw "Missing $server. Run this script from the shortsmith repo." }
  if (-not (Test-Path (Join-Path $Repo 'node_modules'))) { Write-Warning 'node_modules is missing: run "npm install" in the repo first.' }
  if (-not (Test-Path (Join-Path $Repo 'dist\render-page\index.html')) -or -not (Test-Path (Join-Path $Repo 'dist\bake\bake.js'))) {
    Write-Warning 'The render pages are not built: run "npm run build:page" in the repo first.'
  }
  return $server
}

function Set-ShortsmithMachine([ValidateSet('free', 'paid')][string]$Mode = 'free') {
  # Poly Pizza (free artist-made models) needs a free key in any mode.
  $pp = [Environment]::GetEnvironmentVariable('POLYPIZZA_API_KEY', 'User') -or [Environment]::GetEnvironmentVariable('POLYPIZZA_API_KEY', 'Process')
  if (-not $pp) {
    Write-Host 'POLYPIZZA_API_KEY is not set (free Poly Pizza models stay off). Get a free key at https://poly.pizza/settings/api, then:'
    Write-Host "  [Environment]::SetEnvironmentVariable('POLYPIZZA_API_KEY', '<key>', 'User')   and run this script again."
  } else {
    Write-Host 'Poly Pizza: key found (free artist-made models on).'
  }

  # Blender (free) prepares J's world and builds smoother, crafted props.
  $blender = Get-ChildItem -Path "$env:ProgramFiles\Blender Foundation\*\blender.exe" -ErrorAction SilentlyContinue | Select-Object -Last 1
  if (-not $blender -and -not $env:SHORTSMITH_BLENDER -and -not (Get-Command blender -ErrorAction SilentlyContinue)) {
    Write-Host 'Blender not found (crafted Blender models stay off). It is free: winget install BlenderFoundation.Blender'
  } else {
    Write-Host 'Blender: found (crafted Blender models on).'
  }

  # Graphics card: a dedicated card (Radeon RX, GeForce/RTX, Arc...) handles several times more triangles and bigger
  # textures before previews and renders slow down or crash. Onboard graphics keep the lower limits.
  $gpus = @(Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue | ForEach-Object { $_.Name })
  $dedicated = $gpus | Where-Object { $_ -match 'Radeon RX|Radeon Pro|GeForce|RTX|Quadro|Arc A|Arc B' } | Select-Object -First 1
  $tier = if ($dedicated) { 'high' } else { 'standard' }
  [Environment]::SetEnvironmentVariable('SHORTSMITH_GPU_TIER', $tier, 'User')
  $env:SHORTSMITH_GPU_TIER = $tier
  if ($dedicated) {
    Write-Host "Graphics: $dedicated (dedicated card: higher model-size limits, 200k triangles a model and 2M a scene)."
  } else {
    Write-Host "Graphics: $(if ($gpus) { $gpus -join ', ' } else { 'unknown' }) (onboard: model-size limits 50k triangles a model, 500k a scene)."
  }

  # API keys: only needed in paid mode.
  if ($Mode -eq 'paid') {
    foreach ($k in 'ELEVENLABS_API_KEY', 'MESHY_API_KEY') {
      $set = [Environment]::GetEnvironmentVariable($k, 'User') -or [Environment]::GetEnvironmentVariable($k, 'Process')
      if (-not $set) {
        Write-Host "$k is not set. To set it for your user: [Environment]::SetEnvironmentVariable('$k', '<key>', 'User')"
      }
    }
  }
}

Export-ModuleMember -Function Assert-ShortsmithRepo, Set-ShortsmithMachine
