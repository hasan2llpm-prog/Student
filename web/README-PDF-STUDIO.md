# Student – Offline PDF Studio
Integrate default export PdfStudioScreen (props uid?: string, notice?: (s:string)=>void, onClose?:()=>void) as a lazy screen both online and offline. Add admin flag and sidebar entry in existing app shell. Use existing StableField, mobileBack and /pdf-assets/standard_fonts/LiberationSans-Regular.ttf. Ship public/pdf-studio/* via OTA. First open after installation uses bundled local assets, not external URLs.

## Files
- src/PdfStudioScreen.tsx: customization, ordering, page navigation, preview, library, save/share and modal back.
- src/pdf-studio.css: RTL responsive theme.
- src/pdfStudioModel.ts: sanitized typed document model and local fonts.
- src/pdfStudioLayout.ts: bidirectional shaping, automatic page layout with header/footer and collision-free mind-map diagram.
- src/pdfStudioRender.ts: vector SVG preview and actual vector PDF, embedded TrueType fonts and Unicode mapping.
- src/pdfStudioLocal.ts: File/Blob generation, browser capability checks, optional Capacitor native export, truthful fallback.
- src/pdfStudioStorage.ts: account-scoped IndexedDB, 20 saved PDF snapshots/60 MiB per account (12 MiB/file); explicit deletion.
- src/vendor/pdfstudio/: pinned fontkit 1.1.1, bidi-js 1.0.3, TypeScript declarations and bundled notices. No new install-time dependency.
- public/pdf-studio: Noto Naskh/Sans/Kufi Arabic local TrueType assets and OFL notice.
- tests/generate-studio.mjs: real PDF + SVG renderer validation (requires existing TypeScript); tests/storage-local.mjs: IndexedDB storage test (requires fake-indexeddb v6.2.4 in test environment only).

## Verification
Run from web root: node tests/generate-studio.mjs. Generated PDFs/SVGs stored in tests/generated (not for deployment). Verify using pdfinfo tests/generated/naskharabic.pdf, pdffonts tests/generated/naskharabic.pdf, pdftoppm -f 1 -l 1 -scale-to 1000 -png tests/generated/naskharabic.pdf /tmp/studio-page. Real tests passed with all three fonts, each 3 A4 pages, true vector gradients, CID font text (not raster), proper joined Arabic and English.

For IndexedDB tests, install fake-indexeddb@6.2.4 into a dedicated test environment and set FAKE_INDEXEDDB_MODULE to its absolute build/esm/index.js path; then node tests/storage-local.mjs. Test passed with PDF Blob byte roundtrip, account isolation, denied unauthorized open/delete, owner delete.

## Limits
Current native APK lacks file export bridge. In-app save and reopen use IndexedDB and do not need native code. Web Share or external browser Blob downloading is offered if supported; Android WebView OS download/share success cannot be assured. Optional future StudentPdfExport.saveAndShare({base64,filename}) bridge provides device-level save/share. No APK build required for local studio. Physical Android testing remains needed. The current workspace Chromium wrapper resolves to a missing binary; browser UI automation was not run successfully. Renderer tests use actual Poppler and direct layout tests, not screenshot mocks.

Mounted React/JSDOM integration test: node tests/ui-mocked-studio.mjs (uses the existing local JSDOM test dependency). Tests add blocks, page style, vector preview, PDF generation, local-only font requests and save/open/delete controls with a storage adapter mock. Real IndexedDB semantics tested separately as above.
