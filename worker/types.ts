// Types minimaux (pas de dépendance à @cloudflare/workers-types).

export interface KVLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
}

export interface AssetsLike {
  fetch(request: Request): Promise<Response>;
}

export interface Env {
  /** URL du projet Supabase (publique) */
  SUPABASE_URL: string;
  /** Clé publishable (publique, lecture anonyme) : sert à /api/home si le secret manque */
  SUPABASE_ANON_KEY: string;
  /** Clé secrète service_role : À DÉFINIR comme secret Cloudflare, jamais dans le dépôt */
  SUPABASE_SERVICE_ROLE_KEY?: string;
  /** Espace KV (dédoublonnage + cache d'accueil) ; facultatif : le Worker fonctionne sans */
  CACHE?: KVLike;
  ASSETS?: AssetsLike;
  /** Nombre de flux relevés par exécution (1-10, défaut 2) */
  INGEST_SOURCES_PER_RUN?: string;
}

export interface ScheduledEventLike {
  cron: string;
  scheduledTime: number;
}

export interface ExecutionContextLike {
  waitUntil(promise: Promise<unknown>): void;
}

/** Élément de flux normalisé, prêt pour public.ingest_feed_items */
export interface FeedItem {
  url: string;
  title: string;
  excerpt: string | null;
  author: string | null;
  published_at: string | null;
  content_type: 'article' | 'video' | 'podcast';
}

export interface DueSource {
  id: string;
  feed_url: string;
  kind: string;
  language: string;
  etag: string | null;
  last_modified: string | null;
}

export type FetchOutcome =
  | { status: 'not_modified' }
  | { status: 'ok'; items: FeedItem[]; etag: string | null; last_modified: string | null }
  | { status: 'error'; error: string };
