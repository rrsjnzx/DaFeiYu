param([ValidateSet('settings','status','chat','desktop')][string]$Command='desktop')
$ErrorActionPreference='Stop'
$release=$PSScriptRoot
if (!$env:DAFEIYU_HOME) { $env:DAFEIYU_HOME=Join-Path $env:LOCALAPPDATA 'DaFeiYuSource/profile' }
$private=Join-Path $env:DAFEIYU_HOME 'private'
[void][IO.Directory]::CreateDirectory($private)
$tokenFile=Join-Path $private 'model-key.dpapi'
$nodeExe=(Get-Command node.exe -ErrorAction Stop).Source
$env:DAFEIYU_NODE_EXE=$nodeExe

function Save-ModelKey([Security.SecureString]$secure) {
    try {
        $secret=[Net.NetworkCredential]::new('',$secure).Password
        if ($secret -notmatch '^sk-[A-Za-z0-9_-]{12,200}$') {throw 'DeepSeek API Key 格式有误。'}
        $temporary=$tokenFile+'.'+[guid]::NewGuid().ToString('N')
        try {
            [IO.File]::WriteAllText($temporary,($secure | ConvertFrom-SecureString),[Text.UTF8Encoding]::new($false))
            if ([IO.File]::Exists($tokenFile)) {[IO.File]::Replace($temporary,$tokenFile,[System.Management.Automation.Language.NullString]::Value)}
            else {[IO.File]::Move($temporary,$tokenFile)}
        } finally {if ([IO.File]::Exists($temporary)) {[IO.File]::Delete($temporary)}}
    } finally {$secure.Dispose()}
}

if ($Command -eq 'settings') {
    & (Join-Path $release 'Desktop.ps1')
    if ($LASTEXITCODE -eq 42 -and !$env:DAFEIYU_SETTINGS_RELOAD) {exit 0}
    exit $LASTEXITCODE
}
if (!(Test-Path -LiteralPath (Join-Path $release 'build/chat/emotion-trial.js'))) {throw '请先在源码目录安装依赖并运行 pnpm run build。'}
if ($Command -eq 'status') { & $nodeExe (Join-Path $release 'console.mjs') status; exit $LASTEXITCODE }
$externalKey=$env:DAFEIYU_DEEPSEEK_API_KEY
do {
    if (!$externalKey -and (Test-Path -LiteralPath $tokenFile)) {
        $secure=ConvertTo-SecureString ([IO.File]::ReadAllText($tokenFile))
        try {$env:DAFEIYU_DEEPSEEK_API_KEY=[Net.NetworkCredential]::new('',$secure).Password} finally {$secure.Dispose()}
    }
    if ($Command -eq 'chat') { & $nodeExe (Join-Path $release 'console.mjs') chat; exit $LASTEXITCODE }
    $electron=Join-Path $release 'node_modules/electron/dist/electron.exe'
    if (!(Test-Path -LiteralPath $electron)) {throw '此桌面入口需要装好 Electron 的 Windows 二进制。'}
    $entry=Join-Path $release 'app/emotion-dialog/main.cjs'
    $desktopProcess=Start-Process -FilePath $electron -ArgumentList ('"'+$entry+'"') -WorkingDirectory $release -PassThru -Wait
} while ($desktopProcess.ExitCode -eq 42)
exit $desktopProcess.ExitCode
