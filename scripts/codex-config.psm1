# Pure text transforms for ~/.codex/config.toml, used by install-codex.ps1.
# Nothing here touches the disk, so it can be unit-tested (test/plugin/package.test.ts).

$script:BlockStart = '# >>> shortsmith'
$script:BlockEnd = '# <<< shortsmith'
$script:Granular = 'approval_policy = { granular = { sandbox_approval = true, rules = true, mcp_elicitations = true, request_permissions = true, skill_approval = true } }'

function ConvertTo-TomlString([string]$Value) {
  # A literal string ('...') keeps Windows backslashes as they are; fall back to a basic string if it holds a quote.
  if ($Value -notmatch "'" -and $Value -notmatch "[\r\n]") { return "'$Value'" }
  return '"' + ($Value -replace '\\', '\\' -replace '"', '\"') + '"'
}

function Remove-ShortsmithBlocks([string]$Text) {
  # Removes every block this script wrote earlier (between the >>> and <<< marker lines).
  $pattern = '(?ms)^' + [regex]::Escape($script:BlockStart) + '[^\n]*\n.*?^' + [regex]::Escape($script:BlockEnd) + '[^\n]*(\r?\n)?'
  return [regex]::Replace($Text, $pattern, '')
}

function Update-ShortsmithCodexConfig {
  <#
    Returns @{ Text; Warnings } where Text is the config with shortsmith's managed blocks (re)written:
    - at the top, approval_policy with granular mcp_elicitations = true (TOML top-level keys must precede every table)
    - at the end, [mcp_servers.shortsmith] with its env, and the plugin override that turns off the plugin's own
      copy of the server (this config.toml entry is the one that runs).
    Running it again on its own output changes nothing.
  #>
  param(
    [AllowEmptyString()][string]$Text = '',
    [Parameter(Mandatory)][string]$ServerScript,
    [Parameter(Mandatory)][string]$ShortsmithHome,
    # Free mode by default: local Kokoro voice, no spending, no text-to-3D.
    [string]$Tts = 'kokoro',
    [string]$BudgetUsd = '0',
    [string]$TextTo3d = 'off'
  )
  $warnings = New-Object System.Collections.Generic.List[string]
  if ($null -eq $Text) { $Text = '' }
  $nl = if ($Text -match "`r`n") { "`r`n" } else { "`n" }
  $t = Remove-ShortsmithBlocks $Text

  if ($t -match '(?m)^\s*\[\s*mcp_servers\s*\.\s*"?shortsmith"?\s*[\].]') {
    throw 'config.toml already has [mcp_servers.shortsmith] outside the block this script manages. Delete that section (the backup keeps a copy), then run the script again.'
  }
  if ($t -match '(?m)^\s*\[\s*plugins\s*\.\s*"shortsmith"\s*\.\s*mcp_servers') {
    throw 'config.toml already has [plugins."shortsmith".mcp_servers...] outside the block this script manages. Delete that section, then run the script again.'
  }

  # Split into the top-level part (before the first [table] / [[array]] header) and the rest.
  $m = [regex]::Match($t, '(?m)^\s*\[')
  $head = if ($m.Success) { $t.Substring(0, $m.Index) } else { $t }
  $rest = if ($m.Success) { $t.Substring($m.Index) } else { '' }

  $addPolicy = $true
  if ($t -match '(?m)^\s*\[\s*approval_policy') {
    $addPolicy = $false
    $warnings.Add('approval_policy is written as a [approval_policy...] table, which this script does not edit. Make sure it has granular mcp_elicitations = true, or shortsmith cannot ask you to approve steps.')
  } else {
    $existing = [regex]::Matches($head, '(?m)^[ \t]*approval_policy[ \t]*=.*$')
    if ($existing.Count -gt 0) {
      $line = $existing[0].Value
      if ($line -match 'granular') {
        $addPolicy = $false
        if ($line -notmatch 'mcp_elicitations\s*=\s*true') {
          $warnings.Add('approval_policy is already granular but does not set mcp_elicitations = true. Set it to true, or shortsmith cannot ask you to approve steps.')
        }
      } else {
        $head = [regex]::Replace($head, '(?m)^([ \t]*approval_policy[ \t]*=.*)$', '# (replaced by shortsmith) $1')
      }
    }
  }
  if ($rest -match '(?m)^\s*approval_policy\s*=') {
    $warnings.Add('A table (for example a [profiles.*] section) sets its own approval_policy. When you use it, give it granular mcp_elicitations = true too.')
  }

  $top = ''
  if ($addPolicy) {
    $top = (@(
        "$($script:BlockStart) approval (managed by scripts/install-codex.ps1)",
        '# Lets shortsmith ask you, not the model, to approve each step and each paid call.',
        $script:Granular,
        "$($script:BlockEnd) approval",
        ''
      ) -join $nl)
  }

  $block = (@(
      "$($script:BlockStart) server (managed by scripts/install-codex.ps1)",
      '[mcp_servers.shortsmith]',
      'command = "node"',
      "args = [$(ConvertTo-TomlString $ServerScript)]",
      'startup_timeout_sec = 30',
      '# Renders take minutes.',
      'tool_timeout_sec = 1800',
      '# Run shortsmith''s tools without Codex''s own "allow this tool?" prompt. shortsmith still asks you itself at the',
      '# checkpoints that matter (script, storyboard, final render, anything paid); deleting a library asset still asks.',
      'default_tools_approval_mode = "auto"',
      '# Forwarded from your environment; never written here.',
      'env_vars = ["ELEVENLABS_API_KEY", "MESHY_API_KEY", "POLYPIZZA_API_KEY", "SHORTSMITH_BLENDER", "SHORTSMITH_GPU_TIER", "SHORTSMITH_CHECKPOINT_FORMS"]',
      '',
      '[mcp_servers.shortsmith.env]',
      "SHORTSMITH_HOME = $(ConvertTo-TomlString $ShortsmithHome)",
      "SHORTSMITH_TTS = $(ConvertTo-TomlString $Tts)",
      "SHORTSMITH_BUDGET_USD = $(ConvertTo-TomlString $BudgetUsd)",
      "SHORTSMITH_TEXT_TO_3D = $(ConvertTo-TomlString $TextTo3d)",
      '',
      '# The plugin bundles the same server; this config.toml entry is the one that runs.',
      '[plugins."shortsmith".mcp_servers.shortsmith]',
      'enabled = false',
      "$($script:BlockEnd) server",
      ''
    ) -join $nl)

  $body = $head + $rest
  if ($body.Length -gt 0 -and -not $body.EndsWith("`n")) { $body += $nl }
  if ($body.Length -gt 0 -and -not $body.EndsWith("$nl$nl")) { $body += $nl }
  return @{ Text = $top + $body + $block; Warnings = $warnings.ToArray() }
}

function New-ShortsmithPluginMcpJson([string]$ServerScript) {
  # The plugin's mcp.json with an absolute path: Codex copies the plugin into its cache, so a relative path would break.
  $doc = [ordered]@{
    '$schema'  = 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json'
    mcpServers = [ordered]@{ shortsmith = [ordered]@{ type = 'stdio'; command = 'node'; args = @($ServerScript) } }
  }
  return ($doc | ConvertTo-Json -Depth 5)
}

Export-ModuleMember -Function Update-ShortsmithCodexConfig, New-ShortsmithPluginMcpJson
