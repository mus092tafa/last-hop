# Installs Last Hop and everything it needs (Git, Node.js, Docker Desktop) on Windows 10/11:
#   irm https://raw.githubusercontent.com/mus092tafa/last-hop/main/install.ps1 | iex
# Run it again to update. Settings: $env:NETGAME_DIR, $env:NETGAME_REPO, $env:NETGAME_SKIP_DOCKER = 1
# Plain ASCII on purpose: Windows PowerShell 5.1 misreads other characters.
& {
  $ErrorActionPreference = 'Stop'
  $repo = if ($env:NETGAME_REPO) { $env:NETGAME_REPO } else { 'https://github.com/mus092tafa/last-hop.git' }
  $dir = if ($env:NETGAME_DIR) { $env:NETGAME_DIR } else { Join-Path $env:LOCALAPPDATA 'Programs\netgame' }

  function Write-Step($text) { Write-Host "> $text" -ForegroundColor Cyan }
  function Test-Tool($name) { [bool](Get-Command $name -ErrorAction SilentlyContinue) }
  # Programs installed a moment ago are on the saved PATH, not yet on this window's PATH.
  function Update-Path {
    $saved = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
    $env:Path = (($env:Path + ';' + $saved) -split ';' | Where-Object { $_ } | Select-Object -Unique) -join ';'
  }
  function Install-Package($id, $name) {
    if (-not (Test-Tool winget)) { throw "winget is missing. Install 'App Installer' from the Microsoft Store, then run this again." }
    Write-Step "Installing $name (Windows may ask for permission)..."
    winget install --id $id --exact --source winget --accept-package-agreements --accept-source-agreements
    if ($LASTEXITCODE -ne 0) { throw "Installing $name failed (winget exit code $LASTEXITCODE)." }
    Update-Path
  }
  function Test-Node {
    if (-not (Test-Tool node)) { return $false }
    return [int]((node -p 'process.versions.node') -split '\.')[0] -ge 20
  }

  if (-not (Test-Tool git)) { Install-Package 'Git.Git' 'Git' }
  if (-not (Test-Node)) { Install-Package 'OpenJS.NodeJS.LTS' 'Node.js' }
  if (-not (Test-Node)) { throw 'Node.js 20 or newer is needed, but an older one comes first on your PATH. Remove it and run this again.' }

  $newDocker = $false
  $dockerDesktop = Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe'
  if (-not $env:NETGAME_SKIP_DOCKER -and -not (Test-Tool docker) -and -not (Test-Path $dockerDesktop)) {
    Install-Package 'Docker.DockerDesktop' 'Docker Desktop'
    $newDocker = $true
  }

  if (Test-Path (Join-Path $dir '.git')) {
    Write-Step "Updating the game in $dir..."
    git -C $dir checkout --quiet -- package-lock.json # npm edits this file by itself
    git -C $dir pull --ff-only --quiet
    if ($LASTEXITCODE -ne 0) { throw "Couldn't update $dir (are there local changes?)." }
  } elseif ((Test-Path $dir) -and (Get-ChildItem $dir -Force | Select-Object -First 1)) {
    throw "$dir already exists and isn't the game. Choose another folder with `$env:NETGAME_DIR."
  } else {
    Write-Step "Downloading the game to $dir..."
    git clone --quiet --depth 1 $repo $dir
    if ($LASTEXITCODE -ne 0) { throw 'Downloading the game failed.' }
  }

  node (Join-Path $dir 'bin\netgame.mjs') install
  if ($LASTEXITCODE -ne 0) { throw 'Setting up the game failed (see above).' }

  Write-Host ''
  if ($newDocker) {
    Write-Host 'Docker Desktop is new on this computer. If it asks, accept its terms and restart Windows once.' -ForegroundColor Yellow
  }
  Write-Host 'Installed. Open a new terminal and run:  lasthop start' -ForegroundColor Green
}
