Native future APK only. Current shell 3.0.1 lacks filesystem/share bridge.
- Copy StudentPdfExportPlugin.java into web/android/app/src/main/java/com/studentiraq/app/capacitorpreview/.
- Register StudentPdfExportPlugin in MainActivity (the draft shows the single added line).
- StudentPdfExport.saveAndShare({base64, filename}) invokes Android ACTION_CREATE_DOCUMENT, writes only PDF bytes to the user-selected content URI, and opens ACTION_SEND chooser with temporary read permission. No network or broad storage permissions.
- Prepared source is not yet compiled (Java/Android SDK absent on development cloud). Before APK publication, compile and test on real Android 24+, validate cancellation, offline save/share, and app upgrade with same existing package/signature. Obtain owner approval before any new APK build or release.
