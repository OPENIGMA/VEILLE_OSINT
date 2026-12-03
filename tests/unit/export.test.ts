import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exportFileName, safeCell, toCsv } from '../../lib/export-csv.ts';
import { pdfSafe, renderPdf } from '../../lib/export-pdf.ts';

test('CSV : BOM UTF-8, séparateur « ; », CRLF, guillemets doublés', () => {
  const csv = toCsv(['Titre', 'Source'], [['Dire "oui"; non', 'Le Monde'], ['Ligne\nbrisée', null]]);
  assert.ok(csv.startsWith('﻿'));
  assert.equal(csv, '﻿Titre;Source\r\n"Dire ""oui""; non";Le Monde\r\n"Ligne\nbrisée";\r\n');
});

test('CSV : neutralisation des formules (= + - @ tab CR) sur les textes, pas sur les nombres', () => {
  for (const evil of ['=HYPERLINK("http://x")', '+33123', '-2+3', '@SUM(A1)', '\tcmd', '\rcmd']) {
    const c = safeCell(evil);
    assert.ok(c.replace(/^"/, '').startsWith("'"), JSON.stringify(evil) + ' → ' + JSON.stringify(c));
  }
  assert.equal(safeCell(-5), '-5', 'un nombre négatif reste un nombre');
  assert.equal(safeCell(0), '0');
  assert.equal(safeCell(undefined), '');
  assert.equal(safeCell('normal = ok'), 'normal = ok');
  assert.equal(safeCell('a\u0000b'), 'ab');
});

test('nom de fichier : sans accents, daté, borné', () => {
  const d = new Date('2026-12-02T10:00:00Z');
  assert.equal(exportFileName('Résultats : Café & Co ?', 'csv', d), 'veille-osint-resultats-cafe-co-2026-12-02.csv');
  assert.equal(exportFileName('///', 'pdf', d), 'veille-osint-export-2026-12-02.pdf');
  assert.ok(exportFileName('x'.repeat(500), 'pdf', d).length < 90);
});

test('PDF : texte nettoyé pour l\'alphabet Windows-1252', () => {
  assert.equal(pdfSafe('Café « œuvre » – 5 € …'), 'Café « œuvre » – 5 € …');
  assert.equal(pdfSafe('日本語 ok'), '??? ok');
  assert.equal(pdfSafe('a b c'), 'a b c');
  assert.equal(pdfSafe('emoji 😀'), 'emoji ?');
  assert.equal(pdfSafe(null), '');
});

test('PDF : fichier valide, pagination, lien cliquable seulement http(s)', async () => {
  const rows = Array.from({ length: 120 }, (_, i) => [`Titre ${i} ` + 'mot '.repeat(30), 'Source', i % 2 ? 'https://example.org/a?b=1' : 'javascript:alert(1)']);
  const pdf = await renderPdf({ title: 'Résultats — test', subtitle: 'Filtres : « drone »', headers: ['Titre', 'Source', 'Lien'], weights: [5, 2, 3], linkColumn: 2, rows });
  const head = new TextDecoder('latin1').decode(pdf.slice(0, 8));
  assert.match(head, /^%PDF-1\./);
  const body = new TextDecoder('latin1').decode(pdf);
  const pages = (body.match(/\/Type\s*\/Page\b/g) ?? []).length;
  assert.ok(pages >= 3, 'pagination : ' + pages);
  assert.ok(body.includes('/URI'), 'annotation de lien présente');
  assert.ok(!/\/URI\s*\(javascript/i.test(body), 'aucune annotation de lien javascript:');
  assert.equal((body.match(/\/URI\s*\(https:\/\/example\.org/g) ?? []).length, 60, 'une annotation par ligne https');
  assert.ok(pdf.length > 5000);
});

test('PDF : tableau vide et caractères exotiques sans erreur', async () => {
  const pdf = await renderPdf({ title: '日本語 😀', headers: ['A'], rows: [] });
  assert.match(new TextDecoder('latin1').decode(pdf.slice(0, 5)), /^%PDF-/);
});
