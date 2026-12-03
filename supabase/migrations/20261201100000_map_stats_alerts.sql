-- ============================================================================
-- 9/9 — Étape 6 : carte, statistiques, moteur d'alertes e-mail
--   1. Coordonnées (centres) des régions et départements : la carte en a besoin,
--      seules les communes en avaient.
--   2. map_overview()  : volumes par territoire (carte à bulles).
--   3. stats_overview(): séries et classements pour les graphiques.
--   4. claim_due_alerts() / report_alert_results() : réservées à service_role,
--      appelées par l'Edge Function `send-alerts` (qui envoie les e-mails).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Centres des départements et des régions (valeurs approchées, suffisantes
--    pour placer une bulle ; les territoires qui ont déjà des coordonnées ne
--    sont pas modifiés).
-- ----------------------------------------------------------------------------
update public.territories t
   set lat = c.lat, lon = c.lon
  from (values
    ('dep','01',46.10,5.35),('dep','02',49.45,3.55),('dep','03',46.40,3.15),('dep','04',44.08,6.15),('dep','05',44.58,6.13),
    ('dep','06',43.85,7.11),('dep','07',44.75,4.40),('dep','08',49.60,4.65),('dep','09',42.97,1.52),('dep','10',48.30,4.10),
    ('dep','11',43.12,2.33),('dep','12',44.29,2.60),('dep','13',43.56,5.23),('dep','14',49.10,-0.35),('dep','15',45.05,2.65),
    ('dep','16',45.72,0.20),('dep','17',45.85,-0.85),('dep','18',47.05,2.45),('dep','19',45.35,1.85),('dep','21',47.45,4.80),
    ('dep','22',48.45,-2.85),('dep','23',46.10,2.05),('dep','24',45.15,0.75),('dep','25',47.10,6.35),('dep','26',44.70,5.15),
    ('dep','27',49.10,1.00),('dep','28',48.35,1.35),('dep','29',48.25,-4.05),('dep','2A',41.90,8.95),('dep','2B',42.44,9.28),
    ('dep','30',44.02,4.20),('dep','31',43.33,1.14),('dep','32',43.66,0.46),('dep','33',44.80,-0.55),('dep','34',43.59,3.42),
    ('dep','35',48.15,-1.65),('dep','36',46.80,1.60),('dep','37',47.25,0.70),('dep','38',45.25,5.60),('dep','39',46.75,5.70),
    ('dep','40',43.95,-0.80),('dep','41',47.60,1.35),('dep','42',45.75,4.15),('dep','43',45.10,3.80),('dep','44',47.35,-1.70),
    ('dep','45',47.90,2.30),('dep','46',44.64,1.63),('dep','47',44.35,0.45),('dep','48',44.55,3.49),('dep','49',47.40,-0.35),
    ('dep','50',49.00,-1.30),('dep','51',48.95,4.30),('dep','52',48.10,5.25),('dep','53',48.15,-0.65),('dep','54',48.80,6.15),
    ('dep','55',49.00,5.40),('dep','56',47.85,-2.80),('dep','57',49.00,6.65),('dep','58',47.10,3.50),('dep','59',50.45,3.30),
    ('dep','60',49.40,2.40),('dep','61',48.60,0.05),('dep','62',50.50,2.25),('dep','63',45.75,3.15),('dep','64',43.25,-0.75),
    ('dep','65',43.14,0.21),('dep','66',42.61,2.56),('dep','67',48.65,7.55),('dep','68',47.85,7.25),('dep','69',45.85,4.65),
    ('dep','70',47.65,6.10),('dep','71',46.65,4.55),('dep','72',47.95,0.20),('dep','73',45.50,6.40),('dep','74',46.00,6.40),
    ('dep','75',48.86,2.35),('dep','76',49.65,1.00),('dep','77',48.65,2.95),('dep','78',48.80,1.85),('dep','79',46.55,-0.40),
    ('dep','80',49.95,2.30),('dep','81',43.80,2.11),('dep','82',44.06,1.22),('dep','83',43.43,6.22),('dep','84',44.01,5.16),
    ('dep','85',46.70,-1.30),('dep','86',46.55,0.45),('dep','87',45.90,1.25),('dep','88',48.20,6.40),('dep','89',47.85,3.55),
    ('dep','90',47.65,6.90),('dep','91',48.50,2.25),('dep','92',48.85,2.25),('dep','93',48.92,2.48),('dep','94',48.78,2.47),
    ('dep','95',49.08,2.15),('dep','971',16.25,-61.55),('dep','972',14.65,-61.02),('dep','973',3.95,-53.10),
    ('dep','974',-21.12,55.54),('dep','976',-12.82,45.15),
    ('reg','01',16.25,-61.55),('reg','02',14.65,-61.02),('reg','03',3.95,-53.10),('reg','04',-21.12,55.54),('reg','06',-12.82,45.15),
    ('reg','11',48.70,2.50),('reg','24',47.50,1.70),('reg','27',47.15,4.90),('reg','28',49.10,0.25),('reg','32',50.10,2.80),
    ('reg','44',48.70,6.00),('reg','52',47.45,-0.85),('reg','53',48.20,-2.85),('reg','75',45.40,0.25),('reg','76',43.85,2.15),
    ('reg','84',45.50,4.95),('reg','93',43.95,6.00),('reg','94',42.15,9.10)
  ) as c (type, code, lat, lon)
 where t.type = c.type and t.code = c.code and t.lat is null;

