# Docket from nothing on Windows, for one user, no admin (docs/agents/pc-setup.md "From nothing").
#
#   irm https://github.com/LandonDev/docket/releases/latest/download/install.ps1 | iex
#
# It reads the newest release's latest.yml, downloads its installer, checks the installer's sha512
# against the feed, runs it silently per user (%LOCALAPPDATA%\Programs\Docket) and opens Docket with
# the setup link, so the setup dialog opens on it. The link comes from a file named by
# DOCKET_SETUP_LINK_FILE (read, then deleted), else DOCKET_SETUP_LINK, else it is asked for; none
# means install only. The link is a secret: this script never prints it and passes it to Docket alone.
# An install already there is used as it is: Docket itself refuses a link once it is linked.
#
# DOCKET_RELEASE_URL names another feed (a proof's); DOCKET_NO_OPEN=1 installs without opening.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Releases = if ($env:DOCKET_RELEASE_URL) { $env:DOCKET_RELEASE_URL.TrimEnd('/') } else { 'https://github.com/LandonDev/docket/releases/latest/download' }

# A throw, never exit: under `irm | iex` an exit would close his PowerShell window.
function Fail([string]$Why) {
  throw "Docket was not installed: $Why"
}

# The link, from a file (deleted at once), the environment, or a prompt; never echoed.
$Link = ''
if ($env:DOCKET_SETUP_LINK_FILE -and (Test-Path -LiteralPath $env:DOCKET_SETUP_LINK_FILE)) {
  $Link = (Get-Content -LiteralPath $env:DOCKET_SETUP_LINK_FILE -TotalCount 1).Trim()
  Remove-Item -LiteralPath $env:DOCKET_SETUP_LINK_FILE -Force
} elseif ($env:DOCKET_SETUP_LINK) {
  $Link = $env:DOCKET_SETUP_LINK.Trim()
} elseif (-not $env:DOCKET_NO_OPEN -and [Environment]::UserInteractive -and -not [Console]::IsInputRedirected) {
  $Secure = Read-Host -AsSecureString 'Paste the setup link (or press Return to install only)'
  $Link = [Net.NetworkCredential]::new('', $Secure).Password.Trim()
}
if ($Link -and $Link -notmatch '^https://[^/]+/setup#v1\.' -and -not ($env:DOCKET_RELEASE_URL -and $Link -match '^http://[^/]+/setup#v1\.')) {
  Fail 'that is not a setup link. Copy the whole link from your Mac.'
}

# A yml feed's key: `path: ...`, `sha512: ...`.
function Yml([string]$Text, [string]$Key) {
  $m = [regex]::Match($Text, "(?m)^${Key}:\s*['""]?([^'""\r\n]+)")
  if ($m.Success) { $m.Groups[1].Value.Trim() } else { '' }
}

# The installed app: an install from before the rename keeps the TempCode folder.
function Find-Docket {
  foreach ($dir in 'Docket', 'TempCode') {
    foreach ($exe in 'Docket', 'TempCode') {
      $path = Join-Path $env:LOCALAPPDATA "Programs\$dir\$exe.exe"
      if (Test-Path -LiteralPath $path) { return $path }
    }
  }
  return $null
}

$App = Find-Docket
if ($App) {
  Write-Host 'Docket is installed already.'
} else {
  $Work = Join-Path ([IO.Path]::GetTempPath()) ("docket-install-" + [Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $Work | Out-Null
  try {
    try { $Feed = (Invoke-WebRequest -UseBasicParsing -Uri "$Releases/latest.yml").Content } catch { Fail 'the newest release has no Windows build yet.' }
    if ($Feed -is [byte[]]) { $Feed = [Text.Encoding]::UTF8.GetString($Feed) }
    $Name = Yml $Feed 'path'
    $Want = Yml $Feed 'sha512'
    $Version = Yml $Feed 'version'
    if (-not $Name.EndsWith('.exe') -or -not $Want) { Fail 'the newest release names no installer.' }
    Write-Host "Downloading Docket $Version..."
    $Setup = Join-Path $Work $Name
    try { Invoke-WebRequest -UseBasicParsing -Uri "$Releases/$Name" -OutFile $Setup } catch { Fail 'the download failed.' }
    $Sha = [Security.Cryptography.SHA512]::Create()
    $Stream = [IO.File]::OpenRead($Setup)
    try { $Got = [Convert]::ToBase64String($Sha.ComputeHash($Stream)) } finally { $Stream.Dispose() }
    if ($Got -ne $Want) { Fail "the download does not match the release's checksum." }
    # NSIS, per user: /S is silent, and nothing asks for an admin.
    $Run = Start-Process -FilePath $Setup -ArgumentList '/S' -PassThru -Wait
    if ($Run.ExitCode -ne 0) { Fail "the installer ended with code $($Run.ExitCode)." }
    $App = Find-Docket
    if (-not $App) { Fail 'the installer ran, but Docket is not where it installs.' }
    Write-Host "Installed Docket $Version."
  } finally {
    Remove-Item -LiteralPath $Work -Recurse -Force -ErrorAction SilentlyContinue
  }
}

if (-not $env:DOCKET_NO_OPEN) {
  if ($Link) {
    Start-Process -FilePath $App -ArgumentList "--setup-link=$Link"
    Write-Host 'Docket opens with the setup link. Press Set up on this computer, then Allow on your Mac.'
  } else {
    Start-Process -FilePath $App
  }
}
