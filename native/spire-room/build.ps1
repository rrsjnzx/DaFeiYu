param(
    [Parameter(Mandatory)][string]$GameDir,
    [string]$OutputDir = (Join-Path $PSScriptRoot 'bin')
)
$ErrorActionPreference = 'Stop'
$gameLib = Join-Path $GameDir 'data_sts2_windows_x86_64'
$dotnet = (Get-Command dotnet).Source
$sdk = & $dotnet --version
$compiler = Join-Path (Split-Path $dotnet) "sdk/$sdk/Roslyn/bincore/csc.dll"
$refs = Get-ChildItem -File $gameLib -Filter '*.dll' | Where-Object {
    ($_.Name -like 'System.*.dll' -and $_.Name -notlike '*.Native.dll') -or $_.Name -in @('Microsoft.Win32.Primitives.dll','mscorlib.dll','netstandard.dll','GodotSharp.dll','sts2.dll')
} | ForEach-Object { "/reference:$($_.FullName)" }
$null = New-Item -ItemType Directory -Force $OutputDir
$sources = (Get-ChildItem -LiteralPath $PSScriptRoot -Filter '*.cs' -File).FullName
& $dotnet $compiler /nologo /target:library /nostdlib /nullable:enable /deterministic+ /optimize+ "/out:$OutputDir/DaFeiYuSpire.dll" $refs $sources
if ($LASTEXITCODE -ne 0) {exit $LASTEXITCODE}
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'DaFeiYuSpire.json') -Destination $OutputDir -Force
