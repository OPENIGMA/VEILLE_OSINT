-- ============================================================================
-- 8 — Collecte automatique (ÉTAPE 5)
--
-- Support SQL du Worker Cloudflare :
--   * ingest_state            : curseurs des tâches (data.gouv.fr, etc.)
--   * theme_keywords          : mots-clés → thèmes (étiquetage automatique)
--   * claim_due_sources()     : réserve les flux à relever (bail de 10 min)
--   * report_fetch_results()  : enregistre succès / erreurs, calcule la prochaine relève
--   * ingest_feed_items()     : un seul appel pour les articles ET les menaces cyber
--   * ingest_datagouv()       : jeux de données + étiquetage thématique
--   * home_snapshot()         : chiffres de la page d'accueil (mis en cache par le Worker)
--
-- Tout ce qui écrit est réservé à service_role (clé secrète du Worker).
-- ============================================================================

-- ---------------------------------------------------------------------------
-- ingest_state : petits curseurs clé → JSON, lisibles par les admins
-- ---------------------------------------------------------------------------
create table public.ingest_state (
  key         text primary key check (char_length(key) between 1 and 100),
  value       jsonb not null default '{}'::jsonb,
  updated_at  timestamptz not null default now()
);

create trigger ingest_state_touch_updated_at
  before update on public.ingest_state
  for each row execute function private.touch_updated_at();

alter table public.ingest_state enable row level security;
revoke all on public.ingest_state from anon, authenticated;
grant select on public.ingest_state to authenticated;

create policy ingest_state_admin_read on public.ingest_state
  for select to authenticated
  using ((select public.is_admin()));

-- ---------------------------------------------------------------------------
-- theme_keywords : « si le titre ou l'extrait contient X, ajouter le thème Y »
-- Lecture publique (données de référence), modification par les admins.
-- La recherche tient compte des accents et des pluriels (config fr_unaccent).
-- ---------------------------------------------------------------------------
create table public.theme_keywords (
  id          integer generated always as identity primary key,
  theme_slug  text not null references public.themes (slug) on delete cascade,
  keyword     text not null check (char_length(keyword) between 2 and 80),
  query       tsquery generated always as (phraseto_tsquery('public.fr_unaccent'::regconfig, keyword)) stored,
  unique (theme_slug, keyword)
);
create index theme_keywords_theme_idx on public.theme_keywords (theme_slug);

alter table public.theme_keywords enable row level security;
revoke all on public.theme_keywords from anon, authenticated;
grant select on public.theme_keywords to anon, authenticated;
grant insert, update, delete on public.theme_keywords to authenticated;

create policy theme_keywords_read on public.theme_keywords
  for select to anon, authenticated using (true);
create policy theme_keywords_admin_insert on public.theme_keywords
  for insert to authenticated with check ((select public.is_admin()));
create policy theme_keywords_admin_update on public.theme_keywords
  for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy theme_keywords_admin_delete on public.theme_keywords
  for delete to authenticated using ((select public.is_admin()));

