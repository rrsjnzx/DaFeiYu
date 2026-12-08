using System.Diagnostics;

// GUI-subsystem entry: the scheduler and Electron can start the same resident
// without allocating a console. Ownership and recovery stay in Run-Resident.
if (args.Length != 1 || args[0] != "resident") return 2;
var root = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "../../.."));
try
{
    var script = Path.Combine(root, "scripts", "Run-Resident.ps1");
    if (!File.Exists(script)) throw new FileNotFoundException("resident_runner_missing");
    var start = new ProcessStartInfo(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System), "WindowsPowerShell", "v1.0", "powershell.exe"))
    {
        WorkingDirectory = root, UseShellExecute = false,
        CreateNoWindow = true, WindowStyle = ProcessWindowStyle.Hidden
    };
    foreach (var argument in new[] { "-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-ExecutionPolicy", "Bypass", "-File", script }) start.ArgumentList.Add(argument);
    using var runner = Process.Start(start) ?? throw new InvalidOperationException("resident_runner_not_started");
    runner.WaitForExit();
    return runner.ExitCode;
}
catch (Exception error)
{
    var folder = Path.Combine(root, "private", "runtime");
    Directory.CreateDirectory(folder);
    File.AppendAllText(Path.Combine(folder, "launcher-error.log"), $"{DateTimeOffset.UtcNow:O} {error.GetType().Name}: {error.Message}\n");
    return 1;
}
