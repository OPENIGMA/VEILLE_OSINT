# Worker de collecte et d'alertes (ÉTAPES 5 et 6)

Un seul Worker Cloudflare (plan gratuit) fait trois choses : collecter, déclencher les alertes e-mail, servir l'API :

| Déclencheur | Fréquence (UTC) | Rôle |
|---|---|---|
| Cron `*/2 * * * *` | toutes les 2 min | relève 2 flux RSS/Atom dus (`claim_due_sources` → téléchargement → `ingest_feed_items` → `report_fetch_results`) |
| Cron `*/5 * * * *` | toutes les 5 min | data.gouv.fr : 1 tâche (région, département ou requête), 3 pages au plus |
| Cron `*/10 * * * *` | toutes les 10 min | recalcule l'instantané d'accueil et le met en cache (KV) |
| Cron `15 * * * *` | chaque heure à :15 | alertes e-mail : appelle la fonction Edge `send-alerts` (Supabase) avec la clé service ; c'est elle qui interroge la base et envoie via Resend |
| Cron `30 3 * * *` | chaque jour 03:30 UTC | purge (`purge_old_content`) : articles gardés **15 jours**, menaces 24 mois, favoris jamais purgés |
| HTTP `GET /api/home` | à la demande | compteurs + dernières alertes, servis depuis KV (repli : Supabase) |
| HTTP `GET /api/datagouv/search` | à la demande | recherche en direct dans TOUT le catalogue data.gouv.fr (rien n'est copié en base) |
| HTTP `GET /api/datagouv/dataset?id=` | à la demande | fiche d'un jeu de données + liste de ses fichiers |
| HTTP `GET /api/datagouv/preview?rid=` | à la demande | aperçu des lignes d'un CSV/XLSX (API tabulaire de data.gouv.fr) |

Le site statique (`out/`) est servi directement par Cloudflare : seul `/api/*` réveille le Worker
(`assets.run_worker_first` dans `wrangler.jsonc`).

## Budget du plan gratuit

| Limite | Valeur | Notre usage |
|---|---|---|
| Temps processeur / exécution | 10 ms | analyse d'un flux de 350 Ko ≈ 3,5 ms (mesuré sous Node, cas défavorable) ; flux plafonnés à 250 Ko, 40 éléments, 2 flux par exécution |
| Sous-requêtes / exécution | 50 | ≈ 10 (RSS), ≈ 8 (data.gouv.fr) ; le code plafonne à 10 flux |
| Requêtes HTTP / jour | 100 000 | seul `/api/home` (mis en cache 60 s côté navigateur et Cloudflare) |
| KV | 1 000 écritures, 100 000 lectures / jour | écritures uniquement si du nouveau (≈ 150 à 400 / jour) |
| Crons | 5 | 5 (le maximum : plus aucun cron disponible) |

Le temps processeur réel chez Cloudflare ne se mesure qu'en production : en cas de message
« Exceeded CPU » dans les journaux, mettre `INGEST_SOURCES_PER_RUN` à `1` (variable dans `wrangler.jsonc`).

## data.gouv.fr : deux niveaux

1. **Index local** (cron) : jeux de données de vos territoires et thèmes, dans la base : filtrables par territoire/thème.
2. **Catalogue complet en direct** (`/api/datagouv/*`) : le Worker relaie l'API publique de data.gouv.fr
   (≈ 70 000 jeux de données) sans rien stocker. Le visiteur ne fournit jamais d'URL : seuls `q`, `page`, `format`, `sort`,
   un identifiant de jeu (`[A-Za-z0-9_-]{1,100}`) ou de fichier (UUID) sont acceptés ; les hôtes sont fixes
   (`www.data.gouv.fr`, `tabular-api.data.gouv.fr`). Réponses gardées 5 min en mémoire et par le navigateur (`Cache-Control`).
   Le cache de Cloudflare (Cache API) n'est pas utilisé : il ne fonctionne pas sur `*.workers.dev`.

L'aperçu s'appuie sur l'API tabulaire (CSV ≤ 100 Mo, XLSX ≤ 12,5 Mo, 50 lignes max par page). Pour les autres formats
et les fichiers trop gros : téléchargement direct.

## Garde-fous

* **Aucune clé dans le dépôt.** `SUPABASE_URL` et la clé *publishable* sont publiques par conception ;
  la clé secrète se définit comme **secret Cloudflare** `SUPABASE_SERVICE_ROLE_KEY`. Sans elle, la collecte
  est ignorée (message dans les journaux) mais le site et `/api/home` fonctionnent.
* **Anti-SSRF** : seules les URL `http(s)` publiques sont relevées (pas d'IP, `localhost`, `.local`,
  `.internal`, identifiants, ports exotiques) ; l'adresse finale après redirection est revérifiée.
* **Corps limité** à 250 Ko, délai de 8 s, pas d'analyseur XML (pas d'entités externes).
* **Dédoublonnage en deux temps** : KV (`seen:<source>`, 150 empreintes) évite d'envoyer deux fois la même chose ;
  la base reste l'arbitre (`url_hash` unique, `on conflict do nothing`). KV perdu = aucune conséquence.
