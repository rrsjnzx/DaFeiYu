param([Parameter(Mandatory)][string]$WaveFile)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Speech
$recognizers = [System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers()
$recognizer = $recognizers | Where-Object { $_.Culture.TwoLetterISOLanguageName -eq 'zh' } | Select-Object -First 1
if (!$recognizer) { $recognizer = $recognizers | Where-Object { $_.Culture.Name -eq [Globalization.CultureInfo]::CurrentCulture.Name } | Select-Object -First 1 }
if (!$recognizer) { throw 'video_recognizer_unavailable' }
$engine = [System.Speech.Recognition.SpeechRecognitionEngine]::new($recognizer)
try {
    $engine.LoadGrammar([System.Speech.Recognition.DictationGrammar]::new())
    $engine.SetInputToWaveFile((Get-Item -LiteralPath $WaveFile).FullName)
    $engine.InitialSilenceTimeout = [TimeSpan]::Zero
    $segments = [Collections.Generic.List[object]]::new()
    Register-ObjectEvent $engine SpeechRecognized -SourceIdentifier video.phrase
    Register-ObjectEvent $engine RecognizeCompleted -SourceIdentifier video.end
    $engine.RecognizeAsync([System.Speech.Recognition.RecognizeMode]::Multiple)
    do {
        $notice=Wait-Event
        Remove-Event -EventIdentifier $notice.EventIdentifier
        if ($notice.SourceIdentifier -eq 'video.phrase') {
            $utterance=$notice.SourceEventArgs.Result
            if ($utterance.Text) {
                $start=$utterance.Audio.AudioPosition.TotalSeconds
                $segments.Add(@{from=$start;to=($start+$utterance.Audio.Duration.TotalSeconds);text=$utterance.Text;confidence=$utterance.Confidence})
            }
        }
    } until ($notice.SourceIdentifier -eq 'video.end')
    if ($notice.SourceEventArgs.Error) { throw $notice.SourceEventArgs.Error }
    @{language=$recognizer.Culture.Name;segments=$segments} | ConvertTo-Json -Compress -Depth 4
} finally {
    Unregister-Event -SourceIdentifier video.phrase -ErrorAction SilentlyContinue
    Unregister-Event -SourceIdentifier video.end -ErrorAction SilentlyContinue
    $engine.Dispose()
}
