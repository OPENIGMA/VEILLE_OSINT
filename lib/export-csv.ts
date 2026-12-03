/**
 * Export CSV adapté à Excel en français : séparateur « ; », encodage UTF-8 avec BOM
 * (sinon les accents sont cassés), fins de ligne CRLF.
 *
 * Sécurité : un tableur exécute une cellule qui commence par = + - @ (ou tabulation /
 * retour chariot) comme une formule. Les données venant du web étant non fiables,
 * toute cellule TEXTE qui commence par l'un de ces caractères est précédée d'une
 * apostrophe (recommandation OWASP « CSV injection »).
 */

const FORMULA_START = /^[=+\-@\t\r]/;

export function safeCell(value: unknown): string {
  let s = value === null || value === undefined ? '' : String(value);
  s = s.replace(/\u0000/g, '');
  if (typeof value === 'string' && FORMULA_START.test(s)) s = "'" + s;
  if (/[;"\r\n]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
  return s;
}

export function toCsv(headers: string[], rows: unknown[][]): string {
  const lines = [headers, ...rows].map((r) => r.map(safeCell).join(';'));
  return '﻿' + lines.join('\r\n') + '\r\n';
}

/** Nom de fichier sûr : sans accents ni caractères spéciaux, daté. */
export function exportFileName(base: string, ext: 'csv' | 'pdf', now = new Date()): string {
  const slug =
    base
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 50) || 'export';
  const d = now.toISOString().slice(0, 10);
  return `veille-osint-${slug}-${d}.${ext}`;
}
