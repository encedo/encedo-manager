// A small PDF writer, enough for a document made of headings, paragraphs and
// labelled lines: the Proof of Personalisation. Text only, in the fourteen
// fonts every reader carries (Helvetica here), so nothing is embedded and no
// library is shipped — the same reasoning as qr.js, on a module that must work
// with no network at all. Output is bytes; the page turns them into a file.

const A4 = { width: 595.28, height: 841.89 };
const MARGIN = { top: 64, right: 56, bottom: 64, left: 56 };

/** Widths of Helvetica's WinAnsi glyphs in 1/1000 em, for wrapping. Unlisted glyphs count as 556. */
const WIDTHS = { ' ': 278, '!': 278, '"': 355, '#': 556, '$': 556, '%': 889, '&': 667, "'": 191, '(': 333, ')': 333, '*': 389, '+': 584, ',': 278, '-': 333, '.': 278, '/': 278, '0': 556, '1': 556, '2': 556, '3': 556, '4': 556, '5': 556, '6': 556, '7': 556, '8': 556, '9': 556, ':': 278, ';': 278, '<': 584, '=': 584, '>': 584, '?': 556, '@': 1015, A: 667, B: 667, C: 722, D: 722, E: 667, F: 611, G: 778, H: 722, I: 278, J: 500, K: 667, L: 556, M: 833, N: 722, O: 778, P: 667, Q: 778, R: 722, S: 667, T: 611, U: 722, V: 667, W: 944, X: 667, Y: 667, Z: 611, '[': 278, '\\': 278, ']': 278, '^': 469, _: 556, '`': 333, a: 556, b: 556, c: 500, d: 556, e: 556, f: 278, g: 556, h: 556, i: 222, j: 222, k: 500, l: 222, m: 833, n: 556, o: 556, p: 556, q: 556, r: 333, s: 500, t: 278, u: 556, v: 500, w: 722, x: 500, y: 500, z: 500, '{': 334, '|': 260, '}': 334, '~': 584 };
const BOLD_EXTRA = 1.06;

const textWidth = (text, size, bold) => [...text].reduce((w, ch) => w + (WIDTHS[ch] ?? 556), 0) / 1000 * size * (bold ? BOLD_EXTRA : 1);

/**
 * A document is a list of blocks; layout happens when it is built:
 *   { kind: 'heading', text }          large, bold
 *   { kind: 'subheading', text }       bold
 *   { kind: 'paragraph', text }        wrapped
 *   { kind: 'line', label, value }     bold label, then the value, wrapped together
 *   { kind: 'mono', text }             the value on its own line, wrapped hard (for 24 words, keys)
 *   { kind: 'gap', size }              vertical space
 *   { kind: 'rule' }                   a horizontal line
 */