insert into public.theme_keywords (theme_slug, keyword) values
  ('agriculture', 'agriculture'), ('agriculture', 'agriculteur'), ('agriculture', 'agricole'),
  ('agriculture', 'FNSEA'), ('agriculture', 'Confédération paysanne'), ('agriculture', 'éleveur'),
  ('agriculture', 'viticulteur'), ('agriculture', 'vendanges'),
  ('animalistes', 'animaliste'), ('animalistes', 'L214'), ('animalistes', 'cause animale'), ('animalistes', 'abattoir'),
  ('apologie', 'apologie du terrorisme'), ('apologie', 'apologie'),
  ('armees', 'armée'), ('armees', 'forces armées'), ('armees', 'militaire'),
  ('armees', 'ministère des Armées'), ('armees', 'état-major'),
  ('armes', 'trafic d''armes'), ('armes', 'port d''arme'), ('armes', 'armes à feu'),
  ('attentat', 'attentat'), ('attentat', 'attaque terroriste'), ('attentat', 'terroriste'),
  ('blocage', 'blocage'), ('blocage', 'barrage filtrant'), ('blocage', 'blocus'),
  ('chasse', 'chasse'), ('chasse', 'chasseur'),
  ('criminalite-organisee', 'criminalité organisée'), ('criminalite-organisee', 'narcotrafic'),
  ('criminalite-organisee', 'trafic de stupéfiants'), ('criminalite-organisee', 'mafia'),
  ('criminalite-organisee', 'crime organisé'), ('criminalite-organisee', 'narcobanditisme'),
  ('culte', 'lieu de culte'), ('culte', 'mosquée'), ('culte', 'synagogue'), ('culte', 'profanation'),
  ('culture', 'festival'), ('culture', 'musée'), ('culture', 'exposition'), ('culture', 'spectacle vivant'),
  ('cybercriminalite', 'cybercriminalité'), ('cybercriminalite', 'rançongiciel'), ('cybercriminalite', 'ransomware'),
  ('cybercriminalite', 'hameçonnage'), ('cybercriminalite', 'phishing'), ('cybercriminalite', 'cyberattaque'),
  ('cybercriminalite', 'fuite de données'),
  ('delinquance', 'délinquance'), ('delinquance', 'cambriolage'), ('delinquance', 'insécurité'),
  ('derives-sectaires', 'secte'), ('derives-sectaires', 'sectaire'), ('derives-sectaires', 'dérives sectaires'),
  ('derives-sectaires', 'gourou'), ('derives-sectaires', 'Miviludes'),
  ('drones', 'drone'), ('drones', 'anti-drone'),
  ('ecologie', 'écologie'), ('ecologie', 'écologiste'), ('ecologie', 'changement climatique'),
  ('ecologie', 'transition écologique'), ('ecologie', 'Soulèvements de la Terre'),
  ('ecologie', 'mégabassine'), ('ecologie', 'réchauffement climatique'),
  ('economie', 'économie'), ('economie', 'entreprise'), ('economie', 'emploi'), ('economie', 'chômage'),
  ('economie', 'plan social'), ('economie', 'licenciement'), ('economie', 'inflation'), ('economie', 'PME'),
  ('education', 'éducation nationale'), ('education', 'école'), ('education', 'lycée'),
  ('education', 'collège'), ('education', 'université'), ('education', 'enseignant'), ('education', 'baccalauréat'),
  ('elections-2027', 'présidentielle 2027'), ('elections-2027', 'élection présidentielle'),
  ('elections-2027', 'élections législatives'), ('elections-2027', 'candidat à l''Élysée'),
  ('emeute', 'émeute'), ('emeute', 'émeutier'), ('emeute', 'pillage'),
  ('energie', 'énergie'), ('energie', 'électricité'), ('energie', 'éolien'), ('energie', 'photovoltaïque'),
  ('energie', 'carburant'), ('energie', 'hydrogène'), ('energie', 'Enedis'),
  ('ferroviaire', 'SNCF'), ('ferroviaire', 'ferroviaire'), ('ferroviaire', 'TGV'), ('ferroviaire', 'cheminot'),
  ('ferroviaire', 'voie ferrée'),
  ('free-party', 'free party'), ('free-party', 'rave party'), ('free-party', 'sound system'),
  ('gilets-jaunes', 'gilets jaunes'), ('gilets-jaunes', 'gilet jaune'),
  ('greve', 'grève'), ('greve', 'gréviste'), ('greve', 'préavis de grève'), ('greve', 'intersyndicale'),
  ('ingerences-etrangeres', 'ingérence'), ('ingerences-etrangeres', 'ingérence étrangère'),
  ('ingerences-etrangeres', 'désinformation'), ('ingerences-etrangeres', 'Viginum'),
  ('ingerences-etrangeres', 'manipulation de l''information'), ('ingerences-etrangeres', 'espionnage'),
  ('ingerences-etrangeres', 'opération d''influence'),
  ('installation-illicite', 'installation illicite'), ('installation-illicite', 'gens du voyage'),
  ('installation-illicite', 'stationnement illicite'), ('installation-illicite', 'grand passage'),
  ('joph2030', 'Jeux olympiques d''hiver 2030'), ('joph2030', 'JOP 2030'), ('joph2030', 'JO 2030'),
  ('joph2030', 'JOPH 2030'), ('joph2030', 'Alpes françaises 2030'), ('joph2030', 'Alpes 2030'),
  ('nucleaire', 'nucléaire'), ('nucleaire', 'centrale nucléaire'), ('nucleaire', 'EPR'), ('nucleaire', 'uranium'),
  ('nucleaire', 'Orano'), ('nucleaire', 'Cadarache'), ('nucleaire', 'Tricastin'),
  ('occupation', 'occupation illicite'), ('occupation', 'occupation des locaux'),
  ('peche', 'pêche'), ('peche', 'pêcheur'), ('peche', 'aquaculture'), ('peche', 'conchyliculture'),
  ('projet-amenagement-conteste', 'projet contesté'), ('projet-amenagement-conteste', 'zone à défendre'),
  ('projet-amenagement-conteste', 'ZAD'), ('projet-amenagement-conteste', 'A69'),
  ('projet-amenagement-conteste', 'enquête publique'),
  ('proselytisme', 'prosélytisme'), ('proselytisme', 'prédicateur'),
  ('radicalisation', 'radicalisation'), ('radicalisation', 'radicalisé'), ('radicalisation', 'fiche S'),
  ('radicalisation', 'djihadiste'), ('radicalisation', 'jihadiste'), ('radicalisation', 'islamiste'),
  ('sante', 'santé'), ('sante', 'hôpital'), ('sante', 'hospitalier'), ('sante', 'urgences'),
  ('sante', 'médecin'), ('sante', 'épidémie'), ('sante', 'agence régionale de santé'),
  ('sante', 'déserts médicaux'), ('sante', 'EHPAD'),
  ('separatisme', 'séparatisme'), ('separatisme', 'communautarisme'), ('separatisme', 'entrisme'),
  ('separatisme', 'Frères musulmans'),
  ('sport', 'sport'), ('sport', 'sportif'), ('sport', 'football'), ('sport', 'rugby'), ('sport', 'championnat'),
  ('sport', 'Jeux olympiques'), ('sport', 'stade'), ('sport', 'handball'), ('sport', 'cyclisme'),
  ('sport', 'Tour de France'), ('sport', 'marathon'),
  ('squat', 'squat'), ('squat', 'squatteur'), ('squat', 'squatté'),
  ('survivalisme', 'survivalisme'), ('survivalisme', 'survivaliste'), ('survivalisme', 'collapsologie'),
  ('teknival', 'teknival'),
  ('transports', 'transport'), ('transports', 'aéroport'), ('transports', 'autoroute'),
  ('transports', 'tramway'), ('transports', 'métro'), ('transports', 'trafic aérien'),
  ('transports', 'contrôleurs aériens'),
  ('ultra-droite', 'ultra-droite'), ('ultra-droite', 'ultradroite'), ('ultra-droite', 'extrême droite'),
  ('ultra-droite', 'néonazi'), ('ultra-droite', 'identitaire'),
  ('ultra-gauche', 'ultra-gauche'), ('ultra-gauche', 'ultragauche'), ('ultra-gauche', 'extrême gauche'),
  ('ultra-gauche', 'anarchiste'), ('ultra-gauche', 'black bloc'),
  ('violences-urbaines', 'violences urbaines'), ('violences-urbaines', 'voitures brûlées'),
  ('violences-urbaines', 'véhicules incendiés'), ('violences-urbaines', 'mortiers d''artifice'),
  ('visite-officielle', 'visite officielle'), ('visite-officielle', 'déplacement du président'),
  ('visite-officielle', 'déplacement du Premier ministre'), ('visite-officielle', 'visite du ministre'),
  ('visite-officielle', 'visite de la ministre'), ('visite-officielle', 'déplacement ministériel')
