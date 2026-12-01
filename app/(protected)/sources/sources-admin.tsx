'use client';

import { useCallback, useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { CyberCard } from '@/components/ui/cyber-card';
import { NeonButton } from '@/components/ui/neon-button';
import { Chip, Tag } from '@/components/chip';
import { ListState } from '@/components/list-state';
import { inputCls } from '@/components/search-filters';
import { friendlyError } from '@/lib/api';
import { getSupabase } from '@/lib/supabase/client';
import { useThemes } from '@/lib/use-reference';
import { formatDate } from '@/components/result-card';
import type { SourceRss } from '@/lib/types';

interface FetchState {
  source_id: string;
  last_success_at: string | null;
  last_error: string | null;
  consecutive_errors: number;
}

const KINDS = ['presse', 'cyber', 'institutionnel', 'economie', 'geopolitique', 'officiel'];
const SCOPES = ['nationale', 'regionale', 'departementale', 'locale', 'specialisee'];

interface TerritoryChoice {
  id: string;
  name: string;
  type: 'zds' | 'reg' | 'dep';
}

/** Zones de défense, régions et départements proposés pour rattacher une source à un territoire. */
function useTerritoryChoices(): TerritoryChoice[] {
  const [rows, setRows] = useState<TerritoryChoice[]>([]);
  useEffect(() => {
    let active = true;
    getSupabase()
      .from('territories')
      .select('id,name,type')
      .in('type', ['zds', 'reg', 'dep'])
      .order('name')
      .then(({ data }) => active && setRows((data as TerritoryChoice[]) ?? []));
    return () => {
      active = false;
    };
  }, []);
  return rows;
}

export interface ParsedLine {
  name: string;
  feed_url: string;
}

/** « Nom | https://… » ou simplement « https://… » (une ligne par flux). Retourne aussi les lignes refusées. */
export function parseBulk(text: string): { ok: ParsedLine[]; rejected: string[] } {
  const ok: ParsedLine[] = [];
  const rejected: string[] = [];
  const seen = new Set<string>();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const bar = line.lastIndexOf('|');
    const urlPart = (bar === -1 ? line : line.slice(bar + 1)).trim();
    let u: URL;
    try {
      u = new URL(urlPart);
    } catch {
      rejected.push(line);
      continue;
    }
    if (u.protocol !== 'https:' || u.username || u.password || urlPart.length > 2000) {
      rejected.push(line);
      continue;
    }
    if (seen.has(u.toString())) continue;
    seen.add(u.toString());
    const name = (bar === -1 ? u.hostname.replace(/^www\./, '') : line.slice(0, bar).trim()).slice(0, 120);
    ok.push({ name: name.length >= 2 ? name : u.hostname, feed_url: u.toString() });
  }
  return { ok, rejected };
}

const EMPTY = { name: '', feed_url: '', site_url: '', kind: 'presse', scope: 'nationale', fetch_interval_minutes: 60, themes: [] as string[], territory: '' };

