import qrcode from './vendor/qrcode.mjs';
export const grade = (score) => score >= 90 ? 'امتياز' : score >= 80 ? 'جيد جداً' : score >= 70 ? 'جيد' : score >= 60 ? 'متوسط' : 'ضعيف';
export const labels = { grammar: 'القواعد', vocabulary: 'المفردات', reading: 'فهم المقروء', listening: 'الاستماع', writing: 'الكتابة الموجهة', image: 'تمييز الصور' };
export const verifiedCode = (value) => { let raw = value.trim(); try {
    const u = new URL(raw);
    if (u.origin === 'https://hasan2llpm-prog.github.io' && u.pathname === '/Student/verify.html')
        raw = u.hash.slice(1);
}
catch { } const x = raw.toLowerCase().replaceAll('-', '').trim(); return /^[a-f0-9]{32}$/.test(x) ? x.replace(/^(........)(....)(....)(....)(............)$/, '$1-$2-$3-$4-$5') : null; };
/** Code 39 encoding, restricted to the 32 hex digits of a server-issued UUID. */
const patterns = { '0': 0x034, '1': 0x121, '2': 0x061, '3': 0x160, '4': 0x031, '5': 0x130, '6': 0x070, '7': 0x025, '8': 0x124, '9': 0x064, A: 0x109, B: 0x049, C: 0x148, D: 0x019, E: 0x118, F: 0x058, '*': 0x094 };
export function barcodeRuns(id) { const uuid = verifiedCode(id); if (!uuid)
    throw Error('invalid_id'); return [...('*' + uuid.replaceAll('-', '').toUpperCase() + '*')].flatMap(c => [...Array(9)].map((_, i) => ({ black: i % 2 === 0, width: patterns[c] & (1 << (8 - i)) ? 3 : 1 })).concat({ black: false, width: 1 })); }
export function qrVerificationUrl(token) {
    const id = verifiedCode(token);
    if (!id)
        throw Error('invalid_verification_token');
    return 'https://hasan2llpm-prog.github.io/Student/verify.html#' + id;
}
export function qrMatrix(token) { const q = qrcode(0, 'M'); q.addData(qrVerificationUrl(token), 'Byte'); q.make(); const n = q.getModuleCount(); return Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => q.isDark(r, c))); }
export function pdfFromJpeg(jpeg, width, height) {
    const encoder = new TextEncoder(), parts = [], offsets = [0];
    let n = 0;
    const append = (v) => { const a = typeof v === 'string' ? encoder.encode(v) : v; parts.push(a); n += a.length; };
    const object = (i, content, tail = '') => { offsets[i] = n; append(i + ' 0 obj\n'); append(content); append(tail + '\nendobj\n'); };
    append('%PDF-1.4\n');
    object(1, '<< /Type /Catalog /Pages 2 0 R >>');
    object(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
    object(3, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 842 595] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>');
    offsets[4] = n;
    append('4 0 obj\n<< /Type /XObject /Subtype /Image /Width ' + width + ' /Height ' + height + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + jpeg.length + ' >>\nstream\n');
    append(jpeg);
    append('\nendstream\nendobj\n');
    const stream = 'q\n842 0 0 595 0 0 cm\n/Im0 Do\nQ\n';
    object(5, '<< /Length ' + stream.length + ' >>\nstream\n' + stream + 'endstream');
    const xref = n;
    append('xref\n0 6\n0000000000 65535 f \n' + offsets.slice(1).map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('') + 'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n');
    const bytes = new Uint8Array(n);
    let at = 0;
    parts.forEach(p => { bytes.set(p, at); at += p.length; });
    return bytes;
}
export async function downloadCertificate(c, assetBase = '/') {
    const canvas = document.createElement('canvas');
    canvas.width = 1684;
    canvas.height = 1190;
    const ctx = canvas.getContext('2d');
    if (!ctx)
        throw Error('canvas_unavailable');
    const font = new FontFace('CertificateArabic', 'url(' + assetBase + 'name-fonts/book-ar.woff2)');
    await font.load();
    document.fonts.add(font);
    const logo = new Image();
    logo.src = assetBase + 'student-auth-logo.png';
    await logo.decode();
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, 1684, 1190);
    ctx.strokeStyle = '#253a57';
    ctx.lineWidth = 6;
    ctx.strokeRect(35, 35, 1614, 1120);
    ctx.strokeStyle = '#b18a50';
    ctx.lineWidth = 2;
    ctx.strokeRect(48, 48, 1588, 1094);
    ctx.drawImage(logo, 782, 65, 120, 120);
    const line = (value, y, size, color = '#20354d', rtl = true) => { ctx.fillStyle = color; ctx.font = `${size}px ${rtl ? 'CertificateArabic, Arial' : 'Arial'}`; ctx.textAlign = 'center'; ctx.direction = rtl ? 'rtl' : 'ltr'; ctx.fillText(value, 842, y, 1520); };
    line('شهادة إتمام تقييم اللغة الإنجليزية', 244, 55);
    line('Student • Educational assessment', 303, 31, '#52657c', false);
    line(c.name.replace(/\s+/g, ' ').slice(0, 140), 394, 52);
    line('المستوى التقديري ' + c.level + '   •   ' + grade(c.score), 468, 42);
    line('النتيجة \u2066' + c.score + ' / 100\u2069', 527, 49);
    line('أتمّ اختبار التقييم التعليمي في المهارات التالية (32 سؤالاً)', 581, 28);
    const names = Object.keys(labels);
    for (let i = 0; i < names.length; i += 2) {
        line(names.slice(i, i + 2).map(k => labels[k] + ': \u2066' + (c.skills[k] ?? 0) + ' / ' + (k === 'image' ? 2 : 6) + '\u2069').join('    •    '), 638 + (i / 2) * 47, 32);
    }
    line('التحدث والنطق والكتابة الحرة: تدريب إضافي غير محتسب بالدرجة', 770, 27);
    line('غير معتمدة رسمياً؛ ليست شهادة CEFR', 809, 29);
    line(new Date(c.date).toISOString().slice(0, 10) + ' • STUDENT ASSESSMENT', 848, 25, '#52657c', false);
    if (!c.token)
        throw Error('missing_verification_token');
    const matrix = qrMatrix(c.token), scale = Math.floor(238 / (matrix.length + 8)), span = scale * (matrix.length + 8), left = (1684 - span) / 2, top = 864;
    ctx.fillStyle = '#fff';
    ctx.fillRect(left, top, span, span);
    ctx.fillStyle = '#000';
    matrix.forEach((row, r) => row.forEach((dark, col) => { if (dark)
        ctx.fillRect(left + (col + 4) * scale, top + (r + 4) * scale, scale, scale); }));
    // Visual issuer mark, not a cryptographic signature. QR is the actual verification.
    ctx.save();
    ctx.translate(1350, 950);
    ctx.strokeStyle = '#b18a50';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.ellipse(0, 0, 112, 72, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.direction = 'ltr';
    ctx.fillStyle = '#20354d';
    ctx.font = 'italic 31px Arial';
    ctx.fillText('Student', 0, -10);
    ctx.font = '17px Arial';
    ctx.fillText('ISSUER MARK', 0, 20);
    ctx.restore();
    line('امسح رمز QR للتحقق من النتيجة الصادرة عن Student', top + span + 30, 23);
    const blob = await new Promise((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(Error('render_failed')), 'image/jpeg', .96));
    const bytes = pdfFromJpeg(new Uint8Array(await blob.arrayBuffer()), canvas.width, canvas.height);
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'Student-' + (c.id || c.token).slice(0, 8) + '.pdf';
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60000);
}