on conflict (theme_slug, keyword) do nothing;

-- ---------------------------------------------------------------------------
-- Étiquetage automatique (thèmes et territoires) à partir d'un texte
-- ---------------------------------------------------------------------------
create or replace function private.detect_themes(p_text text)
returns text[]
language plpgsql
stable
set search_path = public, extensions
as $$
declare
  v_vec tsvector;
begin
  if coalesce(p_text, '') = '' then
    return '{}';
  end if;
  v_vec := to_tsvector('public.fr_unaccent'::regconfig, left(p_text, 3000));
  return coalesce(
    (select array_agg(distinct k.theme_slug order by k.theme_slug)
       from public.theme_keywords k
      where v_vec @@ k.query),
    '{}');
end;
$$;

-- Régions et départements cités dans le texte. Les noms qui sont aussi des mots
-- courants (Nord, Lot, Manche, Cher, Vienne, Orne, Ain, Eure, Réunion) sont
-- ignorés pour éviter les faux positifs ; les sources régionales portent déjà
-- leur territoire.
create or replace function private.detect_territories(p_text text)
returns text[]
language plpgsql
stable
set search_path = public, extensions
as $$
declare
  v_vec tsvector;
begin
  if coalesce(p_text, '') = '' then
    return '{}';
  end if;
  v_vec := to_tsvector('public.fr_unaccent'::regconfig, left(p_text, 3000));
  return coalesce(
    (select array_agg(t.id order by t.id)
       from public.territories t
      where t.type in ('reg', 'dep')
        and lower(t.name) not in ('nord', 'lot', 'manche', 'cher', 'vienne', 'orne', 'ain', 'eure', 'la réunion', 'réunion')
        and v_vec @@ phraseto_tsquery('public.fr_unaccent'::regconfig, t.name)),
    '{}');
