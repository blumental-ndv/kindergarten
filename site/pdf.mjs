const encoder = new TextEncoder();

// Each A4 page contains one JPEG image with the text rendered by the browser.
export function encodePdf(images) {
  const chunks = [];
  const offsets = [0];
  let length = 0;
  function append(value) {
    const bytes = typeof value === 'string' ? encoder.encode(value) : value;
    chunks.push(bytes);
    length += bytes.length;
  }
  function object(id, data, stream) {
    offsets[id] = length;
    append(`${id} 0 obj\n${data}`);
    if (stream) {
      append('\nstream\n');
      append(stream);
      append('\nendstream');
    }
    append('\nendobj\n');
  }
  append('%PDF-1.4\n');
  object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  object(2, `<< /Type /Pages /Count ${images.length} /Kids [${images.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] >>`);
  for (const [i, image] of images.entries()) {
    const page = 3 + i * 3;
    object(page, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /Im ${page + 1} 0 R >> >> /Contents ${page + 2} 0 R >>`);
    object(page + 1, `<< /Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.bytes.length} >>`, image.bytes);
    const paint = encoder.encode('q 595.28 0 0 841.89 0 0 cm /Im Do Q');
    object(page + 2, `<< /Length ${paint.length} >>`, paint);
  }
  const xref = length;
  append(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
  for (const offset of offsets.slice(1)) append(`${String(offset).padStart(10, '0')} 00000 n \n`);
  append(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(chunks, { type: 'application/pdf' });
}

export function wrappedLines(text, fits) {
  const lines = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.trim().split(/\s+/)) {
      const joined = line ? `${line} ${word}` : word;
      if (fits(joined)) {
        line = joined;
        continue;
      }
      if (line) lines.push(line);
      line = '';
      for (const character of word) {
        if (line && !fits(line + character)) {
          lines.push(line);
          line = '';
        }
        line += character;
      }
    }
    lines.push(line);
  }
  return lines;
}

function formattedLines(paragraph, ctx, maxWidth) {
  const fonts = ['32px Georgia, serif', 'bold 32px Georgia, serif'];
  const spans = [];
  let plain = '';
  for (const part of paragraph.trim().split(/(\*\*[^*]+\*\*)/)) {
    if (!part) continue;
    const bold = part.startsWith('**') && part.endsWith('**') && part.length > 4;
    let text = (bold ? part.slice(2, -2) : part).replace(/\s+/g, ' ');
    if (!plain || plain.endsWith(' ')) text = text.trimStart();
    const start = plain.length;
    plain += text;
    spans.push({ start, end: plain.length, font: fonts[Number(bold)] });
  }

  ctx.font = spans.some(span => span.font === fonts[1]) ? fonts[1] : fonts[0];
  const lines = wrappedLines(plain, line => ctx.measureText(line).width <= maxWidth);
  let offset = 0;
  return lines.map(line => {
    const start = plain.indexOf(line, offset);
    offset = start + line.length;
    return spans.filter(span => span.start < offset && span.end > start).map(span => {
      const text = plain.slice(Math.max(start, span.start), Math.min(offset, span.end));
      ctx.font = span.font;
      return { text, font: span.font, width: ctx.measureText(text).width };
    });
  });
}

function paintJustifiedLine(ctx, runs, left, right, y) {
  const pieces = runs.flatMap(run => {
    ctx.font = run.font;
    return run.text.match(/[^ ]+| /g).map(text => ({
      text, font: run.font, width: ctx.measureText(text).width,
    }));
  });
  const gaps = pieces.filter(piece => piece.text === ' ').length;
  const naturalWidth = pieces.reduce((total, piece) => total + piece.width, 0);
  if (!gaps || naturalWidth >= right - left) return false;

  const extraSpace = (right - left - naturalWidth) / gaps;
  let x = left;
  ctx.textAlign = 'left';
  for (const piece of pieces) {
    if (piece.text === ' ') {
      x += piece.width + extraSpace;
    } else {
      ctx.font = piece.font;
      ctx.fillText(piece.text, x, y);
      x += piece.width;
    }
  }
  return true;
}

export function makePdf(text, signature, printedName = '') {
  const width = 1240;
  const height = 1754;
  const margin = 122;
  const lineHeight = 44;
  const page = document.createElement('canvas');
  page.width = width;
  page.height = height;
  const ctx = page.getContext('2d', { alpha: false });
  const paragraphs = text.split('\n');
  const titleIndex = paragraphs.findIndex(line => line.trim() === 'Заявление');
  const lines = paragraphs.flatMap((paragraph, index) => {
    const align = index === titleIndex ? 'center' : index < titleIndex ? 'right' : 'left';
    const rows = formattedLines(paragraph, ctx, width - 2 * margin);
    return rows.map((runs, row) => ({ runs, align, justify: align === 'left' && row < rows.length - 1 }));
  });
  const horizontal = { left: margin, center: width / 2, right: width - margin };
  const images = [];
  let y;
  function startPage() {
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = '#111';
    y = margin + lineHeight;
  }
  function savePage() {
    const encoded = page.toDataURL('image/jpeg', 0.94).split(',')[1];
    images.push({ width, height, bytes: Uint8Array.from(atob(encoded), character => character.charCodeAt(0)) });
  }
  startPage();
  for (const { runs, align, justify } of lines) {
    if (y > height - margin) {
      savePage();
      startPage();
    }
    if (justify && paintJustifiedLine(ctx, runs, margin, width - margin, y)) {
      y += lineHeight;
      continue;
    }
    if (runs.length === 1) {
      ctx.textAlign = align;
      ctx.font = runs[0].font;
      ctx.fillText(runs[0].text, horizontal[align], y);
    } else if (runs.length > 1) {
      const lineWidth = runs.reduce((total, run) => total + run.width, 0);
      const shift = align === 'center' ? lineWidth / 2 : align === 'right' ? lineWidth : 0;
      let x = horizontal[align] - shift;
      ctx.textAlign = 'left';
      for (const run of runs) {
        ctx.font = run.font;
        ctx.fillText(run.text, x, y);
        x += run.width;
      }
    }
    y += lineHeight;
  }
  const signatureX = margin + 170;
  const signatureWidth = signature ? 400 : 230;
  const signatureHeight = signature ? signatureWidth * signature.height / signature.width : 0;
  const baseline = signature ? Math.round(signatureHeight / 2 + 14) : 72;
  const printedNameX = signatureX + signatureWidth + 24;
  ctx.font = '32px Georgia, serif';
  const printedLines = printedName
    ? wrappedLines(printedName, line => ctx.measureText(line).width <= width - margin - printedNameX)
    : [];
  const blockHeight = Math.max(140, signatureHeight + 20, baseline + printedLines.length * lineHeight);
  if (y + blockHeight > height - margin) {
    savePage();
    startPage();
  }
  ctx.textAlign = 'left';
  ctx.fillText('Подпись:', margin, y + baseline);
  if (signature) ctx.drawImage(signature, signatureX, y + 5, signatureWidth, signatureHeight);
  else ctx.fillRect(signatureX, y + baseline + 4, signatureWidth, 2);
  for (const [index, line] of printedLines.entries()) {
    ctx.fillText(line, printedNameX, y + baseline + index * lineHeight);
  }
  savePage();
  return encodePdf(images);
}
