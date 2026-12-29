Offline Student PDF Studio vendors the published minified browser bundle
@pdf-lib/fontkit@1.1.1 (dist/fontkit.umd.min.js), with only its UMD export
wrapper converted to ES module syntax. Bundled data/code are unmodified.
Source: https://registry.npmjs.org/@pdf-lib/fontkit/-/fontkit-1.1.1.tgz
License and published attribution: fontkit-LICENSE.txt.
The pako dependency shipped in that UMD bundle uses the notices in
pako-LICENSE.txt (package 1.0.11; upstream declares ^1.0.6).
bidi-js@1.0.3 minified ES distribution is unchanged.
Source: https://registry.npmjs.org/bidi-js/-/bidi-js-1.0.3.tgz
License: bidi-LICENSE.txt.
Fonts: public/pdf-studio/OFL.txt (Noto Naskh Arabic, Noto Sans Arabic,
Noto Kufi Arabic). Existing PDF-assets Liberation Sans is reused.
No network/CDN calls are needed for any editor, conversion or save function;
all font assets are local relative paths.