end;
$$;

-- Classement d'un élément de veille cyber (règles simples et explicables)
create or replace function private.classify_threat(p_title text, p_summary text, p_url text)
returns table (kind text, severity text, cve_ids text[])
language plpgsql
immutable
set search_path = public
as $$
declare
  v_text text := coalesce(p_title, '') || ' ' || coalesce(p_summary, '') || ' ' || coalesce(p_url, '');
begin
  kind :=
    case
      when v_text ~* 'CERTFR-[0-9]{4}-(ALE|AVI)-' then 'vulnerabilite'
      when v_text ~* 'CVE-[0-9]{4}-[0-9]{4,7}'    then 'vulnerabilite'
      when v_text ~* 'vuln[ée]rabilit' then 'vulnerabilite'
      when v_text ~* 'ran[cç]ongiciel|ransomware|cyberattaque|cyber-attaque|ddos|compromission' then 'cyberattaque'
      when v_text ~* 'ing[ée]rence' then 'ingerence'
      when v_text ~* 'd[ée]sinformation|manipulation de l.information' then 'desinformation'
      when v_text ~* 'espionnage' then 'espionnage'
      when v_text ~* 'cybercriminalit|hame[cç]onnage|phishing|escroquerie' then 'cybercriminalite'
      else 'autre'
    end;

  severity :=
    case
      when v_text ~* 'z[ée]ro[- ]?day|0-day|activement exploit|exploitation active|vuln[ée]rabilit[ée] critique|critical' then 'critique'
      when v_text ~* 'CERTFR-[0-9]{4}-ALE-' then 'eleve'
      when v_text ~* 'ran[cç]ongiciel|ransomware|ex[ée]cution de code|prise de contr[ôo]le' then 'eleve'
      when v_text ~* 'CERTFR-[0-9]{4}-AVI-|CVE-[0-9]{4}-[0-9]{4,7}|vuln[ée]rabilit' then 'modere'
      else 'info'
    end;

  cve_ids := coalesce(
    (select array_agg(distinct upper(m[1]))
       from regexp_matches(v_text, '(CVE-[0-9]{4}-[0-9]{4,7})', 'gi') as m),
    '{}');
  return next;
end;
$$;

-- ---------------------------------------------------------------------------
-- claim_due_sources : réserve les flux à relever
-- Un « bail » de 10 minutes évite qu'un même flux soit relevé deux fois en
-- parallèle ou reboucle indéfiniment si le Worker plante.
-- ---------------------------------------------------------------------------
create or replace function public.claim_due_sources(p_limit integer default 3)
returns table (id uuid, feed_url text, kind text, language text, etag text, last_modified text)
language plpgsql
set search_path = public
as $$
#variable_conflict use_column
begin
  if p_limit is null or p_limit < 1 or p_limit > 20 then
    raise exception 'p_limit doit être entre 1 et 20' using errcode = '22023';
  end if;

  return query
  with due as (
    select s.id as source_id
      from public.sources_rss s
      join public.source_fetch_state f on f.source_id = s.id
     where s.is_active and f.next_fetch_at <= now()
     order by f.next_fetch_at
     limit p_limit
       for update of f skip locked
  ), lease as (
    update public.source_fetch_state f
       set next_fetch_at = now() + interval '10 minutes',
           last_fetched_at = now()
      from due
     where f.source_id = due.source_id
    returning f.source_id as sid, f.etag as e, f.last_modified as lm
  )
  select s.id, s.feed_url, s.kind, s.language, l.e, l.lm
    from lease l
    join public.sources_rss s on s.id = l.sid;
end;
$$;

-- ---------------------------------------------------------------------------
-- report_fetch_results : [{source_id, status: ok|not_modified|error, etag, last_modified, error}]
-- Succès : prochaine relève dans fetch_interval_minutes.
-- Erreur : attente doublée à chaque échec consécutif (24 h maximum).
-- ---------------------------------------------------------------------------
create or replace function public.report_fetch_results(p_results jsonb)
returns integer
language plpgsql
set search_path = public
as $$
declare
  v_count integer;
