# Quiznexa desktop browser

Windows x64 desktop app with Microsoft WebView2 and a private session. Requires the Evergreen WebView2 Runtime. Publish with `dotnet publish src -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true -p:EnableCompressionInSingleFile=true -o publish`.

Run the origin policy tests with `dotnet run --project tests`. Validate Windows launch, camera permissions, CAPTCHA and exam submission on a dedicated Windows device before rollout. Standalone desktop controls apply within this window. Managed Windows policy is required to restrict the Windows taskbar and app switching, and this EXE does not provide server-side device attestation.
