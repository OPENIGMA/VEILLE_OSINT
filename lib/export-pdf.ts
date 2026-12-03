/**
 * Export PDF d'un tableau, généré dans le navigateur (aucune donnée n'est envoyée
 * à un serveur). La bibliothèque jsPDF n'est chargée qu'au clic (import dynamique).
 *
 * jsPDF n'embarque que les polices PDF standard (alphabet Windows-1252) : les
 * caractères hors de cet alphabet sont remplacés par « ? » au lieu de s'afficher
 * en charabia.
 */

export interface PdfTable {
  title: string;
  /** Ligne de contexte sous le titre (filtres, période…) */
  subtitle?: string;
  headers: string[];
  /** Poids relatif de chaque colonne (défaut 1) */
  weights?: number[];
  /** Index de la colonne contenant une adresse web (rendue cliquable) */
  linkColumn?: number;
  rows: string[][];
  generatedAt?: Date;
}

const WIN1252_EXTRA = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ';

export function pdfSafe(input: unknown): string {
  const s = String(input ?? '').replace(/[    ]/g, ' ').replace(/\s+/g, ' ');
  let out = '';
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if ((c >= 0x20 && c <= 0x7e) || (c >= 0xa1 && c <= 0xff) || c === 0x20 || WIN1252_EXTRA.includes(ch)) out += ch;
    else if (c === 0x2192) out += '->';
    else out += '?';
  }
  return out.trim();
}

function httpUrl(u: string): string | null {
  try {
    const x = new URL(u);
    return x.protocol === 'http:' || x.protocol === 'https:' ? x.toString() : null;
  } catch {
    return null;
  }
}

export async function renderPdf(t: PdfTable): Promise<Uint8Array<ArrayBuffer>> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 36;
  const usable = W - 2 * M;
  const weights = t.headers.map((_, i) => t.weights?.[i] ?? 1);
  const total = weights.reduce((a, b) => a + b, 0);
  const widths = weights.map((w) => (w / total) * usable);
  const when = (t.generatedAt ?? new Date()).toLocaleString('fr-FR', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Europe/Paris' });

  doc.setProperties({ title: pdfSafe(t.title), subject: 'Export Veille OSINT', creator: 'Veille OSINT' });

  const FS = 8;
  const LH = 10.5;
  let y = M;

  const drawHeader = () => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(FS);
    doc.setFillColor(10, 14, 26);
    doc.rect(M, y - 8, usable, 16, 'F');
    doc.setTextColor(0, 240, 255);
    let x = M;
    t.headers.forEach((h, i) => {
      doc.text(pdfSafe(h).toUpperCase(), x + 4, y + 3, { maxWidth: widths[i] - 8 });
      x += widths[i];
    });
    doc.setTextColor(0, 0, 0);
    y += 16;
  };

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text(pdfSafe(t.title), M, y + 8, { maxWidth: usable });
  y += 26;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(80, 80, 80);
  const sub = [t.subtitle ? pdfSafe(t.subtitle) : '', `Généré le ${when}`].filter(Boolean).join(' · ');
  const subLines = doc.splitTextToSize(pdfSafe(sub), usable) as string[];
  doc.text(subLines, M, y);
  y += subLines.length * 11 + 10;
  doc.setTextColor(0, 0, 0);
  drawHeader();

  t.rows.forEach((row, ri) => {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(FS);
    const cells = row.map((c, i) => doc.splitTextToSize(pdfSafe(c), widths[i] - 8).slice(0, 8) as string[]);
    const lines = Math.max(1, ...cells.map((c) => c.length));
    const h = lines * LH + 6;
    if (y + h > H - M - 14) {
      doc.addPage();
      y = M;
      drawHeader();
    }
    if (ri % 2 === 1) {
      doc.setFillColor(242, 245, 250);
      doc.rect(M, y - 8, usable, h, 'F');
    }
    let x = M;
    cells.forEach((c, i) => {
      const url = t.linkColumn === i ? httpUrl(row[i]) : null;
      if (url) {
        doc.setTextColor(0, 103, 163);
        c.forEach((line, li) => doc.textWithLink(line, x + 4, y + 2 + li * LH, { url }));
        doc.setTextColor(0, 0, 0);
      } else {
        doc.text(c, x + 4, y + 2);
      }
      x += widths[i];
    });
    y += h;
  });

  if (t.rows.length === 0) {
    doc.setFontSize(10);
    doc.text('Aucune donnée pour ces critères.', M + 4, y + 4);
  }

  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(110, 110, 110);
    doc.text(`Veille OSINT · ${t.rows.length} ligne${t.rows.length > 1 ? 's' : ''}`, M, H - 18);
    doc.text(`Page ${p} / ${pages}`, W - M, H - 18, { align: 'right' });
  }
  return new Uint8Array(doc.output('arraybuffer'));
}
