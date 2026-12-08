using System;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization.Metadata;
using System.Threading;
using System.Threading.Tasks;
using Godot;
using MegaCrit.Sts2.Core.Modding;

namespace DaFeiYuSpire;

[ModInitializer(nameof(Load))]
public static class TableLink
{
    internal static readonly JsonSerializerOptions Json = new() {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        TypeInfoResolver = new DefaultJsonTypeInfoResolver()
    };
    private sealed record Settings(string Token, int SoloProfile);
    private sealed record Request(string Id, string Method, string Token, string? BoardId, string? ActionId);
    private static string? acceptedBoard;

    public static void Load()
    {
        var path = Path.Combine(Path.GetDirectoryName(Godot.OS.GetExecutablePath())!, "mods", "DaFeiYuSpire", "bridge.config");
        try {
            var settings = JsonSerializer.Deserialize<Settings>(File.ReadAllText(path), Json);
            if (settings is null || string.IsNullOrEmpty(settings.Token) || settings.Token.Length < 32 || settings.SoloProfile < 1)
                throw new InvalidDataException();
            var listener = new TcpListener(IPAddress.Loopback, 26334);
            listener.Start(8);
            _ = Listen(listener, settings);
            GD.Print("[DaFeiYuSpire] Local table ready");
        } catch (Exception error) {
            GD.PushWarning("[DaFeiYuSpire] Table offline: " + error.GetType().Name);
        }
    }

    private static async Task Listen(TcpListener listener, Settings settings)
    {
        // One request per connection, one main-thread operation at a time.
        for (;;) {
            using var client = await listener.AcceptTcpClientAsync().ConfigureAwait(false);
            try {
                using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(5));
                using var io = client.GetStream();
                var buffer = new byte[4096];
                int used = 0, newline;
                do {
                    if (used == buffer.Length) throw new InvalidDataException();
                    var n = await io.ReadAsync(buffer.AsMemory(used), deadline.Token).ConfigureAwait(false);
                    if (n == 0) throw new EndOfStreamException();
                    newline = Array.IndexOf(buffer, (byte)'\n', used, n);
                    used += n;
                } while (newline < 0);
                var request = JsonSerializer.Deserialize<Request>(buffer.AsSpan(0, newline), Json);
                if (request is null) continue;
                object result;
                if (string.IsNullOrEmpty(request.Token) || !CryptographicOperations.FixedTimeEquals(
                        Encoding.UTF8.GetBytes(settings.Token), Encoding.UTF8.GetBytes(request.Token)))
                    result = new {request.Id, ok=false, error="unauthorized"};
                else {
                    var completion = new TaskCompletionSource<object>(TaskCreationOptions.RunContinuationsAsynchronously);
                    Callable.From(() => {
                        if (deadline.IsCancellationRequested) return;
                        try {completion.TrySetResult(Handle(request, GameTable.Read(settings.SoloProfile)));}
                        catch (Exception ex) {
                            GD.PushWarning("[DaFeiYuSpire] Table read: " + ex.GetType().Name + ": " + ex.Message);
                            completion.TrySetResult(new {request.Id, ok=false, error="game_transition"});
                        }
                    }).CallDeferred();
                    result = await completion.Task.WaitAsync(deadline.Token).ConfigureAwait(false);
                }
                var reply = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(result, Json) + "\n");
                await io.WriteAsync(reply, deadline.Token).ConfigureAwait(false);
            } catch (Exception ex) when (ex is IOException or SocketException or OperationCanceledException or JsonException) {
                // A closed client has no pending action to replay on reconnect.
            }
        }
    }

    private static object Handle(Request r, GameTable table)
    {
        if (r.Method != "observe" && r.Method != "apply") return new {r.Id, ok=false, error="unknown_method"};
        var board = table.Describe();
        if (r.Method == "observe") return new {r.Id, ok=true, board};
        if (board.BoardId != r.BoardId) return new {r.Id, ok=false, error="stale_board", board};
        if (table.Seat != "local") return new {r.Id, ok=false, error="seat_read_only"};
        if (acceptedBoard == board.BoardId) return new {r.Id, ok=false, error="already_applied"};
        if (r.ActionId is null || !table.Options.TryGetValue(r.ActionId, out var action))
            return new {r.Id, ok=false, error="unavailable_action"};
        acceptedBoard = board.BoardId;
        if (!action.Apply()) {acceptedBoard=null; return new {r.Id, ok=false, error="game_declined"};}
        return new {r.Id, ok=true, applied=new {boardId=board.BoardId, actionId=r.ActionId}};
    }
}
