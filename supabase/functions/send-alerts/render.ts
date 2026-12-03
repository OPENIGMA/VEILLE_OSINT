// Mise en forme du courriel d'alerte : sujet, HTML (styles en ligne, compatible
// messageries) et texte brut. Tout texte venant de la base est échappé.

export interface AlertItem {
  kind: string;
  id: string;
  title: string;
  url: string | null;
  source: string | null;
  published_at: string | null;
  snippet: string | null;
}

export interface AlertPayload {
  alert_id: string;
  name: string;
  email: string;
  frequency: string;
  run_at: string;
  total: number;
  has_more: boolean;
  items: AlertItem[];
}

const KIND_LABEL: Record<string, string> = { article: 'Article', threat: 'Menace', dataset: 'Jeu de données' };

export function esc(s: unknown): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Retire retours à la ligne et caractères de contrôle (en-têtes de courriel) */
export function oneLine(s: unknown, max: number): string {
  return String(s ?? '')
    .replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

export function safeUrl(u: unknown): string | null {
  if (typeof u !== 'string' || u.length > 2000) return null;
  try {
    const x = new URL(u);
    return x.protocol === 'https:' || x.protocol === 'http:' ? x.toString() : null;
  } catch {
    return null;
  }
}

export function formatDate(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeZone: 'Europe/Paris' }).format(d);
}

export function countLabel(total: number, hasMore: boolean): string {
  const n = `${total}${hasMore ? '+' : ''}`;
  return `${n} nouveau${total > 1 ? 'x' : ''} résultat${total > 1 ? 's' : ''}`;
}

export function renderEmail(a: AlertPayload, siteUrl: string): { subject: string; html: string; text: string } {
  const site = safeUrl(siteUrl)?.replace(/\/+$/, '') ?? 'https://veille-osint.openigma-ares.workers.dev';
  const manage = `${site}/alerts/`;
  const name = oneLine(a.name, 80) || 'Alerte';
  const count = countLabel(a.total, a.has_more);
  const subject = `Veille OSINT · ${count} · ${name}`;
  const shown = a.items.length;
  const more = a.total > shown || a.has_more;

  const rowsHtml = a.items
    .map((it) => {
      const url = safeUrl(it.url);
      const title = esc(oneLine(it.title, 300) || 'Sans titre');
      const link = url
        ? `<a href="${esc(url)}" style="color:#0067a3;font-weight:600;text-decoration:underline">${title}</a>`
        : `<strong>${title}</strong>`;
      const meta = [KIND_LABEL[it.kind] ?? 'Résultat', oneLine(it.source, 80), formatDate(it.published_at)].filter(Boolean).map(esc).join(' · ');
      const snippet = it.snippet ? `<div style="margin-top:4px;color:#333">${esc(oneLine(it.snippet, 200))}</div>` : '';
      return `<tr><td style="padding:12px 0;border-top:1px solid #d5dae3"><div style="font-size:12px;color:#555;text-transform:uppercase;letter-spacing:.04em">${meta}</div><div style="margin-top:2px;font-size:16px">${link}</div>${snippet}</td></tr>`;
    })
    .join('');

  const html = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title></head>
<body style="margin:0;background:#eef1f6;font-family:Arial,Helvetica,sans-serif;color:#111;line-height:1.45">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef1f6"><tr><td align="center" style="padding:16px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:6px">
<tr><td style="background:#0a0e1a;padding:16px 20px;border-radius:6px 6px 0 0"><span style="font-family:'Courier New',monospace;font-weight:bold;font-size:18px;color:#00f0ff">VEILLE&nbsp;OSINT</span></td></tr>
<tr><td style="padding:20px">
<h1 style="margin:0 0 4px;font-size:20px">${esc(name)}</h1>
<p style="margin:0 0 12px;color:#333">${esc(count)} depuis votre dernier envoi${more ? ` (les ${shown} plus récents sont listés)` : ''}.</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rowsHtml}</table>
<p style="margin:20px 0 0;padding-top:12px;border-top:1px solid #d5dae3;font-size:13px;color:#444">Vous recevez ce message parce que vous avez créé l’alerte « ${esc(name)} » sur Veille OSINT.
<a href="${esc(manage)}" style="color:#0067a3">Modifier, mettre en pause ou supprimer vos alertes</a>.</p>
</td></tr></table></td></tr></table></body></html>`;

  const lines = a.items.map((it) => {
    const url = safeUrl(it.url);
    const meta = [KIND_LABEL[it.kind] ?? 'Résultat', oneLine(it.source, 80), formatDate(it.published_at)].filter(Boolean).join(' · ');
    return `- ${oneLine(it.title, 300) || 'Sans titre'}\n  ${meta}${url ? `\n  ${url}` : ''}`;
  });
  const text = [
    `${name}`,
    `${count} depuis votre dernier envoi${more ? ` (les ${shown} plus récents sont listés)` : ''}.`,
    '',
    ...lines,
    '',
    `Modifier, mettre en pause ou supprimer vos alertes : ${manage}`,
  ].join('\n');

  return { subject, html, text };
}
