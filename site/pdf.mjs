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

export function makePdf(text, signature) {
  const width = 1240;
  const height = 1754;
  const margin = 122;
  const lineHeight = 44;
  const page = document.createElement('canvas');
  page.width = width;
  page.height = height;
  const ctx = page.getContext('2d', { alpha: false });
  ctx.font = '32px Georgia, serif';
  const paragraphs = text.split('\n');
  const titleIndex = paragraphs.findIndex(line => line.trim() === 'Заявление');
  const lines = paragraphs.flatMap((paragraph, index) => {
    const align = index === titleIndex ? 'center' : index < titleIndex ? 'right' : 'left';
    return wrappedLines(paragraph, line => ctx.measureText(line).width <= width - 2 * margin)
      .map(line => ({ line, align }));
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
  for (const { line, align } of lines) {
    if (y > height - margin) {
      savePage();
      startPage();
    }
    ctx.textAlign = align;
    ctx.fillText(line, horizontal[align], y);
    y += lineHeight;
  }
  if (y + 140 > height - margin) {
    savePage();
    startPage();
  }
  ctx.textAlign = 'left';
  ctx.fillText('Подпись:', margin, y + 72);
  if (signature) ctx.drawImage(signature, margin + 170, y + 5, 400, 120);
  else ctx.fillRect(margin + 170, y + 76, 230, 2);
  savePage();
  return encodePdf(images);
}
