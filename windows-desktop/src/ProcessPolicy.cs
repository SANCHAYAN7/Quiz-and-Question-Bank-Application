using System;
using System.Collections.Generic;

internal static class ProcessPolicy
{
    private static readonly HashSet<string> BackgroundBlockers = new(StringComparer.OrdinalIgnoreCase)
    {
        "AnyDesk", "TeamViewer", "TeamViewer_Service", "RustDesk", "winvnc", "tvnserver",
        "vncserver", "remoting_host", "parsecd", "QuickAssist", "msra", "mstsc", "rdpclip",
        "obs64", "obs32", "ChatGPT", "ChatGPT Classic", "Claude", "Perplexity", "LM Studio",
        "ollama", "AutoHotkey", "AutoHotkey64", "AutoHotkey32", "Cursor", "MeshAgent",
        "ScreenConnect.ClientService", "DWAgent", "Discord", "Zoom", "ms-teams"
    };

    private static readonly HashSet<string> BrowserNames = new(StringComparer.OrdinalIgnoreCase)
    {
        "chrome", "msedge", "firefox", "brave", "opera", "vivaldi", "arc"
    };

    public static bool IsBlocked(string processName, bool hasWindow) =>
        BackgroundBlockers.Contains(processName) || (hasWindow && BrowserNames.Contains(processName));
}
