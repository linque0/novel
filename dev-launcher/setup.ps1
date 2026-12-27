$ErrorActionPreference = 'Stop'

$launcherDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$repoRoot = Split-Path -Parent $launcherDir
$sourcePath = Join-Path $launcherDir 'Program.cs'
$outExe = Join-Path $launcherDir 'ReverieDevLauncher.exe'
$iconPath = Join-Path $repoRoot 'build\icon.ico'

$cscCandidates = @(
    "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe",
    "$env:WINDIR\Microsoft.NET\Framework\v4.0.30319\csc.exe"
)
$cscExe = $cscCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $cscExe) {
    throw 'Could not locate .NET Framework 4.x csc.exe compiler.'
}

if (-not (Test-Path $sourcePath)) {
    throw "Source file not found: $sourcePath"
}

# Stop running launcher/dev session if exe is locked before recompiling
$runningLauncher = Get-Process -Name 'ReverieDevLauncher' -ErrorAction SilentlyContinue
if ($runningLauncher) {
    Write-Host 'Stopping active ReverieDevLauncher session before recompiling...'
    if (Test-Path $outExe) {
        $stopProc = Start-Process -FilePath $outExe -ArgumentList '--stop', '--quiet' -Wait -PassThru
        Start-Sleep -Milliseconds 600
    }
    Get-Process -Name 'ReverieDevLauncher' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    Start-Sleep -Milliseconds 300
}

$cscArgs = @(
    '/nologo',
    '/target:winexe',
    '/platform:x64',
    '/optimize+',
    '/codepage:65001',
    '/utf8output',
    "/out:$outExe",
    '/r:System.dll',
    '/r:System.Core.dll',
    '/r:System.Drawing.dll',
    '/r:System.Management.dll',
    '/r:System.Windows.Forms.dll'
)

if (Test-Path $iconPath) {
    $cscArgs += "/win32icon:$iconPath"
}
$cscArgs += $sourcePath

Write-Host "Compiling $outExe ..."
$compileOutput = & $cscExe @cscArgs 2>&1
if ($LASTEXITCODE -ne 0) {
    $compileOutput | ForEach-Object { Write-Host $_ }
    throw "csc.exe failed with exit code $LASTEXITCODE"
}

Write-Host 'Creating Desktop shortcut and registering Taskbar Jump List...'
$installProc = Start-Process -FilePath $outExe -ArgumentList '--install-shortcut' -Wait -PassThru
if ($installProc.ExitCode -ne 0) {
    throw "Failed to install shortcut (exit code $($installProc.ExitCode))"
}

$desktopDir = [Environment]::GetFolderPath('DesktopDirectory')
$shortcutFile = Join-Path $desktopDir ([char]0x7A7A + [char]0x60F3 + [char]0x4E66 + [char]0x5178 + ' Dev.lnk')
Write-Host "Done!"
Write-Host "  Launcher: $outExe"
Write-Host "  Shortcut: $shortcutFile"