-- ----------------------------------------------------------------------------
-- 2. map_overview : un élément est compté pour chaque territoire de sa liste
--    territory_ids (déjà étendue aux ancêtres à l'ingestion : une commune de la
--    Haute-Garonne compte donc aussi pour la Haute-Garonne et pour l'Occitanie).
--    Lecture publique : les tables sources le sont déjà.
-- ----------------------------------------------------------------------------
create or replace function public.map_overview(p_days integer default 30, p_themes text[] default null)
returns table (
  territory_id text,
  type         text,
  name         text,
  lat          double precision,
  lon          double precision,
  articles     bigint,
  threats      bigint,
  datasets     bigint
)
language sql
stable
set search_path = public
as $$
  with prm as (
    select now() - make_interval(days => least(greatest(coalesce(p_days, 30), 1), 365)) as since,
           case when p_themes is null or cardinality(p_themes) = 0 then null
                else p_themes[1:20] end as themes
  ),
  a as (
    select t as tid, count(*) as n
      from public.articles_rss x cross join prm cross join lateral unnest(x.territory_ids) t
     where x.published_at >= prm.since and (prm.themes is null or x.themes && prm.themes)
     group by t
  ),
  h as (
    select t as tid, count(*) as n
      from public.threats x cross join prm cross join lateral unnest(x.territory_ids) t
     where x.published_at >= prm.since and (prm.themes is null or x.themes && prm.themes)
     group by t
  ),
  d as (
    select t as tid, count(*) as n
      from public.datasets_datagouv x cross join prm cross join lateral unnest(x.territory_ids) t
     where coalesce(x.published_at, x.ingested_at) >= prm.since and (prm.themes is null or x.themes && prm.themes)
     group by t
  )
  select ter.id, ter.type, ter.name, ter.lat, ter.lon,
         coalesce(a.n, 0), coalesce(h.n, 0), coalesce(d.n, 0)
    from public.territories ter
    left join a on a.tid = ter.id
    left join h on h.tid = ter.id
    left join d on d.tid = ter.id
   where ter.type in ('reg', 'dep') and ter.lat is not null
     and (a.n > 0 or h.n > 0 or d.n > 0)
   order by coalesce(a.n, 0) + coalesce(h.n, 0) + coalesce(d.n, 0) desc, ter.id;
$$;

-- ----------------------------------------------------------------------------
-- 3. stats_overview : tout ce qu'il faut aux graphiques, en un seul appel.
--    Jours calendaires en heure de Paris ; période bornée à 365 jours.
-- ----------------------------------------------------------------------------
create or replace function public.stats_overview(p_days integer default 30)
returns jsonb
language plpgsql
stable
set search_path = public
as $$
declare
  v_days      integer := least(greatest(coalesce(p_days, 30), 1), 365);
  v_from_date date    := (now() at time zone 'Europe/Paris')::date - (least(greatest(coalesce(p_days, 30), 1), 365) - 1);
  v_from      timestamptz;
  v_result    jsonb;
begin
  v_from := v_from_date::timestamp at time zone 'Europe/Paris';

  select jsonb_build_object(
    'generated_at', now(),
    'days', v_days,
    'from', v_from_date,
    'totals', jsonb_build_object(
      'articles', (select count(*) from public.articles_rss where published_at >= v_from),
      'threats',  (select count(*) from public.threats      where published_at >= v_from),
      'datasets', (select count(*) from public.datasets_datagouv where coalesce(published_at, ingested_at) >= v_from)
    ),
    'daily', coalesce((
      select jsonb_agg(jsonb_build_object('d', g.d, 'articles', coalesce(a.n, 0), 'threats', coalesce(t.n, 0)) order by g.d)
        from (select gs::date as d from generate_series(v_from_date, v_from_date + (v_days - 1), interval '1 day') gs) g
        left join (select (published_at at time zone 'Europe/Paris')::date as d, count(*) as n
                     from public.articles_rss where published_at >= v_from group by 1) a on a.d = g.d
        left join (select (published_at at time zone 'Europe/Paris')::date as d, count(*) as n
                     from public.threats where published_at >= v_from group by 1) t on t.d = g.d
    ), '[]'::jsonb),
    'severity', (
      select jsonb_agg(jsonb_build_object('k', s.k, 'n', coalesce(c.n, 0)) order by s.o)
        from (values ('info', 1), ('modere', 2), ('eleve', 3), ('critique', 4)) s (k, o)
        left join (select severity, count(*) as n from public.threats where published_at >= v_from group by 1) c on c.severity = s.k
    ),
    'threat_kinds', coalesce((
      select jsonb_agg(jsonb_build_object('k', kind, 'n', n) order by n desc, kind)
        from (select kind, count(*) as n from public.threats where published_at >= v_from group by 1) x
    ), '[]'::jsonb),
    'themes', coalesce((
      select jsonb_agg(jsonb_build_object('k', x.slug, 'label', coalesce(th.label, x.slug), 'n', x.n) order by x.n desc, x.slug)
        from (select u.slug, count(*) as n
                from (select unnest(themes) as slug from public.articles_rss where published_at >= v_from
                      union all select unnest(themes) from public.threats where published_at >= v_from
                      union all select unnest(themes) from public.datasets_datagouv where coalesce(published_at, ingested_at) >= v_from) u
               group by u.slug order by n desc, u.slug limit 10) x
        left join public.themes th on th.slug = x.slug
    ), '[]'::jsonb),
    'sources', coalesce((
      select jsonb_agg(jsonb_build_object('k', s.name, 'n', x.n) order by x.n desc, s.name)
        from (select u.source_id, count(*) as n
                from (select source_id from public.articles_rss where published_at >= v_from and source_id is not null
                      union all select source_id from public.threats where published_at >= v_from and source_id is not null) u
               group by u.source_id order by n desc limit 10) x
        join public.sources_rss s on s.id = x.source_id
    ), '[]'::jsonb),
    'formats', coalesce((
      select jsonb_agg(jsonb_build_object('k', f, 'n', n) order by n desc, f)
        from (select lower(unnest(formats)) as f, count(*) as n from public.datasets_datagouv
               where coalesce(published_at, ingested_at) >= v_from group by 1 order by n desc limit 8) x
    ), '[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$$;

revoke execute on function public.map_overview(integer, text[]) from public;
revoke execute on function public.stats_overview(integer)       from public;
grant  execute on function public.map_overview(integer, text[]) to anon, authenticated, service_role;
grant  execute on function public.stats_overview(integer)       to anon, authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 4. Moteur d'alertes e-mail
-- Cycle : claim_due_alerts() cherche les alertes échues, exécute leur recherche
-- (uniquement les contenus ingérés depuis le dernier contrôle) et renvoie celles
-- qui ont des résultats, avec l'adresse e-mail LUE dans auth.users (jamais copiée
-- ailleurs). L'Edge Function envoie le message puis appelle report_alert_results().
--   - sans résultat : le curseur (last_checked_at) avance tout de suite ;
--   - avec résultats : le curseur n'avance qu'après un envoi réussi ; une
--     réservation de 15 min (claimed_until) évite les envois en double ;
--   - seules les adresses CONFIRMÉES reçoivent des alertes.
-- ----------------------------------------------------------------------------
alter table public.alerts
  add column claimed_until  timestamptz,
  add column last_error     text check (last_error is null or char_length(last_error) <= 100),
  add column last_error_at  timestamptz;

create or replace function public.claim_due_alerts(p_limit integer default 20)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_limit  integer     := least(greatest(coalesce(p_limit, 20), 0), 50);
  v_run    timestamptz := now();
  r        record;
  v_since  timestamptz;
  v_params jsonb;
  v_total  integer;
  v_items  jsonb;
  v_out    jsonb := '[]'::jsonb;
begin
  if v_limit = 0 then
    return v_out;
  end if;

  for r in
    select a.id, a.name, a.frequency, a.created_at, a.last_checked_at, s.query, s.filters, u.email
      from public.alerts a
      join public.searches s on s.id = a.search_id
      join auth.users u on u.id = a.user_id
     where a.is_active
       and u.email is not null
       and u.email_confirmed_at is not null
       and u.deleted_at is null
       and (u.banned_until is null or u.banned_until < v_run)
       and (a.claimed_until is null or a.claimed_until < v_run)
       and (a.last_error_at is null or a.last_error_at < v_run - interval '50 minutes')
       and (a.last_checked_at is null
            or a.last_checked_at <= v_run - case a.frequency
                                              when 'immediate'   then interval '50 minutes'
                                              when 'quotidienne' then interval '23 hours'
                                              else                    interval '6 days 23 hours' end)
     order by coalesce(a.last_checked_at, a.created_at)
     limit v_limit
       for update of a skip locked
  loop
    begin
      v_since  := coalesce(r.last_checked_at, r.created_at);
      -- Les réglages propres à l'alerte l'emportent sur ceux stockés dans la recherche
      v_params := (r.filters - 'limit' - 'offset' - 'ingested_after' - 'sort' - 'q')
                  || jsonb_build_object('q', r.query, 'ingested_after', v_since, 'sort', 'date', 'limit', 50);

      with res as materialized (
        select x.*
          from public.search_content(v_params) with ordinality as x (kind, id, title, snippet, url, source_name,
                                   published_at, themes, territory_ids, lat, lon, rank, ord)
      )
      select (select count(*) from res),
             coalesce((select jsonb_agg(jsonb_build_object(
                          'kind', y.kind, 'id', y.id, 'title', y.title, 'url', y.url,
                          'source', y.source_name, 'published_at', y.published_at,
                          'snippet', left(y.snippet, 200)) order by y.ord)
                         from (select * from res order by ord limit 20) y), '[]'::jsonb)
        into v_total, v_items;

      if v_total = 0 then
        update public.alerts
           set last_checked_at = v_run, claimed_until = null, last_error = null, last_error_at = null
         where id = r.id;
      else
        update public.alerts set claimed_until = v_run + interval '15 minutes' where id = r.id;
        v_out := v_out || jsonb_build_object(
          'alert_id', r.id, 'name', r.name, 'email', r.email, 'frequency', r.frequency,
          'since', v_since, 'run_at', v_run, 'total', v_total, 'has_more', v_total >= 50, 'items', v_items);
      end if;
    exception when others then
      update public.alerts
         set last_error = 'recherche invalide', last_error_at = v_run, claimed_until = null
       where id = r.id;
    end;
  end loop;

  return v_out;
end;
$$;

create or replace function public.report_alert_results(p_results jsonb)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_n   integer := 0;
  e     jsonb;
  v_id  uuid;
  v_run timestamptz;
begin
  if p_results is null or jsonb_typeof(p_results) <> 'array' or jsonb_array_length(p_results) > 50 then
    raise exception 'p_results doit être un tableau de 50 éléments au plus' using errcode = '22023';
  end if;

  for e in select * from jsonb_array_elements(p_results) loop
    v_id  := private.safe_uuid(e ->> 'alert_id');
    v_run := private.safe_timestamptz(e ->> 'run_at');
    continue when v_id is null;

    if e ->> 'status' = 'sent' and v_run is not null then
      update public.alerts
         set last_checked_at = least(v_run, v_now), last_sent_at = v_now,
             claimed_until = null, last_error = null, last_error_at = null
       where id = v_id;
    else
      update public.alerts
         set claimed_until = null, last_error = left(coalesce(nullif(btrim(e ->> 'error'), ''), 'envoi impossible'), 100),
             last_error_at = v_now
       where id = v_id;
    end if;
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

revoke execute on function public.claim_due_alerts(integer)     from public, anon, authenticated;
revoke execute on function public.report_alert_results(jsonb)   from public, anon, authenticated;
grant  execute on function public.claim_due_alerts(integer)     to service_role;
grant  execute on function public.report_alert_results(jsonb)   to service_role;
