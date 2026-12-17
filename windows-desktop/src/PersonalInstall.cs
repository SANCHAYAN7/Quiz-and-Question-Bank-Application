using System.Diagnostics;
using System.Runtime.InteropServices;

internal static class PersonalInstall
{
    private static readonly string InstallDirectory =
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "Quiznexa");
    private static readonly string InstalledExe = Path.Combine(InstallDirectory, "Quiznexa Exam Browser.exe");
    private const string Title = "Quiznexa Exam Browser Setup";

    public static bool IsInstalled =>
        string.Equals(Application.ExecutablePath, InstalledExe, StringComparison.OrdinalIgnoreCase);

    public static void RunSetup()
    {
        if (MessageBox.Show("Install Quiznexa Exam Browser for this Windows account?", Title,
                MessageBoxButtons.OKCancel, MessageBoxIcon.Information) != DialogResult.OK) return;

        var temp = Path.Combine(InstallDirectory, Guid.NewGuid() + ".tmp");
        try
        {
            Directory.CreateDirectory(InstallDirectory);
            File.Copy(Application.ExecutablePath, temp);
            File.Move(temp, InstalledExe, overwrite: true);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            try { File.Delete(temp); } catch (IOException) { } catch (UnauthorizedAccessException) { }
            MessageBox.Show("Installation could not finish. Close any open Quiznexa window and try again.",
                Title, MessageBoxButtons.OK, MessageBoxIcon.Error);
            return;
        }

        try { CreateStartMenuShortcut(); }
        catch (Exception)
        {
            MessageBox.Show("Installed. Windows could not create the Start menu shortcut. The app is available at:\n" +
                InstalledExe, Title, MessageBoxButtons.OK, MessageBoxIcon.Warning);
        }
        try { Process.Start(new ProcessStartInfo(InstalledExe) { UseShellExecute = true }); }
        catch (System.ComponentModel.Win32Exception)
        {
            MessageBox.Show("Installed. Open Quiznexa Exam Browser from the Start menu.", Title);
        }
    }

    private static void CreateStartMenuShortcut()
    {
        string programs = Environment.GetFolderPath(Environment.SpecialFolder.Programs);
        var link = Path.Combine(programs, "Quiznexa Exam Browser.lnk");
        var shellType = Type.GetTypeFromProgID("WScript.Shell", throwOnError: true)!;
        dynamic shell = Activator.CreateInstance(shellType)!;
        try
        {
            dynamic shortcut = shell.CreateShortcut(link);
            try
            {
                shortcut.TargetPath = InstalledExe;
                shortcut.WorkingDirectory = InstallDirectory;
                shortcut.Description = "Open the Quiznexa Student exam browser";
                shortcut.Save();
            }
            finally { Marshal.FinalReleaseComObject(shortcut); }
        }
        finally { Marshal.FinalReleaseComObject(shell); }
    }
}
