'use client';

import { useId, useState } from 'react';
import { FileDown, FileText, Table2 } from 'lucide-react';
import { NeonButton } from '@/components/ui/neon-button';
import { downloadBlob } from '@/lib/download';
import { exportFileName, toCsv } from '@/lib/export-csv';
import type { PdfTable } from '@/lib/export-pdf';

export interface ExportData {
  /** Sert au nom du fichier et au titre du PDF */
  title: string;
  subtitle?: string;
  headers: string[];
  rows: string[][];
  weights?: number[];
  linkColumn?: number;
}

/**
 * Boutons « Exporter en CSV / PDF ». Les fichiers sont fabriqués dans le navigateur
 * à partir des données affichées : rien n'est envoyé à un serveur.
 * `getData` n'est appelé qu'au clic (données à jour, aucun calcul inutile) ; il peut être asynchrone.
 */
export function ExportMenu({ getData, disabled = false, label = 'Exporter' }: { getData: () => ExportData | Promise<ExportData>; disabled?: boolean; label?: string }) {
  const [busy, setBusy] = useState<'csv' | 'pdf' | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const live = useId();

  async function run(kind: 'csv' | 'pdf') {
    setBusy(kind);
    setMsg(null);
    try {
      const d = await getData();
      if (kind === 'csv') {
        downloadBlob(exportFileName(d.title, 'csv'), toCsv(d.headers, d.rows), 'text/csv;charset=utf-8');
      } else {
        const { renderPdf } = await import('@/lib/export-pdf');
        const t: PdfTable = { title: d.title, subtitle: d.subtitle, headers: d.headers, rows: d.rows, weights: d.weights, linkColumn: d.linkColumn };
        downloadBlob(exportFileName(d.title, 'pdf'), await renderPdf(t), 'application/pdf');
      }
      setMsg(`${kind.toUpperCase()} téléchargé (${d.rows.length} ligne${d.rows.length > 1 ? 's' : ''}).`);
    } catch {
      setMsg('Export impossible. Réessayez.');
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label={label}>
      <FileDown className="h-4 w-4 text-cyber-muted" aria-hidden />
      <span className="font-mono text-xs uppercase tracking-widest text-cyber-muted">{label}</span>
      <NeonButton type="button" variant="outline" size="sm" disabled={disabled || busy !== null} onClick={() => run('csv')}>
        <Table2 className="mr-1 h-4 w-4" aria-hidden />
        {busy === 'csv' ? 'Création…' : 'CSV'}
      </NeonButton>
      <NeonButton type="button" variant="outline" size="sm" disabled={disabled || busy !== null} onClick={() => run('pdf')}>
        <FileText className="mr-1 h-4 w-4" aria-hidden />
        {busy === 'pdf' ? 'Création…' : 'PDF'}
      </NeonButton>
      <span id={live} role="status" aria-live="polite" className="text-xs text-cyber-muted">
        {msg}
      </span>
    </div>
  );
}