begin
  if p_results is null or jsonb_typeof(p_results) <> 'array' then
    raise exception 'p_results doit être un tableau JSON' using errcode = '22023';
  end if;
  if jsonb_array_length(p_results) > 50 then
    raise exception 'Trop de résultats (50 maximum)' using errcode = '22023';
  end if;

  with r as (
    select
      private.safe_uuid(x ->> 'source_id')      as source_id,
      case when x ->> 'status' in ('ok', 'not_modified') then x ->> 'status' else 'error' end as status,
      left(nullif(x ->> 'etag', ''), 300)       as etag,
      left(nullif(x ->> 'last_modified', ''), 100) as last_modified,
      left(nullif(x ->> 'error', ''), 500)      as error
    from jsonb_array_elements(p_results) x
  ), up as (
    update public.source_fetch_state f
       set etag               = case when r.status = 'ok' then r.etag else f.etag end,
           last_modified      = case when r.status = 'ok' then r.last_modified else f.last_modified end,
           last_fetched_at    = now(),
           last_success_at    = case when r.status = 'error' then f.last_success_at else now() end,
           last_error         = case when r.status = 'error' then coalesce(r.error, 'erreur inconnue') else null end,
           consecutive_errors = case when r.status = 'error' then f.consecutive_errors + 1 else 0 end,
           next_fetch_at      = now() + make_interval(mins =>
                                  case when r.status = 'error'
                                       then least(s.fetch_interval_minutes * power(2, least(f.consecutive_errors + 1, 6))::integer, 1440)
                                       else s.fetch_interval_minutes end)
      from r
      join public.sources_rss s on s.id = r.source_id
     where f.source_id = r.source_id
    returning 1
  )
  select count(*) into v_count from up;

  return v_count;
end;
$$;

-- ---------------------------------------------------------------------------
-- ingest_feed_items : éléments issus des flux RSS/Atom
--   [{source_id, url, title, excerpt, author, published_at, language, content_type}]
-- Sources de type « cyber » → table threats (classées par règles) ;
-- autres sources → table articles_rss. Thèmes et territoires de la source sont
-- repris, complétés par l'étiquetage automatique.
-- ---------------------------------------------------------------------------
create or replace function public.ingest_feed_items(p_items jsonb)
returns jsonb
language plpgsql
set search_path = public, extensions
as $$
declare
  v_articles jsonb;
  v_threats  jsonb;
  v_n_art    integer := 0;
  v_n_thr    integer := 0;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'p_items doit être un tableau JSON' using errcode = '22023';
  end if;
  if jsonb_array_length(p_items) > 500 then
    raise exception 'Trop d''éléments (500 maximum par appel)' using errcode = '22023';
  end if;

  with base as (
    select i,
           s.id as sid, s.kind, s.themes as s_themes, s.territory_ids as s_terr, s.language as s_lang,
           coalesce(i ->> 'title', '') || ' ' || coalesce(i ->> 'excerpt', '') as txt
      from jsonb_array_elements(p_items) i
      join public.sources_rss s on s.id = private.safe_uuid(i ->> 'source_id')
  )
  select
    coalesce(jsonb_agg(
      (b.i - 'themes' - 'territory_ids') || jsonb_build_object(
        'source_id', b.sid,
        'language', coalesce(nullif(b.i ->> 'language', ''), b.s_lang),
        'content_type', case when b.kind = 'officiel' then 'publication_officielle'
                             else coalesce(b.i ->> 'content_type', 'article') end,
        'themes', to_jsonb(array(select distinct x from unnest(b.s_themes || private.detect_themes(b.txt)) x)),
        'territory_ids', to_jsonb((array(select distinct x from unnest(b.s_terr || private.detect_territories(b.txt)) x))[1:10])
      )) filter (where b.kind <> 'cyber'), '[]'::jsonb),
    coalesce(jsonb_agg(
      (b.i - 'themes' - 'territory_ids') || jsonb_build_object(
        'source_id', b.sid,
        'summary', b.i ->> 'excerpt',
        'kind', c.kind,
        'severity', c.severity,
        'cve_ids', to_jsonb(c.cve_ids),
        'themes', to_jsonb(array(select distinct x from unnest(b.s_themes || private.detect_themes(b.txt)) x)),
        'territory_ids', to_jsonb((array(select distinct x from unnest(b.s_terr || private.detect_territories(b.txt)) x))[1:10])
      )) filter (where b.kind = 'cyber'), '[]'::jsonb)
    into v_articles, v_threats
  from base b
  left join lateral private.classify_threat(b.i ->> 'title', b.i ->> 'excerpt', b.i ->> 'url') c on b.kind = 'cyber';

  if jsonb_array_length(v_articles) > 0 then
    v_n_art := public.ingest_articles(v_articles);
  end if;
  if jsonb_array_length(v_threats) > 0 then
    v_n_thr := public.ingest_threats(v_threats);
  end if;

  return jsonb_build_object('articles', v_n_art, 'threats', v_n_thr);
