// PDF.js loads font and character-map assets only when a document needs them.
import {cp,mkdir} from 'node:fs/promises';
await mkdir('public/pdf-assets',{recursive:true});
for(const folder of ['standard_fonts','cmaps','wasm']) await cp('node_modules/pdfjs-dist/'+folder,'public/pdf-assets/'+folder,{recursive:true,force:true});

await import('./prepare-speech.mjs');

await import("./prepare-reader-ocr.mjs");