export function buildPdf(blocks, { title = 'Document', mark = true } = {}) {
  const pages = [];
  let ops = [];
  let y = A4.height - MARGIN.top;
  const usable = A4.width - MARGIN.left - MARGIN.right;

  const newPage = () => { if (ops.length) pages.push(ops); ops = []; y = A4.height - MARGIN.top; };
  const ensure = (needed) => { if (y - needed < MARGIN.bottom) newPage(); };
  const text = (str, size, bold, x = MARGIN.left) => {
    ops.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${x.toFixed(2)} ${y.toFixed(2)} Td (${escapePdf(str)}) Tj ET`);
  };
  const wrap = (str, size, bold, width = usable) => {
    const lines = [];
    let line = '';
    for (const word of String(str).split(/\s+/).filter(Boolean)) {
      const candidate = line ? `${line} ${word}` : word;
      if (textWidth(candidate, size, bold) <= width || !line) line = candidate;
      else { lines.push(line); line = word; }
    }
    if (line) lines.push(line);
    return lines;
  };
  const paragraph = (str, size, bold, lead = size * 1.4) => {
    for (const line of wrap(str, size, bold)) { ensure(lead); y -= lead; text(line, size, bold); }
  };

  if (mark) {
    // The product mark, top right: a rounded green square, a light frame, a pale dot.
    const s = 40, x = A4.width - MARGIN.right - s, top = A4.height - MARGIN.top + 12;
    ops.push(`q 0.059 0.373 0.294 rg ${roundedRect(x, top - s, s, s, 8)} f Q`);
    ops.push(`q 0.686 0.824 0.773 RG 2.5 w ${roundedRect(x + 10, top - s + 10, s - 20, s - 20, 4)} S Q`);
    ops.push(`q 0.949 0.973 0.961 rg ${circle(x + s / 2, top - s / 2, 3.75)} f Q`);
  }

  for (const b of blocks) {
    switch (b.kind) {
      case 'heading': y -= 6; paragraph(b.text, 22, true, 28); y -= 6; break;
      case 'subheading': ensure(30); y -= 18; paragraph(b.text, 13, true, 16); y -= 2; break;
      case 'paragraph': paragraph(b.text, 10.5, false, 14.5); y -= 4; break;
      case 'line': {
        const size = 10.5, lead = 15;
        const label = `${b.label}: `;
        const lw = textWidth(label, size, true);
        const lines = wrap(b.value ?? '', size, false, usable - lw);
        ensure(lead);
        y -= lead;
        text(label, size, true);
        text(lines[0] ?? '', size, false, MARGIN.left + lw);
        for (const rest of lines.slice(1)) { ensure(lead); y -= lead; text(rest, size, false, MARGIN.left + lw); }
        break;
      }
      case 'mono': {
        // Wrapped hard, by width, so a key or a passphrase never loses a character.
        const size = 10.5, lead = 15;
        let line = '';
        const flush = () => { if (line) { ensure(lead); y -= lead; text(line, size, false); line = ''; } };
        for (const ch of String(b.text)) {
          if (textWidth(line + ch, size, false) > usable) flush();
          line += ch;
        }
        flush();
        break;
      }
      case 'gap': y -= b.size ?? 10; break;
      case 'rule': ensure(12); y -= 8; ops.push(`q 0.66 0.71 0.69 RG 0.6 w ${MARGIN.left} ${y.toFixed(2)} m ${(A4.width - MARGIN.right).toFixed(2)} ${y.toFixed(2)} l S Q`); y -= 4; break;
      default: throw new Error(`unknown block ${b.kind}`);
    }
  }
  newPage();

  return assemble(pages, title);
}

function roundedRect(x, y, w, h, r) {
  const k = 0.5523 * r;
  return [
    `${(x + r).toFixed(2)} ${y.toFixed(2)} m`,
    `${(x + w - r).toFixed(2)} ${y.toFixed(2)} l`,
    `${(x + w - r + k).toFixed(2)} ${y.toFixed(2)} ${(x + w).toFixed(2)} ${(y + r - k).toFixed(2)} ${(x + w).toFixed(2)} ${(y + r).toFixed(2)} c`,
    `${(x + w).toFixed(2)} ${(y + h - r).toFixed(2)} l`,
    `${(x + w).toFixed(2)} ${(y + h - r + k).toFixed(2)} ${(x + w - r + k).toFixed(2)} ${(y + h).toFixed(2)} ${(x + w - r).toFixed(2)} ${(y + h).toFixed(2)} c`,
    `${(x + r).toFixed(2)} ${(y + h).toFixed(2)} l`,
    `${(x + r - k).toFixed(2)} ${(y + h).toFixed(2)} ${x.toFixed(2)} ${(y + h - r + k).toFixed(2)} ${x.toFixed(2)} ${(y + h - r).toFixed(2)} c`,
    `${x.toFixed(2)} ${(y + r).toFixed(2)} l`,
    `${x.toFixed(2)} ${(y + r - k).toFixed(2)} ${(x + r - k).toFixed(2)} ${y.toFixed(2)} ${(x + r).toFixed(2)} ${y.toFixed(2)} c`,
    'h',
  ].join(' ');
}

function circle(cx, cy, r) {
  const k = 0.5523 * r;
  return [
    `${(cx + r).toFixed(2)} ${cy.toFixed(2)} m`,
    `${(cx + r).toFixed(2)} ${(cy + k).toFixed(2)} ${(cx + k).toFixed(2)} ${(cy + r).toFixed(2)} ${cx.toFixed(2)} ${(cy + r).toFixed(2)} c`,
    `${(cx - k).toFixed(2)} ${(cy + r).toFixed(2)} ${(cx - r).toFixed(2)} ${(cy + k).toFixed(2)} ${(cx - r).toFixed(2)} ${cy.toFixed(2)} c`,
    `${(cx - r).toFixed(2)} ${(cy - k).toFixed(2)} ${(cx - k).toFixed(2)} ${(cy - r).toFixed(2)} ${cx.toFixed(2)} ${(cy - r).toFixed(2)} c`,
    `${(cx + k).toFixed(2)} ${(cy - r).toFixed(2)} ${(cx + r).toFixed(2)} ${(cy - k).toFixed(2)} ${(cx + r).toFixed(2)} ${cy.toFixed(2)} c`,
    'h',
  ].join(' ');
}

/**
 * Text goes into the file in WinAnsi, the encoding the standard fonts use.
 * A character outside it (a Polish ł, say) becomes a question mark rather
 * than a byte the reader would show as something else. Names may suffer;
 * the words, keys and ids this document exists for are ASCII by construction.
 */
function escapePdf(str) {
  let out = '';
  for (const ch of String(str)) {
    const code = ch.codePointAt(0);
    if (ch === '(' || ch === ')' || ch === '\\') out += '\\' + ch;
    else if (code >= 0x20 && code <= 0x7e) out += ch;
    else if (code >= 0xa0 && code <= 0xff) out += '\\' + code.toString(8).padStart(3, '0');
    else out += '?';
  }
  return out;
}

const latin1 = (str) => Uint8Array.from(str, (ch) => ch.charCodeAt(0) & 0xff);

function assemble(pages, title) {
  const objects = [];        // 1-based; each a string body
  const add = (body) => { objects.push(body); return objects.length; };
  const fontRegular = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const fontBold = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const fontMono = add('<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>');
  const pagesId = objects.length + 1 + pages.length * 2;      // known after the pages are added
  const pageIds = [];
  for (const ops of pages) {
    const stream = ops.join('\n');
    const content = add(`<< /Length ${latin1(stream).length} >>\nstream\n${stream}\nendstream`);
    pageIds.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${A4.width} ${A4.height}] /Resources << /Font << /F1 ${fontRegular} 0 R /F2 ${fontBold} 0 R /F3 ${fontMono} 0 R >> >> /Contents ${content} 0 R >>`));
  }
  const pagesObj = add(`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`);
  if (pagesObj !== pagesId) throw new Error('page tree numbering');
  const catalog = add(`<< /Type /Catalog /Pages ${pagesObj} 0 R >>`);
  const info = add(`<< /Title (${escapePdf(title)}) /Producer (Encedo HEM Manager) /Creator (Encedo HEM Manager) >>`);

  let out = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const offsets = [];
  objects.forEach((body, i) => {
    offsets.push(latin1(out).length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = latin1(out).length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) out += `${String(off).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return latin1(out);
}

/**
 * The Proof of Personalisation on one A4 page, as the approved mockup lays it
 * out (2026-12): the words in a 4 x 6 grid first, then the module, the owner,
 * the options and the ids to check it by. Made here and nowhere else; it goes
 * to paper, not to a disk.
 */
export function proofOfPersonalisation(p) {
  const W = A4.width, H = A4.height, M = 48, usable = W - 2 * M;
  const ops = [];
  const GREEN = '0.059 0.373 0.294', GREY = '0.333 0.333 0.333', LIGHT = '0.467 0.467 0.467', INK = '0.067 0.067 0.067';
  const put = (str, x, y, { size = 10, font = 'F1', color = INK, spacing = 0 } = {}) =>
    ops.push(`BT ${color} rg /${font} ${size} Tf ${spacing} Tc ${x.toFixed(2)} ${y.toFixed(2)} Td (${escapePdf(str)}) Tj ET`);
  const hline = (x1, x2, y, { width = 0.5, color = '0.8 0.8 0.8' } = {}) =>
    ops.push(`q ${color} RG ${width} w ${x1.toFixed(2)} ${y.toFixed(2)} m ${x2.toFixed(2)} ${y.toFixed(2)} l S Q`);
  // One face for the page (Helvetica 10); only the 24 words are set apart.
  // Words wrap at spaces; a word wider than the column (a key, an id) breaks by
  // character, so nothing is lost at the margin.
  const lines = (str, size, width) => {
    const out = []; let line = '';
    for (let word of String(str ?? '').split(/\s+/).filter(Boolean)) {
      const cand = line ? `${line} ${word}` : word;
      if (textWidth(cand, size, false) <= width) { line = cand; continue; }
      if (line) { out.push(line); line = ''; }
      while (textWidth(word, size, false) > width) {
        let n = 1;
        while (n < word.length && textWidth(word.slice(0, n + 1), size, false) <= width) n++;
        out.push(word.slice(0, n)); word = word.slice(n);
      }
      line = word;
    }
    if (line) out.push(line);
    return out.length ? out : [''];
  };
  const para = (str, x, y, width, { size = 10, lead = 14.5, color = INK } = {}) => {
    for (const l of lines(str, size, width)) { put(l, x, y, { size, color }); y -= lead; }
    return y;
  };
  const heading = (str, x, y) => { put(str.toUpperCase(), x, y, { size: 8.5, font: 'F2', color: GREEN, spacing: 1 }); return y - 17; };   // room between a section title and its first row
  /** Rows of label and value, a hairline under each; returns where it ended. */
  const table = (rows, x, y, width, labelShare = 0.44) => {
    const lw = width * labelShare, vw = width - lw - 4;
    for (const [label, value] of rows) {
      const vl = lines(value, 10, vw);
      // one size; the label black, the value 90 % black (owner, 2026-12-04)
      put(label, x, y, { color: '0 0 0' });
      vl.forEach((l, i) => put(l, x + lw, y - i * 12.5, { color: '0.1 0.1 0.1' }));
      y -= vl.length * 12.5 + 3;
      hline(x, x + width, y + 9);
      y -= 2;
    }
    return y;
  };
  const on = (b) => (b ? 'on' : 'off');

  // the head: the title, what and when, the mark, a green rule
  let y = H - M - 16;
  put('Proof of Personalisation', M, y, { size: 20, font: 'F2' });
  put(`Encedo HEM · ${p.hostname} · ${p.issued}`, M, y - 16, { color: GREY });
  {
    const s = 34, x = W - M - s, top = H - M;
    ops.push(`q ${GREEN} rg ${roundedRect(x, top - s, s, s, 7)} f Q`);
    ops.push(`q 0.686 0.824 0.773 RG 2 w ${roundedRect(x + 8.5, top - s + 8.5, s - 17, s - 17, 4)} S Q`);
    ops.push(`q 0.949 0.973 0.961 rg ${circle(x + s / 2, top - s / 2, 3)} f Q`);
  }
  y -= 28;
  hline(M, W - M, y, { width: 1.5, color: GREEN });
  y -= 20;

  y = para(`This module was personalised on ${String(p.issued).slice(0, 10)} and has one owner. Keep this page on paper, not on a disk or in the cloud: the master passphrase below opens the module when the password is lost and no phone is paired.`, M, y, usable);
  y -= 8;

  // the 24 words, numbered, four to a row
  y = heading('Master passphrase', M, y);
  const words = String(p.words ?? '').trim().split(/\s+/).filter(Boolean);
  const cols = 4, rowsN = Math.ceil(words.length / cols), cw = usable / cols, ch = 22;
  const gridTop = y + 4, gridH = rowsN * ch;
  ops.push(`q ${INK} RG 1 w ${roundedRect(M, gridTop - gridH, usable, gridH, 3)} S Q`);
  for (let c = 1; c < cols; c++) ops.push(`q 0.733 0.733 0.733 RG 0.5 w ${(M + c * cw).toFixed(2)} ${gridTop.toFixed(2)} m ${(M + c * cw).toFixed(2)} ${(gridTop - gridH).toFixed(2)} l S Q`);
  for (let r = 1; r < rowsN; r++) hline(M, W - M, gridTop - r * ch, { color: '0.733 0.733 0.733' });
  words.forEach((w, i) => {
    const x = M + (i % cols) * cw + 8, by = gridTop - Math.floor(i / cols) * ch - 14.5;
    put(String(i + 1), x, by, { color: LIGHT });
    put(w, x + 20, by, { size: 11, font: 'F3' });   // the words alone in Courier: each letter plain to read back
  });
  y = gridTop - gridH - 12;

  // the warning, in a box of its own
  {
    const text = 'Anyone holding these 24 words holds the module. Encedo does not have them and cannot recover them.';
    const wl = lines(text, 10, usable - 20), bh = wl.length * 13 + 12;
    ops.push(`q 0.984 0.945 0.929 rg 0.580 0.259 0.165 RG 1 w ${roundedRect(M, y - bh, usable, bh, 3)} B Q`);
    wl.forEach((l, i) => put(l, M + 10, y - 16 - i * 13, { color: '0.357 0.153 0.086' }));
    y -= bh + 18;
  }

  // two columns: the module and its owner; what can change and what cannot
  const gap = 24, colW = (usable - gap) / 2, rx = M + colW + gap;
  let ly = heading('Module', M, y);
  ly = table([
    ['Name', p.hostname],
    ['Serial number', p.serial ?? p.devid ?? '', true],
    ['Hardware', p.hardware ?? ''],
    ['Firmware', p.firmware ?? ''],
    ['Certificate', p.certificate ?? ''],
    ...(p.usb ? [['USB address', p.usb]] : []),
    ...(p.technical ? [['Technical name', p.technical, true]] : []),
  ], M, ly, colW);
  ly = heading('Owner', M, ly - 8);
  ly = table([['Name', p.user ?? ''], ['E-mail', p.email || '-']], M, ly, colW);
  if (p.disks) {
    ly = heading('Drives (set once)', M, ly - 8);
    ly = table([['Regular disk', p.disks.regular], ['Secure drive', p.disks.secure]], M, ly, colW);
  }
  const options = p.options ?? [['Time from Encedo', p.trusted_ts], ['Remote management', p.trusted_backend], ['Key search, no token', p.allow_keysearch]];
  let ry = heading('Changeable options', rx, y);
  ry = table([...options.map(([k, v]) => [k, on(v)]), ...(p.origin != null ? [['Web origins', p.origin || '-', true]] : [])], rx, ry, colW, 0.56);
  if (p.policy?.length) {
    ry = heading('Permanent policy', rx, ry - 8);
    ry = table(p.policy.map(([k, v]) => [k, on(v)]), rx, ry, colW, 0.56);
  }
  y = Math.min(ly, ry) - 10;

  // what the module answers with, to check it is this one
  y = heading('For verification', M, y);
  y = table([['Instance ID', p.instanceid ?? '', true], ['Instance key (eid)', p.eid ?? '', true], ['Instance log key', p.eid_sign ?? '', true]], M, y, usable, 0.24);
  y -= 22;

  // to be filled in by hand
  for (const [i, label] of ['Kept at:', 'Checked by / date:'].entries()) {
    const x = M + i * (colW + gap);
    put(label, x, y + 3, { color: LIGHT });
    hline(x, x + colW, y, { color: '0.533 0.533 0.533' });
  }

  // the foot, at the bottom of the page
  const fy = M - 8;
  hline(M, W - M, fy + 12);
  put(`Made in the browser by Encedo HEM Manager${p.version ? ' ' + p.version : ''}. Nothing on this page was sent anywhere.`, M, fy, { color: LIGHT, size: 9 });
  put('1 / 1', W - M - textWidth('1 / 1', 9, false), fy, { color: LIGHT, size: 9 });

  return assemble([ops], `Proof of Personalisation - ${p.hostname}`);
}
