using System.Diagnostics;
using System.Media;
using System.Runtime.InteropServices;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal static class Program
{
    [STAThread]
    private static void Main(string[] args)
    {
        ApplicationConfiguration.Initialize();
        using var singleInstance = new Mutex(true, @"Local\Quiznexa.ExamBrowser", out bool fresh);
        if (!fresh)
        {
            MessageBox.Show("Quiznexa is already open.", "Quiznexa Exam Browser");
            return;
        }
        Application.Run(new ExamWindow(args.Contains("--managed-shell", StringComparer.Ordinal)));
    }
}

internal sealed class ExamWindow : Form
{
    private static readonly Color Navy = Color.FromArgb(16, 29, 58);
    private static readonly Color Ink = Color.FromArgb(25, 43, 81);
    private static readonly Color Blue = Color.FromArgb(54, 84, 222);
    private static readonly HashSet<string> BlockedProcesses = new(StringComparer.OrdinalIgnoreCase)
    {
        "AnyDesk", "TeamViewer", "RustDesk", "winvnc", "tvnserver", "remoting_host",
        "parsecd", "QuickAssist", "msra", "mstsc", "rdpclip", "obs64", "obs32",
        "ChatGPT", "ChatGPT Classic", "Claude", "Perplexity", "LM Studio", "ollama",
        "AutoHotkey", "AutoHotkey64", "AutoHotkey32", "Cursor", "MeshAgent"
    };

    private readonly WebView2 web = new() { Dock = DockStyle.Fill, Visible = false };
    private readonly Label health = new() { AutoSize = false, Width = 158, Height = 76 };
    private readonly Label headerStatus = new() { Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleLeft };
    private readonly Label heading = new() { AutoSize = true };
    private readonly Label detail = new() { AutoSize = true, MaximumSize = new Size(520, 0) };
    private readonly Button retry = new() { AutoSize = true, Text = "Run system check" };
    private readonly Panel stage = new() { Dock = DockStyle.Fill, BackColor = Color.FromArgb(244, 247, 255) };
    private readonly System.Windows.Forms.Timer statusTimer = new() { Interval = 2000 };
    private readonly bool managedShell;
    private bool initialized, initializing, closing;

    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool ExitWindowsEx(uint flags, uint reason);