* **Reprise sur erreur** : bail de 10 min (`claim_due_sources`), attente doublée à chaque échec (24 h max).

## Variables et secrets

| Nom | Où | Contenu |
|---|---|---|
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` | `wrangler.jsonc` (publiques) | projet et clé publishable |
| `INGEST_SOURCES_PER_RUN` | `wrangler.jsonc` | flux par exécution (1–10, défaut 2) |
| `SUPABASE_SERVICE_ROLE_KEY` | **secret Cloudflare** | clé secrète service_role (jamais dans le dépôt) |
| `CACHE` | KV | espace créé automatiquement au déploiement |

## Données collectées

* **Flux RSS/Atom** : sources de la table `sources_rss` (gérées dans la page admin « Sources »).
  Sources `cyber` → table `threats` (type, gravité et CVE déduits par règles) ; les autres → `articles_rss`.
  Thèmes et territoires de la source, complétés par l'étiquetage automatique (`theme_keywords`, noms de régions et départements).
* **data.gouv.fr** : jeux de données des régions Occitanie, PACA, Corse, des départements correspondants et de l'outre-mer,
  plus trois requêtes (cybersécurité, cybercriminalité, JO 2030). Première passe = rattrapage page par page ;
  ensuite seulement les jeux modifiés (curseur dans `ingest_state`, clé `datagouv`).
  Les champs de l'API sont lus de façon tolérante ; en cas d'écart, l'erreur est enregistrée dans `ingest_state`.

## Diagnostic

```sql
select name, last_success_at, consecutive_errors, last_error, next_fetch_at
from sources_rss s join source_fetch_state f on f.source_id = s.id order by name;

select key, value->'last_run' as last_run,
       (select jsonb_object_agg(k, v->'error') from jsonb_each(value->'jobs') j(k, v) where v->>'error' is not null) as errors
from ingest_state where key = 'datagouv';
```

## Tests

```bash
npm run test:worker   # 45 tests : Worker (analyseur, jobs, HTTP, crons, alertes) + fonction send-alerts
npm run test:unit     # 6 tests : exports CSV / PDF
npm run test:sql      # base : 480 vérifications (schéma, RLS, ingestion, purge, carte, stats, alertes)
npm run typecheck     # site + Worker + fonction Edge
npm run worker:dry-run
```

## Alertes e-mail (ÉTAPE 6)

Chaîne : cron Worker (:15) → fonction Edge `send-alerts` → Resend → `report_alert_results`.

- Le Worker envoie `SUPABASE_SERVICE_ROLE_KEY` à la fonction. Celle-ci n'a aucun secret d'authentification propre : elle appelle
  `claim_due_alerts` avec la clé reçue, et seul `service_role` peut exécuter cette fonction SQL (sinon : 401).
- Secrets à poser **côté Supabase** (Edge Functions → Secrets) : `RESEND_API_KEY`, `ALERT_FROM` (expéditeur sur un domaine vérifié chez Resend),
  `SITE_URL` (optionnel). Sans `RESEND_API_KEY`, la fonction vérifie l'accès, répond « skipped » et **aucune alerte n'avance** : rien n'est perdu.
- Le curseur `last_checked_at` n'avance qu'après un envoi réussi (ou s'il n'y a rien de nouveau). Échec : nouvel essai ~50 min plus tard,
  message court dans `last_error` (visible sur la page Alertes, jamais l'adresse ni la clé).
- Seules les adresses **confirmées** reçoivent des alertes. L'adresse est lue dans `auth.users` au moment de l'envoi, jamais copiée ni journalisée.
- Limite connue : le curseur utilise l'heure de la transaction de réservation ; un contenu validé en base *pendant* cette transaction
  pourrait, très rarement, être manqué par une alerte (jamais envoyé deux fois).
- Plafond du plan gratuit Resend : 100 e-mails/jour (3 000/mois). Sans domaine vérifié, `onboarding@resend.dev` ne livre qu'au propriétaire du compte Resend.
