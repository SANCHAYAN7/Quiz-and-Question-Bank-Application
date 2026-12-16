# Quiznexa managed Windows kiosk

Apply the included Assigned Access profile through your school's device
management on a test Windows 11 PC. Bind it to a separate standard local
account named QuiznexaExam. Preserve a separate administrator account and use
the Windows secure attention screen to sign out of the kiosk when supervised.
The XML starts Edge directly. The standalone installer still performs its own
pre-launch app check when used normally.

To restrict origins through Edge policy, block all URLs by default and allow
the Student portal and the exact origins its exam, CAPTCHA, OCR, and camera
workflows require. Inventory and validate those origins for your deployment.
Provision the exam Wi-Fi before sign-in. Keep Wi-Fi credentials and microphone
privacy settings under the administrator's control. Use the in-page panel to
verify connection, battery and test audio. The audio slider changes test volume
only. The microphone is requested by the existing checks.

Smoke test with the standard kiosk account and use the separate admin account
for exit and recovery checks. Confirm that taskbar, new windows and app
switching are restricted, the browser Back control does not leave a signed-in
Quiznexa screen, and sign-in, the microphone check and exam submission work.
Assigned Access does not attest to Quiznexa's server that a browser is managed.
