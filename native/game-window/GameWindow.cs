using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading.Tasks;

internal static class GameWindow
{
    [StructLayout(LayoutKind.Sequential)]
    private struct Rect { public int Left, Top, Right, Bottom; }
    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr window, out Rect bounds);
    [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")] private static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);

    private static int Main(string[] args)
    {
        long handle;
        if(args.Length != 2 || !long.TryParse(args[1],out handle)) return 2;
        string image=args[0];
        if(image.Length == 0 || image.Length > 80 || Path.GetFileName(image) != image) return 2;
        var chat = new IntPtr(handle);
        SetThreadDpiAwarenessContext(new IntPtr(-4));
        // Closing the owning Electron process closes stdin, including after a crash.
        var closed = Task.Run(() => Console.ReadLine());
        string previous = "";
        try {
            while (!closed.IsCompleted) {
                var foreground = GetForegroundWindow();
                string state = "null";
                foreach (var process in Process.GetProcessesByName(image)) {
                    using (process) {
                        IntPtr window;
                        try { window = process.MainWindowHandle; } catch (InvalidOperationException) { continue; }
                        Rect rect;
                        if (window == IntPtr.Zero || IsIconic(window) || !GetWindowRect(window, out rect)) continue;
                        bool inFront = foreground == window || foreground == chat;
                        state = string.Format(CultureInfo.InvariantCulture,
                            "{{\"x\":{0},\"y\":{1},\"width\":{2},\"height\":{3},\"foreground\":{4}}}",
                            rect.Left,rect.Top,rect.Right-rect.Left,rect.Bottom-rect.Top,inFront ? "true" : "false");
                        break;
                    }
                }
                if (state != previous) { Console.WriteLine(state); Console.Out.Flush(); previous = state; }
                if (closed.Wait(1000)) break;
            }
        } catch (IOException) { /* The owning desktop has closed. */ }
        return 0;
    }
}