end;
$$;

-- ---------------------------------------------------------------------------
-- ingest_datagouv : jeux de données (upsert) + étiquetage thématique
-- ---------------------------------------------------------------------------
create or replace function public.ingest_datagouv(p_items jsonb)
returns integer
language plpgsql
set search_path = public, extensions
as $$
declare
  v_items jsonb;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'p_items doit être un tableau JSON' using errcode = '22023';
  end if;
  if jsonb_array_length(p_items) > 500 then
    raise exception 'Trop d''éléments (500 maximum par appel)' using errcode = '22023';
  end if;

  select coalesce(jsonb_agg(
           (i - 'themes') || jsonb_build_object(
             'themes', to_jsonb(private.detect_themes(
               coalesce(i ->> 'title', '') || ' ' || coalesce(i ->> 'description', '') || ' ' ||
               coalesce(array_to_string(private.text_array(i -> 'tags'), ' '), '')))
           )), '[]'::jsonb)
    into v_items
    from jsonb_array_elements(p_items) i;

  return public.ingest_datasets(v_items);
end;
$$;

-- ---------------------------------------------------------------------------
-- home_snapshot : chiffres et dernières alertes de la page d'accueil.
-- Données déjà publiques (lecture anonyme) : exécutable par tous. Le Worker la
-- met en cache dans KV pour ne pas interroger la base à chaque visite.
-- ---------------------------------------------------------------------------
create or replace function public.home_snapshot()
returns jsonb
language sql
stable
set search_path = public
as $$
  select jsonb_build_object(
    'generated_at', now(),
    'counts', jsonb_build_object(
      'articles', (select count(*) from public.articles_rss),
      'datasets', (select count(*) from public.datasets_datagouv),
      'threats',  (select count(*) from public.threats),
      'critical', (select count(*) from public.threats
                    where severity in ('eleve', 'critique') and published_at >= now() - interval '30 days')
    ),
    'latest_threats', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', t.id, 'title', t.title, 'url', t.url, 'published_at', t.published_at,
               'severity', t.severity, 'kind', t.kind) order by t.published_at desc)
        from (select * from public.threats order by published_at desc limit 5) t), '[]'::jsonb),
    'latest_articles', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', a.id, 'title', a.title, 'url', a.url, 'published_at', a.published_at) order by a.published_at desc)
        from (select * from public.articles_rss order by published_at desc limit 6) a), '[]'::jsonb)
  );
$$;

-- ---------------------------------------------------------------------------
-- Droits : écriture / collecte = service_role ; home_snapshot = public
-- ---------------------------------------------------------------------------
revoke execute on function public.claim_due_sources(integer)       from public, anon, authenticated;
revoke execute on function public.report_fetch_results(jsonb)      from public, anon, authenticated;
revoke execute on function public.ingest_feed_items(jsonb)         from public, anon, authenticated;
revoke execute on function public.ingest_datagouv(jsonb)           from public, anon, authenticated;
revoke execute on function private.detect_themes(text)             from public, anon, authenticated;
revoke execute on function private.detect_territories(text)        from public, anon, authenticated;
revoke execute on function private.classify_threat(text, text, text) from public, anon, authenticated;

grant execute on function public.claim_due_sources(integer)        to service_role;
grant execute on function public.report_fetch_results(jsonb)       to service_role;
grant execute on function public.ingest_feed_items(jsonb)          to service_role;
grant execute on function public.ingest_datagouv(jsonb)            to service_role;
grant execute on function private.detect_themes(text)              to service_role;
grant execute on function private.detect_territories(text)         to service_role;
grant execute on function private.classify_threat(text, text, text) to service_role;

revoke execute on function public.home_snapshot() from public;
grant  execute on function public.home_snapshot() to anon, authenticated, service_role;
