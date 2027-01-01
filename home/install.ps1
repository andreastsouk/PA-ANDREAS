# Εγκατάσταση του Andreas Home. Τρέχει μία φορά, ως διαχειριστής. Δεν σβήνει κανένα αρχείο σου.
param([string]$Root = 'C:\Andreas', [int]$Port = 8787)
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$ProgressPreference = 'SilentlyContinue'
$Dir = Join-Path $env:ProgramFiles 'AndreasHome'
$Node = 'v26.15.1'
function Step($t) { Write-Host ''; Write-Host "  $t" -ForegroundColor Yellow }
function Stop-Here($t) { Write-Host ''; Write-Host "  $t" -ForegroundColor Red; Read-Host '  Πάτα Enter για έξοδο' | Out-Null; exit 1 }
function Sha($t) { $h = [Security.Cryptography.SHA256]::Create(); -join ($h.ComputeHash([Text.Encoding]::UTF8.GetBytes($t)) | ForEach-Object { $_.ToString('x2') }) }
function Save-Text($path, $text) { [IO.File]::WriteAllText($path, $text, (New-Object Text.UTF8Encoding $false)) }
function Ts { & $script:Tailscale @args; if ($LASTEXITCODE) { throw "tailscale $($args[0])" } }

try {
  $me = New-Object Security.Principal.WindowsPrincipal ([Security.Principal.WindowsIdentity]::GetCurrent())
  if (-not $me.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { Stop-Here 'Άνοιξέ το με διπλό κλικ στο «Εγκατάσταση.cmd» και πάτα «Ναι».' }

  Step '1. Έλεγχος του Tailscale'
  $Tailscale = Join-Path $env:ProgramFiles 'Tailscale\tailscale.exe'
  if (-not (Test-Path $Tailscale)) { Start-Process 'https://tailscale.com/download/windows'; Stop-Here 'Εγκατάστησε πρώτα το Tailscale από τη σελίδα που άνοιξε, συνδέσου, και ξανατρέξε αυτό.' }
  $st = (& $Tailscale status --json | Out-String) | ConvertFrom-Json
  if ($st.BackendState -ne 'Running') { Stop-Here 'Άνοιξε το Tailscale, συνδέσου στον λογαριασμό σου, και ξανατρέξε αυτό.' }
  $Name = $st.Self.DNSName.TrimEnd('.')
  Ts set --unattended=true

  Step '2. Το πρόγραμμα'
  New-Item -ItemType Directory -Force $Dir | Out-Null
  Stop-ScheduledTask -TaskName 'AndreasHome' -ErrorAction SilentlyContinue
  Start-Sleep 2
  if (-not (Test-Path "$Dir\node.exe") -or (& "$Dir\node.exe" --version) -ne $Node) {
    $zip = Join-Path $env:TEMP "node-$Node.zip"; $base = "https://nodejs.org/dist/$Node"
    Invoke-WebRequest -UseBasicParsing "$base/node-$Node-win-x64.zip" -OutFile $zip
    if ((Get-FileHash $zip -Algorithm SHA256).Hash -ne 'D2547F11D5F9B9D227C73AE32CE7C47EA9ACFDF1FE77421268909C5E0C37DE1E') { Remove-Item $zip; Stop-Here 'Το αρχείο που κατέβηκε δεν είναι το σωστό. Δοκίμασε ξανά.' }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $z = [IO.Compression.ZipFile]::OpenRead($zip)
    try { [IO.Compression.ZipFileExtensions]::ExtractToFile(($z.Entries | Where-Object FullName -eq "node-$Node-win-x64/node.exe"), "$Dir\node.exe", $true) } finally { $z.Dispose() }
    Remove-Item $zip
  }
  foreach ($f in 'server.js', 'store.js', 'extract.js', 'vendor') { Copy-Item (Join-Path $PSScriptRoot $f) $Dir -Recurse -Force }

  Step '3. Ο φάκελος με τα αρχεία σου'
  New-Item -ItemType Directory -Force "$Root\.andreas\keys" | Out-Null
  (Get-Item "$Root\.andreas" -Force).Attributes = 'Directory,Hidden'
  # *S-1-5-18 σύστημα, *S-1-5-32-544 διαχειριστές, *S-1-5-19 ο λογαριασμός του προγράμματος, που δεν έχει άλλα δικαιώματα
  $user = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  & icacls $Root /inheritance:r /grant '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-19:(OI)(CI)M' "*${user}:(OI)(CI)F" | Out-Null
  if ($LASTEXITCODE) { throw 'δικαιώματα φακέλου' }
  Write-Host "  Τα αρχεία σου θα μπαίνουν στο $Root. Ό,τι βάλεις εκεί με το χέρι, θα το βρίσκει και αυτό."

  $old = $null; if (Test-Path "$Dir\config.json") { $old = Get-Content "$Dir\config.json" -Raw -Encoding UTF8 | ConvertFrom-Json }
  $disks = @(Get-Volume | Where-Object { $_.DriveLetter -and $_.DriveType -in 'Fixed', 'Removable' -and "$($_.DriveLetter):" -ne $env:SystemDrive -and $_.Size -gt 30GB })
  $Backup = ''; if ($old) { $Backup = $old.backup }
  if ($disks.Count) {
    Write-Host ''; Write-Host '  Δίσκοι για τα αντίγραφα:'; $disks | ForEach-Object { Write-Host ("    {0}:  {1}  {2:N0} GB ελεύθερα" -f $_.DriveLetter, $_.FileSystemLabel, ($_.SizeRemaining / 1GB)) }
    $l = (Read-Host '  Γράψε το γράμμα του δίσκου (ή Enter για να μείνει όπως είναι)').Trim(': ').ToUpper()
    if ($l) { if ($disks.DriveLetter -notcontains $l) { Stop-Here 'Δεν υπάρχει αυτός ο δίσκος στη λίστα.' }; $Backup = "${l}:\Andreas αντίγραφο" }
  } else { Write-Host '  Δεν βρήκα δεύτερο δίσκο. Σύνδεσέ τον όποτε θέλεις και ξανατρέξε αυτό.' }
  if ($Backup -and (Test-Path (Split-Path $Backup -Qualifier))) { New-Item -ItemType Directory -Force $Backup | Out-Null; & icacls $Backup /grant '*S-1-5-19:(OI)(CI)M' | Out-Null }

  Step '4. Το κλειδί'
  $hash = ''; if ($old) { $hash = $old.keyHash }
  $key = ''
  if (-not $hash -or (Read-Host '  Υπάρχει ήδη κλειδί. Γράψε «νέο» για καινούργιο, ή Enter για να μείνει') -eq 'νέο') {
    $b = New-Object byte[] 32; $rng = [Security.Cryptography.RandomNumberGenerator]::Create(); $rng.GetBytes($b)
    $key = [Convert]::ToBase64String($b).TrimEnd('=').Replace('+', '-').Replace('/', '_'); $hash = Sha $key
  }
  Save-Text "$Dir\config.json" (@{ root = $Root; backup = $Backup; keyHash = $hash; port = $Port } | ConvertTo-Json)

  Step '5. Να ξεκινά μόνο του'
  $a = New-ScheduledTaskAction -Execute "$Dir\node.exe" -Argument "`"$Dir\server.js`" `"$Dir\config.json`"" -WorkingDirectory $Dir
  $p = New-ScheduledTaskPrincipal -UserId 'S-1-5-19' -LogonType ServiceAccount
  $s = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero)
  Register-ScheduledTask -TaskName 'AndreasHome' -Action $a -Principal $p -Settings $s -Trigger (New-ScheduledTaskTrigger -AtStartup) -Force | Out-Null
  Start-ScheduledTask -TaskName 'AndreasHome'
  & powercfg /change standby-timeout-ac 0; & powercfg /change hibernate-timeout-ac 0
  $up = $false; foreach ($i in 1..20) { Start-Sleep 1; try { $c = New-Object Net.Sockets.TcpClient; $c.Connect('127.0.0.1', $Port); $c.Close(); $up = $true; break } catch { } }
  if (-not $up) { Stop-Here "Το πρόγραμμα δεν ξεκίνησε. Στείλε μου φωτογραφία αυτού του παραθύρου." }

  Step '6. Οι δύο πόρτες'
  Write-Host '  Αν εμφανιστεί σύνδεσμος, άνοιξέ τον και πάτα «Enable». Μετά συνεχίζει μόνο του.'
  Ts serve --bg --yes --https=8443 "http://127.0.0.1:$($Port + 1)"
  Ts funnel --bg --yes --https=443 "http://127.0.0.1:$Port"

  Write-Host ''; Write-Host '  ΕΤΟΙΜΟ' -ForegroundColor Green
  Write-Host ''; Write-Host '  Στο Claude: Ρυθμίσεις, Connectors, Add custom connector.'
  Write-Host '    Όνομα:      Andreas Home'
  Write-Host "    Διεύθυνση:  https://$Name/mcp"
  Write-Host '    Κεφαλίδα (header): Authorization'
  if ($key) {
    Write-Host "    Τιμή:       Bearer $key"
    Write-Host ''; Write-Host '  Η τιμή είναι το μυστικό κλειδί. Βάλ'' την μόνο στο Claude. Μην τη στείλεις πουθενά, ούτε σε φωτογραφία.' -ForegroundColor Yellow
    Write-Host '  Δεν θα ξαναφανεί. Αν τη χάσεις, ξανατρέξε αυτό και γράψε «νέο».'
  } else { Write-Host '    Τιμή:       αυτή που έχεις ήδη βάλει' }
  Write-Host ''; Write-Host '  Για κινητό, tablet και το Offline του υπολογιστή: τρέξε το «Σύνδεση συσκευής.cmd».'
  Read-Host '  Πάτα Enter όταν τελειώσεις' | Out-Null
  Clear-Host
} catch { Stop-Here "Κάτι δεν πήγε καλά: $($_.Exception.Message)" }
