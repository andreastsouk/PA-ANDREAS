# Βγάζει κωδικό για να συνδεθεί μία συσκευή. Ισχύει 15 λεπτά και μία φορά.
$ErrorActionPreference = 'Stop'
try {
  $cfg = Get-Content (Join-Path $env:ProgramFiles 'AndreasHome\config.json') -Raw -Encoding UTF8 | ConvertFrom-Json
  $b = New-Object byte[] 8; $rng = [Security.Cryptography.RandomNumberGenerator]::Create(); $rng.GetBytes($b)
  $code = ([BitConverter]::ToUInt64($b, 0) % 100000000).ToString('00000000')
  $h = -join ([Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($code)) | ForEach-Object { $_.ToString('x2') })
  $until = [DateTimeOffset]::UtcNow.AddMinutes(15).ToUnixTimeMilliseconds()
  [IO.File]::WriteAllText((Join-Path $cfg.root '.andreas\keys\pair.json'), (@{ hash = $h; until = $until } | ConvertTo-Json), (New-Object Text.UTF8Encoding $false))
  $st = (& (Join-Path $env:ProgramFiles 'Tailscale\tailscale.exe') status --json | Out-String) | ConvertFrom-Json
  Write-Host ''; Write-Host '  Στη συσκευή: άνοιξε το Tailscale, και μετά Andreas Offline, «Ο υπολογιστής μου».'
  Write-Host ''; Write-Host "  Διεύθυνση:  $($st.Self.DNSName.TrimEnd('.'))" -ForegroundColor Green
  Write-Host "  Κωδικός:    $($code.Substring(0,4)) $($code.Substring(4))" -ForegroundColor Green
  Write-Host ''; Write-Host '  Ισχύει 15 λεπτά, για μία συσκευή.'
} catch { Write-Host "  Δεν βγήκε κωδικός: $($_.Exception.Message)" -ForegroundColor Red }
Read-Host '  Πάτα Enter για έξοδο' | Out-Null
