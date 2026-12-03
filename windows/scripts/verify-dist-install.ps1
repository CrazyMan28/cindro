<#
Verify that the ACTUAL installed application contains the complete staged release,
including launchers, frozen engine modules, isolation helpers and Qt assets.
This compares bytes, not just file existence/version labels. It never reads config.
#>
param(
    [Parameter(Mandatory=$true)] [string]$Payload,
    [Parameter(Mandatory=$true)] [string]$Installed
)
$ErrorActionPreference = 'Stop'
$sourceRoot = (Resolve-Path $Payload).Path.TrimEnd('\')
$targetRoot = (Resolve-Path $Installed).Path.TrimEnd('\')
foreach ($required in @('jarvisd.exe', 'cindro-sidebar.exe', 'engine\jarvis-engine.exe',
                        'jarvis-launch.vbs', 'isolation\sandbox\bootstrap.ps1',
                        'paired-chrome\manifest.json', 'paired-chrome\managed.js')) {
    if (-not (Test-Path (Join-Path $sourceRoot $required) -PathType Leaf)) {
        throw "The staged release is missing required runtime support: $required"
    }
}
$count = 0
Get-ChildItem $sourceRoot -Recurse -File | ForEach-Object {
    $relative = $_.FullName.Substring($sourceRoot.Length + 1)
    $target = Join-Path $targetRoot $relative
    if (-not (Test-Path $target -PathType Leaf)) {
        throw "Installed release is incomplete: $relative"
    }
    if ((Get-FileHash $_.FullName -Algorithm SHA256).Hash -ne
        (Get-FileHash $target -Algorithm SHA256).Hash) {
        throw "Installed runtime does not match the staged release: $relative"
    }
    $count += 1
}
Write-Host "Verified $count installed release files against the staged Windows payload"