export function SourcesAdmin() {
  const { themes } = useThemes();
  const [rows, setRows] = useState<SourceRss[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [states, setStates] = useState<Record<string, FetchState>>({});
  const territories = useTerritoryChoices();
  const [bulk, setBulk] = useState({ text: '', kind: 'presse', scope: 'nationale', territory: '', interval: 60 });
  const [bulkMsg, setBulkMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const { data, error: e } = await getSupabase()
      .from('sources_rss')
      .select('id,name,feed_url,site_url,kind,scope,territory_ids,themes,language,fetch_interval_minutes,is_active')
      .order('name');
    if (e) setError(friendlyError(e));
    else {
      setError('');
      setRows((data as SourceRss[]) ?? []);
    }
    // État de collecte (lisible par les admins seulement) : un échec n'empêche pas d'afficher la liste
    const st = await getSupabase().from('source_fetch_state').select('source_id,last_success_at,last_error,consecutive_errors');
    if (!st.error) setStates(Object.fromEntries(((st.data as FetchState[]) ?? []).map((r) => [r.source_id, r])));
    setLoading(false);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    // Seules les adresses https sont acceptées ici ; le Worker revalide chaque adresse avant de la relever
    if (!/^https:\/\//i.test(form.feed_url.trim())) {
      setMsg({ ok: false, text: 'L’adresse du flux doit commencer par https://' });
      return;
    }
    const { error: err } = await getSupabase().from('sources_rss').insert({
      name: form.name.trim(),
      feed_url: form.feed_url.trim(),
      site_url: form.site_url.trim() || null,
      kind: form.kind,
      scope: form.scope,
      fetch_interval_minutes: form.fetch_interval_minutes,
      themes: form.themes,
      territory_ids: form.territory ? [form.territory] : [],
    });
    if (err) setMsg({ ok: false, text: /duplicate|unique/i.test(err.message) ? 'Ce flux existe déjà.' : 'Ajout impossible : vérifiez les champs.' });
    else {
      setMsg({ ok: true, text: 'Source ajoutée.' });
      setForm(EMPTY);
      void load();
    }
  };

  const importBulk = async (e: React.FormEvent) => {
    e.preventDefault();
    setBulkMsg(null);
    const { ok, rejected } = parseBulk(bulk.text);
    if (ok.length === 0) {
      setBulkMsg({ ok: false, text: 'Aucune adresse https valide trouvée.' });
      return;
    }
    if (ok.length > 200) {
      setBulkMsg({ ok: false, text: 'Maximum 200 flux à la fois.' });
      return;
    }
    setBulkBusy(true);
    const { data, error: err } = await getSupabase()
      .from('sources_rss')
      .upsert(
        ok.map((l) => ({
          name: l.name,
          feed_url: l.feed_url,
          kind: bulk.kind,
          scope: bulk.scope,
          fetch_interval_minutes: bulk.interval,
          territory_ids: bulk.territory ? [bulk.territory] : [],
        })),
        { onConflict: 'feed_url', ignoreDuplicates: true },
      )
      .select('id');
    setBulkBusy(false);
    if (err) {
      setBulkMsg({ ok: false, text: 'Import impossible : vérifiez les champs et réessayez.' });
      return;
    }
    const added = data?.length ?? 0;
    setBulkMsg({
      ok: true,
      text: `${added} source${added > 1 ? 's' : ''} ajoutée${added > 1 ? 's' : ''}, ${ok.length - added} déjà présente${ok.length - added > 1 ? 's' : ''}${rejected.length ? `, ${rejected.length} ligne${rejected.length > 1 ? 's' : ''} ignorée${rejected.length > 1 ? 's' : ''} (adresse https invalide)` : ''}.`,
    });
    setBulk((b) => ({ ...b, text: '' }));
    void load();
  };

  const toggle = async (s: SourceRss) => {
    const { error: err } = await getSupabase().from('sources_rss').update({ is_active: !s.is_active }).eq('id', s.id);
    if (err) setMsg({ ok: false, text: 'Modification impossible.' });
    else void load();
  };
  const remove = async (s: SourceRss) => {
    if (!window.confirm(`Supprimer la source « ${s.name} » ? Les articles déjà collectés sont conservés.`)) return;
    const { error: err } = await getSupabase().from('sources_rss').delete().eq('id', s.id);
    if (err) setMsg({ ok: false, text: 'Suppression impossible.' });
    else void load();
  };

  const set = <K extends keyof typeof EMPTY>(k: K, v: (typeof EMPTY)[K]) => setForm((f) => ({ ...f, [k]: v }));

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <h1 className="font-mono text-3xl font-bold text-cyber-lime">Sources RSS</h1>
        <p className="max-w-3xl text-cyber-muted">Flux collectés automatiquement par le Worker Cloudflare (toutes les 2 minutes, selon l’intervalle de chaque source). Réservé aux administrateurs.</p>
      </header>

      <section aria-labelledby="h-add" className="space-y-3">
        <h2 id="h-add" className="font-mono text-xl font-bold">Ajouter une source</h2>
        <CyberCard tone="lime">
          <form onSubmit={add} className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="s-name" className="mb-1 block text-sm text-cyber-muted">Nom</label>
              <input id="s-name" required minLength={2} maxLength={120} value={form.name} onChange={(e) => set('name', e.target.value)} className={inputCls} />
            </div>
            <div>
              <label htmlFor="s-site" className="mb-1 block text-sm text-cyber-muted">Site (facultatif)</label>
              <input id="s-site" type="url" value={form.site_url} onChange={(e) => set('site_url', e.target.value)} className={inputCls} />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="s-feed" className="mb-1 block text-sm text-cyber-muted">Adresse du flux RSS / Atom</label>
              <input id="s-feed" type="url" required placeholder="https://…" value={form.feed_url} onChange={(e) => set('feed_url', e.target.value)} className={`${inputCls} font-mono`} />
            </div>
            <div>
              <label htmlFor="s-kind" className="mb-1 block text-sm text-cyber-muted">Type</label>
              <select id="s-kind" value={form.kind} onChange={(e) => set('kind', e.target.value)} className={inputCls}>
                {KINDS.map((k) => <option key={k}>{k}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="s-scope" className="mb-1 block text-sm text-cyber-muted">Portée</label>
              <select id="s-scope" value={form.scope} onChange={(e) => set('scope', e.target.value)} className={inputCls}>
                {SCOPES.map((k) => <option key={k}>{k}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="s-terr" className="mb-1 block text-sm text-cyber-muted">Territoire de la source (facultatif)</label>
              <TerritorySelect id="s-terr" value={form.territory} onChange={(v) => set('territory', v)} options={territories} />
            </div>
            <div>
              <label htmlFor="s-int" className="mb-1 block text-sm text-cyber-muted">Intervalle de collecte (minutes, 15 à 1440)</label>
              <input id="s-int" type="number" min={15} max={1440} value={form.fetch_interval_minutes} onChange={(e) => set('fetch_interval_minutes', Number(e.target.value))} className={`${inputCls} font-mono`} />
            </div>
            <fieldset className="sm:col-span-2">
              <legend className="mb-1 text-sm text-cyber-muted">Thématiques par défaut</legend>
              <div className="flex flex-wrap gap-1.5">
                {themes.map((t) => (
                  <Chip key={t.slug} tone={t.tone} pressed={form.themes.includes(t.slug)} onClick={() => set('themes', form.themes.includes(t.slug) ? form.themes.filter((x) => x !== t.slug) : [...form.themes, t.slug])}>
                    {t.label}
                  </Chip>
                ))}
              </div>
            </fieldset>
            <div className="sm:col-span-2">
              <NeonButton type="submit" tone="lime">Ajouter</NeonButton>
            </div>
          </form>
        </CyberCard>
        {msg && <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'text-sm text-cyber-lime' : 'text-sm text-cyber-magenta'}>{msg.text}</p>}
      </section>

      <section aria-labelledby="h-bulk" className="space-y-3">
        <h2 id="h-bulk" className="font-mono text-xl font-bold">Importer plusieurs flux d’un coup</h2>
        <CyberCard tone="lime">
          <form onSubmit={(e) => void importBulk(e)} className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label htmlFor="b-text" className="mb-1 block text-sm text-cyber-muted">
                Un flux par ligne : <code className="font-mono">https://…</code> ou <code className="font-mono">Nom | https://…</code> (les lignes commençant par # sont ignorées)
              </label>
              <textarea
                id="b-text"
                rows={7}
                value={bulk.text}
                onChange={(e) => setBulk((b) => ({ ...b, text: e.target.value }))}
                placeholder={'La Dépêche | https://www.ladepeche.fr/rss.xml\nhttps://www.midilibre.fr/rss.xml'}
                className={`${inputCls} h-auto py-2 font-mono text-xs`}
              />
            </div>
            <div>
              <label htmlFor="b-kind" className="mb-1 block text-sm text-cyber-muted">Type (pour toutes les lignes)</label>
              <select id="b-kind" value={bulk.kind} onChange={(e) => setBulk((b) => ({ ...b, kind: e.target.value }))} className={inputCls}>
                {KINDS.map((k) => <option key={k}>{k}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="b-scope" className="mb-1 block text-sm text-cyber-muted">Portée</label>
              <select id="b-scope" value={bulk.scope} onChange={(e) => setBulk((b) => ({ ...b, scope: e.target.value }))} className={inputCls}>
                {SCOPES.map((k) => <option key={k}>{k}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="b-terr" className="mb-1 block text-sm text-cyber-muted">Territoire (zone, région ou département)</label>
              <TerritorySelect id="b-terr" value={bulk.territory} onChange={(v) => setBulk((b) => ({ ...b, territory: v }))} options={territories} />
            </div>
            <div>
              <label htmlFor="b-int" className="mb-1 block text-sm text-cyber-muted">Intervalle (minutes, 15 à 1440)</label>
              <input id="b-int" type="number" min={15} max={1440} value={bulk.interval} onChange={(e) => setBulk((b) => ({ ...b, interval: Math.min(1440, Math.max(15, Number(e.target.value) || 60)) }))} className={`${inputCls} font-mono`} />
            </div>
            <div className="sm:col-span-2">
              <NeonButton type="submit" tone="lime" disabled={bulkBusy}>{bulkBusy ? 'Import…' : 'Importer'}</NeonButton>
            </div>
          </form>
        </CyberCard>
        {bulkMsg && <p role={bulkMsg.ok ? 'status' : 'alert'} className={bulkMsg.ok ? 'text-sm text-cyber-lime' : 'text-sm text-cyber-magenta'}>{bulkMsg.text}</p>}
        <p className="text-sm text-cyber-muted">
          Les articles sont rattachés au territoire de leur source, et aussi aux régions et départements cités dans leur titre : vous filtrez ensuite par zone, région ou département dans la recherche et la page Presse.
        </p>
      </section>

      <section aria-labelledby="h-src" className="space-y-3">
        <h2 id="h-src" className="font-mono text-xl font-bold">Sources configurées ({rows.length})</h2>
        <ListState loading={loading} error={error} empty={rows.length === 0} emptyText="Aucune source pour le moment. Ajoutez-en une ci-dessus." onRetry={() => void load()}>
          <ul className="space-y-3">
            {rows.map((s) => (
              <li key={s.id}>
                <CyberCard tone={s.is_active ? 'lime' : 'cyan'} className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-semibold">{s.name}</h3>
                    <Tag tone="lime">{s.kind}</Tag>
                    <Tag>{s.scope}</Tag>
                    <Tag tone={s.is_active ? 'lime' : 'amber'}>{s.is_active ? 'Active' : 'Désactivée'}</Tag>
                  </div>
                  <p className="break-all font-mono text-xs text-cyber-muted">{s.feed_url}</p>
                  <FetchStatus state={states[s.id]} />
                  <div className="flex flex-wrap gap-2">
                    <NeonButton size="sm" variant="outline" tone="lime" onClick={() => void toggle(s)}>
                      {s.is_active ? 'Désactiver' : 'Activer'}
                    </NeonButton>
                    <NeonButton size="sm" variant="ghost" tone="magenta" onClick={() => void remove(s)}>
                      <Trash2 aria-hidden="true" className="h-4 w-4" /> Supprimer
                      <span className="sr-only"> {s.name}</span>
                    </NeonButton>
                  </div>
                </CyberCard>
              </li>
            ))}
          </ul>
        </ListState>
      </section>
    </div>
  );
}

function FetchStatus({ state }: { state?: FetchState }) {
  if (!state) return null;
  if (state.consecutive_errors > 0) {
    return (
      <p role="status" className="text-sm text-cyber-amber">
        {state.consecutive_errors} échec{state.consecutive_errors > 1 ? 's' : ''} de suite
        {state.last_error ? ` — ${state.last_error}` : ''}
        {state.last_success_at ? ` (dernière réussite : ${formatDate(state.last_success_at)})` : ' (jamais relevée avec succès)'}
      </p>
    );
  }
  return (
    <p className="text-sm text-cyber-muted">
      {state.last_success_at ? `Dernière relève réussie : ${formatDate(state.last_success_at)}` : 'Pas encore relevée.'}
    </p>
  );
}

function TerritorySelect({ id, value, onChange, options }: { id: string; value: string; onChange: (v: string) => void; options: TerritoryChoice[] }) {
  const group = (type: TerritoryChoice['type'], label: string) => (
    <optgroup label={label}>
      {options.filter((o) => o.type === type).map((o) => (
        <option key={o.id} value={o.id}>{o.name}</option>
      ))}
    </optgroup>
  );
  return (
    <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={inputCls}>
      <option value="">Aucun (national)</option>
      {group('zds', 'Zones de défense et de sécurité')}
      {group('reg', 'Régions')}
      {group('dep', 'Départements')}
    </select>
  );
}
