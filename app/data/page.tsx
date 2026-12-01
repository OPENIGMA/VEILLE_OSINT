import { Suspense } from 'react';
import type { Metadata } from 'next';
import { DataHub } from '@/components/data-hub';
import { TerminalLoader } from '@/components/ui/terminal-loader';

export const metadata: Metadata = { title: 'Jeux de données' };

export default function DataPage() {
  return (
    <Suspense fallback={<TerminalLoader label="Chargement des jeux de données" />}>
      <DataHub />
    </Suspense>
  );
}