    public ExamWindow(bool managedShell)
    {
        this.managedShell = managedShell;
        Text = "Quiznexa Exam Browser";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        Font = new Font("Segoe UI", 11);
        BackColor = Navy;
        ForeColor = Ink;
        FormBorderStyle = FormBorderStyle.None;
        WindowState = FormWindowState.Maximized;
        KeyPreview = true;
        MinimumSize = new Size(800, 520);

        var layout = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 2, RowCount = 2, Margin = Padding.Empty };
        layout.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        layout.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 190));
        layout.RowStyles.Add(new RowStyle(SizeType.Absolute, 70));
        layout.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
        var header = BuildHeader();
        layout.Controls.Add(header, 0, 0);
        layout.SetColumnSpan(header, 2);
        var client = new Panel { Dock = DockStyle.Fill, Margin = Padding.Empty };
        client.Controls.Add(web);
        client.Controls.Add(stage);
        layout.Controls.Add(client, 0, 1);
        layout.Controls.Add(BuildDevicePanel(), 1, 1);
        Controls.Add(layout);

        var welcome = new FlowLayoutPanel
        {
            AutoSize = true, FlowDirection = FlowDirection.TopDown, WrapContents = false,
            Padding = new Padding(35), BackColor = Color.White
        };
        heading.Font = new Font(Font, FontStyle.Bold);
        heading.Text = "Secure exam workspace";
        detail.Text = "Quiznexa checks this Windows session before opening Student sign-in.";
        detail.Margin = new Padding(3, 10, 3, 15);
        retry.BackColor = Blue;
        retry.ForeColor = Color.White;
        retry.FlatStyle = FlatStyle.Flat;
        retry.Click += async (_, _) => await StartBrowser();
        welcome.Controls.Add(heading);
        welcome.Controls.Add(detail);
        welcome.Controls.Add(retry);
        stage.Controls.Add(welcome);
        void CenterWelcome() => welcome.Location =
            new Point(Math.Max(12, (stage.Width - welcome.Width) / 2), Math.Max(12, (stage.Height - welcome.Height) / 2));
        stage.Resize += (_, _) => CenterWelcome();
        welcome.SizeChanged += (_, _) => CenterWelcome();
        Shown += async (_, _) => { CenterWelcome(); await StartBrowser(); };
        statusTimer.Tick += (_, _) => RefreshDeviceStatus();
        statusTimer.Start();
        RefreshDeviceStatus();
    }

    private Control BuildHeader()
    {
        var bar = new Panel { Dock = DockStyle.Fill, Padding = new Padding(15, 10, 15, 10), Margin = Padding.Empty, BackColor = Navy };
        var exit = new Button { Text = managedShell ? "End Windows session" : "Exit Quiznexa", Dock = DockStyle.Right, Width = 180, FlatStyle = FlatStyle.Flat, ForeColor = Color.White };
        exit.Click += (_, _) => RequestExit();
        var brand = new Label
        {
            Text = "◈  Quiznexa", Width = 190, Dock = DockStyle.Left, ForeColor = Color.White,
            Font = new Font("Segoe UI", 17, FontStyle.Bold), TextAlign = ContentAlignment.MiddleLeft
        };
        headerStatus.Text = "Exam Browser";
        headerStatus.ForeColor = Color.FromArgb(175, 194, 247);
        bar.Controls.Add(headerStatus);
        bar.Controls.Add(exit);
        bar.Controls.Add(brand);
        return bar;
    }

    private Control BuildDevicePanel()
    {
        var panel = new FlowLayoutPanel
        {
            Dock = DockStyle.Fill, FlowDirection = FlowDirection.TopDown, WrapContents = false,
            Margin = Padding.Empty, Padding = new Padding(12, 16, 12, 0), BackColor = Navy, ForeColor = Color.White
        };
        var title = new Label { Text = "DEVICE STATUS", AutoSize = true, ForeColor = Color.FromArgb(175, 194, 247) };
        health.ForeColor = Color.White;
        var sound = new Button { Text = "Test sound", Width = 144, Height = 40, FlatStyle = FlatStyle.Flat };
        sound.Click += (_, _) => SystemSounds.Asterisk.Play();
        var mic = new Label { Text = "Microphone and camera open during the exam checks.", MaximumSize = new Size(150, 0), AutoSize = true };
        panel.Controls.Add(title);
        panel.Controls.Add(health);
        panel.Controls.Add(sound);
        panel.Controls.Add(mic);
        return panel;
    }

    private void RefreshDeviceStatus()
    {
        var battery = SystemInformation.PowerStatus;
        var percentage = battery.BatteryChargeStatus.HasFlag(BatteryChargeStatus.NoSystemBattery) || battery.BatteryLifePercent < 0
            ? "Battery unavailable" : $"Battery {battery.BatteryLifePercent:P0}";
        var network = System.Net.NetworkInformation.NetworkInterface.GetIsNetworkAvailable() ? "Network connected" : "Network unavailable";
        health.Text = percentage + Environment.NewLine + network;
    }

    private static IReadOnlyList<string> CheckSession()
    {
        var blockers = new SortedSet<string>(StringComparer.OrdinalIgnoreCase);
        if (SystemInformation.TerminalServerSession) blockers.Add("Remote Desktop session");
        using var current = Process.GetCurrentProcess();
        foreach (var process in Process.GetProcesses())
        {
            using (process)
            {
                try
                {
                    if (process.SessionId == current.SessionId && BlockedProcesses.Contains(process.ProcessName))
                        blockers.Add(process.ProcessName);
                }
                catch (InvalidOperationException) { }
                catch (System.ComponentModel.Win32Exception) { }
            }
        }
        return blockers.ToArray();
    }

    private async Task StartBrowser()
    {
        if (initializing || closing) return;
        initializing = true;
        retry.Enabled = false;
        heading.Text = "Checking this device…";
        detail.Text = "Looking for remote access and common background tools.";
        try
        {
            var blockers = await Task.Run(CheckSession);
            if (closing) return;
            if (blockers.Count > 0)
            {
                heading.Text = "Close these apps and try again";
                detail.Text = string.Join(", ", blockers);
                retry.Text = "Check again";
                return;
            }
            heading.Text = "Opening Student sign-in…";
            detail.Text = "Starting the embedded Quiznexa browser.";
            if (!initialized)
            {
                string data = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "Quiznexa", "ExamBrowser", "WebView2");
                web.CreationProperties ??= new CoreWebView2CreationProperties
                {
                    UserDataFolder = data,
                    IsInPrivateModeEnabled = true
                };
                await web.EnsureCoreWebView2Async();
                if (closing) return;
                ConfigureBrowser(web.CoreWebView2);
                initialized = true;
            }
            web.CoreWebView2.Navigate(ExamPolicy.StudentSignIn.AbsoluteUri);
        }
        catch (WebView2RuntimeNotFoundException)
        {
            heading.Text = "Microsoft WebView2 Runtime is required";
            detail.Text = "Install the Microsoft Edge WebView2 Runtime through your Windows administrator, then check again.";
            retry.Text = "Check again";
        }
        catch (Exception)
        {
            if (closing) return;
            heading.Text = "Quiznexa could not start";
            detail.Text = "Check your network and WebView2 installation, then try again.";
            retry.Text = "Check again";
        }
        finally
        {
            initializing = false;
            if (!closing) retry.Enabled = true;
        }
    }

    private void ConfigureBrowser(CoreWebView2 browser)
    {
        var prefs = browser.Settings;
        prefs.AreBrowserAcceleratorKeysEnabled = false;
        prefs.AreDefaultContextMenusEnabled = false;
        prefs.AreDevToolsEnabled = false;
        prefs.AreHostObjectsAllowed = false;
        prefs.IsWebMessageEnabled = false;
        prefs.IsStatusBarEnabled = false;
        prefs.IsZoomControlEnabled = false;
        prefs.IsPasswordAutosaveEnabled = false;
        prefs.IsGeneralAutofillEnabled = false;
        browser.NavigationStarting += (_, args) => args.Cancel = !ExamPolicy.IsStudentOrigin(args.Uri);
        browser.NewWindowRequested += (_, args) => args.Handled = true;
        browser.DownloadStarting += (_, args) => { args.Cancel = true; args.Handled = true; };
        browser.LaunchingExternalUriScheme += (_, args) => args.Cancel = true;
        browser.ServerCertificateErrorDetected += (_, args) => args.Action = CoreWebView2ServerCertificateErrorAction.Cancel;
        browser.PermissionRequested += (_, args) =>
        {
            args.SavesInProfile = false;
            if (!ExamPolicy.IsStudentOrigin(args.Uri) ||
                args.PermissionKind is not (CoreWebView2PermissionKind.Camera or CoreWebView2PermissionKind.Microphone))
                args.State = CoreWebView2PermissionState.Deny;
        };
        browser.NavigationCompleted += (_, args) =>
        {
            if (args.IsSuccess)
            {
                stage.Visible = false;
                web.Visible = true;
                headerStatus.Text = "Student portal";
            }
            else if (!web.Visible && args.WebErrorStatus != CoreWebView2WebErrorStatus.OperationCanceled)
            {
                heading.Text = "Student portal could not load";
                detail.Text = "Check your connection, then try again.";
                retry.Text = "Try again";
            }
        };
    }

    private void RequestExit()
    {
        if (MessageBox.Show(this, managedShell
            ? "Sign out of the Windows exam session? Submit your exam before signing out."
            : "Exit Quiznexa? An in-progress exam may require your teacher’s help to resume.",
            Text, MessageBoxButtons.OKCancel, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2) != DialogResult.OK) return;
        if (managedShell)
        {
            if (!ExitWindowsEx(0, 0x00040000))
                MessageBox.Show(this, "Windows could not sign out. Ask the exam supervisor for help.", Text);
            return;
        }
        closing = true;
        Close();
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        if (!closing && e.CloseReason == CloseReason.UserClosing)
        {
            e.Cancel = true;
            return;
        }
        statusTimer.Dispose();
        base.OnFormClosing(e);
    }
}
