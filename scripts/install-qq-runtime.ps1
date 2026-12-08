param([Parameter(Mandatory=$true)][string]$Archive,[Parameter(Mandatory=$true)][string]$Destination)
$ErrorActionPreference='Stop'
function ExtendedPath([string]$Path) {
    $full=[IO.Path]::GetFullPath($Path)
    if($full.StartsWith('\\?\')) { return $full }
    if($full.StartsWith('\\')) { return '\\?\UNC\'+$full.Substring(2) }
    return '\\?\'+$full
}
$expected='51FBB10E7BCD56B0C2A6DE86C37811E7518330E48A137AC689AB1E4D8627D3F0'
$archivePath=ExtendedPath $Archive
$stream=[IO.File]::OpenRead($archivePath)
$sha=[Security.Cryptography.SHA256]::Create()
try { $actual=[BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-','') }
finally { $stream.Dispose();$sha.Dispose() }
if ($actual -ne $expected) { throw 'qq_component_digest_mismatch' }
# The caller supplies a fresh staging directory in this profile. Extract only
# the pinned pristine upstream release, never an existing logged-in runtime.
$stagingPath=ExtendedPath $Destination
if ([IO.Directory]::Exists($stagingPath) -or [IO.File]::Exists($stagingPath)) {throw 'qq_component_directory_exists'}
[IO.Directory]::CreateDirectory($stagingPath) | Out-Null
# Windows tar cannot enter some long staging paths. Extract the verified ZIP
# directly with extended Win32 paths, without changing the working directory.
Add-Type -AssemblyName System.IO.Compression.FileSystem
$package=[IO.Compression.ZipFile]::OpenRead($archivePath)
try {
    foreach ($entry in $package.Entries) {
        $relative=$entry.FullName.TrimEnd('/').Replace('/','\')
        if (!$relative -or [IO.Path]::IsPathRooted($relative) -or $relative.Split('\') -contains '..' -or $relative.Contains(':')) {throw 'qq_component_invalid_path'}
        $target=[IO.Path]::Combine($stagingPath,$relative)
        if ($entry.FullName.EndsWith('/')) {
            [IO.Directory]::CreateDirectory($target) | Out-Null
        } else {
            [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($target)) | Out-Null
            [IO.Compression.ZipFileExtensions]::ExtractToFile($entry,$target)
        }
    }
} finally { $package.Dispose() }
