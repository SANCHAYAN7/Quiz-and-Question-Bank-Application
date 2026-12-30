# Quiznexa managed exam desktop

Use a dedicated Windows 11 Enterprise or Education test PC with a separate administrator
and an existing standard local account named QuiznexaExam.

1. Stage the included EXE at `C:\Program Files\Quiznexa\Quiznexa-Exam-Browser-Windows-x64.exe`.
   The standard account needs read and execute permission. Keep write permissions restricted
   to administrators. Ensure the Evergreen WebView2 Runtime is installed.
2. Apply the Shell Launcher XML at `./Vendor/MSFT/AssignedAccess/ShellLauncher` through
   device management. Replace any prior Assigned Access kiosk configuration first.
   Verify the administrator still has Explorer and QuiznexaExam opens only the Quiznexa shell.
3. Enable the Windows Client-KeyboardFilter feature and restart. Run the included script
   as administrator from Windows PowerShell with `-DedicatedExamPc -WhatIf` first.
   Omit `-WhatIf` on the test PC when ready. Keyboard Filter applies to other standard
   users on that PC, too. The script requires the administrator exemption.
4. In the QuiznexaExam user policy, enable Remove Task Manager, and use App Control for
   Business to allow the desktop EXE and Microsoft runtime dependencies while preventing
   other user apps. Configure and pilot that device-specific allowlist before exams.
   Keep Windows secure sign-out and the administrator recovery account available.

Test both Alt+Tab directions, Win+Tab, Win+Ctrl+Left/Right/D/F4, taskbar, Windows gestures
and browser-tab shortcuts. Also exercise explicit sign-out, administrator recovery,
CAPTCHA, camera and microphone. The shell restarts after an unexpected exit. The
End Windows session button requests a normal Windows sign-out. Unassign this Shell Launcher
policy and roll back the Keyboard Filter rules through device management to restore the test PC.
