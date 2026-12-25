# Student differential updates (SDP1)

Status: next-release source only. No version bump, APK build, release publication or backend configuration changes.

The first release containing the decoder is a full APK for users whose installed APK does not contain this decoder. After that, the updater checks for a delta matching the installed version and byte-for-byte APK hash. Delta assets are optional; all releases must retain their signed full APK.

Release procedure:
1. Build, test, sign and publish the target stable APK as usual. Do not activate forced update yet.
2. Run the differential asset generation and verification steps in `.github/workflows/prepare-student-delta.yml` for each supported base release (workflow must be available on the default branch for manual dispatch, or reuse the steps in the approved release workflow).
3. The generator reuses identical compressed ZIP payloads and stores unmatched target bytes verbatim. It reconstructs the original signed target byte-for-byte in CI, and skips patches that save less than 20% of the full APK.
4. Upload the patch first, verify anonymous download, then upload the matching JSON metadata. Assets must not be overwritten. With no patch, the normal full APK still works.
5. Confirm Android package/version/signing verification, test Wi-Fi and mobile interruption, bad base, corrupt patch, low space and app process restart on actual devices. Only after those tests and public URL checks, activate the update using the existing production controls.

Client constraints:
- Only the official GitHub HTTPS release URL, universal APK, exact installed version and SHA-256 match, size bounds, and sufficient storage are eligible.
- Android DownloadManager preserves partial data when the server supports resume. A locally reconstructed APK is never executed; installation uses the normal Android package installer and checks the package ID, version and signing certificate.
- A missing, inefficient, invalid or inapplicable differential package automatically falls back to the full APK. No speculative size claims; savings depend on the actual two signed APKs.
- Delta metadata is not a separate signature trust root. The existing APK signing certificate remains mandatory. The decoder never executes instructions other than bounded binary copy/literal operations.
