// ─────────────────────────────────────────────────────────────────────────────
// Small PDFs made in tests (golaam/plugins/documents.test.mjs): no library, no
// file of anyone's. Each page is a list of text lines (Helvetica), or null for
// a page with no text at all, standing in for a scanned page.
// ─────────────────────────────────────────────────────────────────────────────

const escape = s => String(s).replace(/[\\()]/g, m => `\\${m}`);

/** A PDF with these pages: [["line", …] | null, …]. Returns its bytes. */
export function makePdf(pages) {
  const objects = [];
  const add = body => objects.push(body) && objects.length;
  const catalog = add('');
  const pagesRef = add('');
  const font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const kids = [];
  for (const lines of pages) {
    const ops = lines ? ['BT', '/F1 12 Tf', '14 TL', '50 760 Td', ...lines.map(l => `(${escape(l)}) '`), 'ET'].join('\n') : '';
    const content = add(`<< /Length ${Buffer.byteLength(ops)} >>\nstream\n${ops}\nendstream`);
    kids.push(add(`<< /Type /Page /Parent ${pagesRef} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${content} 0 R >>`));
  }
  objects[catalog - 1] = `<< /Type /Catalog /Pages ${pagesRef} 0 R >>`;
  objects[pagesRef - 1] = `<< /Type /Pages /Kids [${kids.map(k => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
  let out = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(out));
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(out, 'latin1'));
}
