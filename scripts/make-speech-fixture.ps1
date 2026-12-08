# Generates test/fixtures/speech/hello.wav + words.json with the Windows built-in voice (System.Speech, free, offline).
# The reference word timings come from the synthesizer's SpeakProgress events (start of each word).
# Run once from the repo root: powershell -NoProfile -File scripts/make-speech-fixture.ps1
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$text = 'The quick brown fox jumps over the lazy dog near the quiet river bank.'
$dir = Join-Path $PSScriptRoot '..\test\fixtures\speech'
New-Item -ItemType Directory -Force $dir | Out-Null
$wav = Join-Path $dir 'hello.wav'
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
$synth.Rate = 0
$format = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
$synth.SetOutputToWaveFile($wav, $format)
$script:words = New-Object System.Collections.ArrayList
Register-ObjectEvent -InputObject $synth -EventName SpeakProgress -SourceIdentifier ssProgress | Out-Null
$synth.Speak($text)
$synth.SetOutputToNull()
Start-Sleep -Milliseconds 200
foreach ($e in Get-Event -SourceIdentifier ssProgress) {
  [void]$script:words.Add([ordered]@{ text = $e.SourceEventArgs.Text; start = [math]::Round($e.SourceEventArgs.AudioPosition.TotalSeconds, 3) })
  Remove-Event -EventIdentifier $e.EventIdentifier
}
Unregister-Event -SourceIdentifier ssProgress
$synth.Dispose()
$out = [ordered]@{ text = $text; voice = 'Windows System.Speech default voice'; words = $script:words }
$out | ConvertTo-Json -Depth 4 | Set-Content -Encoding utf8 (Join-Path $dir 'words.json')
Write-Output "wrote $wav and words.json ($($script:words.Count) words)"
