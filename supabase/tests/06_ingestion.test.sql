-- Collecte automatique : bail des sources, rapports, routage articles/menaces,
-- étiquetage thèmes/territoires, instantané d'accueil, droits
begin;
set local search_path = "$user", public, extensions;

-- Sources de test
insert into public.sources_rss (id, name, feed_url, kind, scope, themes, territory_ids, fetch_interval_minutes) values
  ('11111111-1111-1111-1111-111111111111', 'Presse régionale', 'https://presse.test/rss', 'presse', 'regionale', '{economie}', '{reg-76}', 30),
  ('22222222-2222-2222-2222-222222222222', 'CERT test', 'https://cert.test/avis/feed', 'cyber', 'nationale', '{}', '{}', 60),
  ('33333333-3333-3333-3333-333333333333', 'Officiel', 'https://off.test/rss', 'officiel', 'nationale', '{}', '{}', 120),
  ('44444444-4444-4444-4444-444444444444', 'Inactive', 'https://inactive.test/rss', 'presse', 'nationale', '{}', '{}', 60);
update public.sources_rss set is_active = false where id = '44444444-4444-4444-4444-444444444444';

-- ============================================================ A. droits
select test.as_anon();
select test.expect_error($$select * from public.claim_due_sources(3)$$, 'anon ne peut pas réserver des sources');
select test.expect_error($$select public.report_fetch_results('[]')$$, 'anon ne peut pas rapporter');
select test.expect_error($$select public.ingest_feed_items('[]')$$, 'anon ne peut pas ingérer');
select test.expect_error($$select public.ingest_datagouv('[]')$$, 'anon ne peut pas ingérer de jeux de données');
select test.expect_error($$select * from public.ingest_state$$, 'anon ne lit pas ingest_state');
select test.assert((select (public.home_snapshot() -> 'counts' -> 'articles') is not null), 'anon peut lire home_snapshot');
select test.assert((select count(*) from public.theme_keywords) > 100, 'mots-clés lisibles publiquement');
select test.expect_error($$insert into public.theme_keywords (theme_slug, keyword) values ('sport', 'piratage')$$, 'anon ne modifie pas les mots-clés');

select test.as_user('aaaaaaaa-0000-0000-0000-000000000001');
select test.expect_error($$select * from public.claim_due_sources(3)$$, 'un utilisateur connecté ne peut pas réserver');
select test.expect_error($$select public.ingest_feed_items('[]')$$, 'un utilisateur connecté ne peut pas ingérer');
select test.assert((select count(*) from public.ingest_state) = 0, 'un non-admin ne voit aucune ligne ingest_state');
select test.expect_error($$insert into public.theme_keywords (theme_slug, keyword) values ('sport', 'piratage')$$, 'un non-admin ne modifie pas les mots-clés');

-- ============================================================ B. bail des sources
select test.as_service();
select test.expect_error($$select * from public.claim_due_sources(0)$$, 'limite 0 refusée');
select test.expect_error($$select * from public.claim_due_sources(21)$$, 'limite 21 refusée');

select test.assert((select count(*) from public.claim_due_sources(2)) = 2, 'réserve 2 sources dues sur 3 actives');
select test.assert((select count(*) from public.claim_due_sources(5)) = 1, 'la troisième seulement : les deux premières sont sous bail');
select test.assert((select count(*) from public.claim_due_sources(5)) = 0, 'plus rien à relever tant que les baux courent');
select test.as_owner();
select test.assert((select next_fetch_at > now() + interval '9 minutes' from public.source_fetch_state
                    where source_id = '11111111-1111-1111-1111-111111111111'), 'bail ≈ 10 minutes');
select test.assert((select last_fetched_at is null from public.source_fetch_state
                    where source_id = '44444444-4444-4444-4444-444444444444'), 'source inactive jamais réservée');

-- ============================================================ C. rapports
select test.as_service();
select test.assert(public.report_fetch_results($j$[
  {"source_id":"11111111-1111-1111-1111-111111111111","status":"ok","etag":"\"abc\"","last_modified":"Mon, 01 Jan 2026 00:00:00 GMT"},
  {"source_id":"22222222-2222-2222-2222-222222222222","status":"error","error":"HTTP 503"},
  {"source_id":"33333333-3333-3333-3333-333333333333","status":"not_modified"},
  {"source_id":"00000000-0000-0000-0000-00000000dead","status":"ok"},
  {"source_id":"pas-un-uuid","status":"ok"},
  "x", 5, null
]$j$) = 3, 'seules les sources connues sont mises à jour');
select test.as_owner();
select test.assert((select etag = '"abc"' and consecutive_errors = 0 and last_success_at is not null and last_error is null
                      and next_fetch_at between now() + interval '29 minutes' and now() + interval '31 minutes'
                    from public.source_fetch_state where source_id = '11111111-1111-1111-1111-111111111111'),
  'succès : ETag mémorisé, prochaine relève = intervalle de la source');
select test.assert((select consecutive_errors = 1 and last_error = 'HTTP 503' and last_success_at is null
                      and next_fetch_at between now() + interval '119 minutes' and now() + interval '121 minutes'
                    from public.source_fetch_state where source_id = '22222222-2222-2222-2222-222222222222'),
  '1re erreur : attente doublée (60 → 120 min)');
select test.assert((select etag is null and consecutive_errors = 0 from public.source_fetch_state
                    where source_id = '33333333-3333-3333-3333-333333333333'), '304 : état sain');

select test.as_service();
select public.report_fetch_results('[{"source_id":"22222222-2222-2222-2222-222222222222","status":"error","error":"HTTP 503"}]');
select public.report_fetch_results('[{"source_id":"22222222-2222-2222-2222-222222222222","status":"error","error":"HTTP 503"}]');
select public.report_fetch_results('[{"source_id":"22222222-2222-2222-2222-222222222222","status":"error","error":"HTTP 503"}]');
select public.report_fetch_results('[{"source_id":"22222222-2222-2222-2222-222222222222","status":"error","error":"HTTP 503"}]');
select public.report_fetch_results('[{"source_id":"22222222-2222-2222-2222-222222222222","status":"error","error":"HTTP 503"}]');
select test.as_owner();
select test.assert((select consecutive_errors = 6 and next_fetch_at <= now() + interval '1441 minutes'
                    from public.source_fetch_state where source_id = '22222222-2222-2222-2222-222222222222'),
  'l''attente ne dépasse jamais 24 h');
select test.as_service();
select public.report_fetch_results('[{"source_id":"22222222-2222-2222-2222-222222222222","status":"ok","etag":"e2"}]');
select test.as_owner();
select test.assert((select consecutive_errors = 0 and last_error is null from public.source_fetch_state
                    where source_id = '22222222-2222-2222-2222-222222222222'), 'un succès remet les erreurs à zéro');
select test.as_service();
select test.expect_error(
  $$select public.report_fetch_results((select jsonb_agg(jsonb_build_object('source_id', gen_random_uuid(), 'status', 'ok')) from generate_series(1, 51)))$$,
  'plus de 50 rapports refusés');

-- ============================================================ D. étiquetage automatique
select test.assert(private.detect_themes('Grève à la SNCF : le préavis de grève est maintenu') @> array['greve', 'ferroviaire'],
  'thèmes : grève + ferroviaire détectés (accents et pluriels)');
select test.assert(private.detect_themes('Les GREVISTES bloquent l''aéroport') @> array['transports'], 'thèmes : insensible à la casse');
select test.assert(private.detect_themes('Une recette de cuisine') = '{}', 'thèmes : aucun faux positif');
select test.assert(private.detect_themes(null) = '{}' and private.detect_themes('') = '{}', 'thèmes : texte vide');
select test.assert(private.detect_themes('Jeux olympiques d''hiver 2030 : le comité visite Briançon') @> array['joph2030', 'sport'],
  'thèmes : JOP 2030 + sport');
select test.assert(private.detect_territories('Incendie en Haute-Garonne et dans le Gard') @> array['dep-31', 'dep-30'],
  'territoires : départements cités');
select test.assert(private.detect_territories('Le Corse Matin et la région Occitanie') @> array['reg-94', 'reg-76'],
  'territoires : régions citées');
select test.assert(private.detect_territories('Le Nord du pays, un lot de livres, la Manche, une réunion') = '{}',
  'territoires : noms ambigus ignorés');

-- ============================================================ E. classement des menaces
select test.assert((select kind = 'vulnerabilite' and severity = 'modere' and cve_ids = array['CVE-2026-1234']
                    from private.classify_threat('CERTFR-2026-AVI-0042 : Multiples vulnérabilités (CVE-2026-1234)', null, null)),
  'avis CERT-FR : vulnérabilité, modéré, CVE extrait');
select test.assert((select kind = 'vulnerabilite' and severity = 'eleve'
                    from private.classify_threat('CERTFR-2026-ALE-001 : Alerte', null, null)), 'alerte CERT-FR : élevé');
select test.assert((select severity = 'critique' from private.classify_threat('Vulnérabilité critique activement exploitée', null, null)),
  'exploitation active : critique');
select test.assert((select kind = 'cyberattaque' and severity = 'eleve' from private.classify_threat('Attaque par rançongiciel d''un hôpital', null, null)),
  'rançongiciel : cyberattaque, élevé');
select test.assert((select kind = 'autre' and severity = 'info' and cve_ids = '{}' from private.classify_threat('Rapport annuel', null, null)),
  'sinon : autre / info');

-- ============================================================ F. ingest_feed_items
select test.expect_error($$select public.ingest_feed_items('{"a":1}')$$, 'lot doit être un tableau');
select test.expect_error(
  $$select public.ingest_feed_items((select jsonb_agg(jsonb_build_object('source_id','11111111-1111-1111-1111-111111111111','url','https://x.fr/'||g,'title','t')) from generate_series(1,501) g))$$,
  'plus de 500 éléments refusé');

select test.assert(public.ingest_feed_items($j$[
  {"source_id":"11111111-1111-1111-1111-111111111111","url":"https://presse.test/a1","title":"Grève à la SNCF en Haute-Garonne","excerpt":"Le trafic est perturbé","published_at":"2026-11-20T08:00:00Z"},
  {"source_id":"11111111-1111-1111-1111-111111111111","url":"https://presse.test/a2","title":"Un article sans thème particulier"},
  {"source_id":"22222222-2222-2222-2222-222222222222","url":"https://cert.test/avis/1","title":"CERTFR-2026-AVI-0042 : Multiples vulnérabilités dans Linux","excerpt":"CVE-2026-1234 et CVE-2026-1235"},
  {"source_id":"33333333-3333-3333-3333-333333333333","url":"https://off.test/c1","title":"Communiqué du ministère","content_type":"communique"},
  {"source_id":"00000000-0000-0000-0000-00000000dead","url":"https://x.test/inconnue","title":"Source inconnue : ignorée"},
  {"url":"https://x.test/sans-source","title":"Sans source : ignoré"},
  {"source_id":"11111111-1111-1111-1111-111111111111","url":"ftp://presse.test/mauvais","title":"Protocole refusé"},
  "pas un objet", 7, null
]$j$) = '{"articles": 3, "threats": 1}'::jsonb, 'routage : 3 articles + 1 menace, lignes invalides ignorées');
select test.as_owner();
select test.assert((select themes @> array['economie', 'greve', 'ferroviaire'] and territory_ids @> array['reg-76', 'dep-31', 'reg-76']
                    from public.articles_rss where url = 'https://presse.test/a1'),
  'article : thèmes et territoires de la source + détectés');
select test.assert((select themes = array['economie'] and territory_ids @> array['reg-76'] and not territory_ids && array['dep-31'] from public.articles_rss where url = 'https://presse.test/a2'),
  'article : hérite seulement de la source si rien n''est détecté');
select test.assert((select content_type = 'publication_officielle' from public.articles_rss where url = 'https://off.test/c1'),
  'source officielle → publication officielle');
select test.assert((select source_id = '11111111-1111-1111-1111-111111111111' and language = 'fr' from public.articles_rss where url = 'https://presse.test/a1'),
  'article rattaché à sa source');
select test.assert((select kind = 'vulnerabilite' and severity = 'modere' and cve_ids = array['CVE-2026-1234', 'CVE-2026-1235']
                      and summary like 'CVE-2026-1234%'
                    from public.threats where url = 'https://cert.test/avis/1'), 'menace : classée, CVE extraits, résumé repris');
select test.assert(not exists (select 1 from public.articles_rss where url = 'https://cert.test/avis/1'), 'une source cyber ne crée pas d''article');

select test.as_service();
select test.assert(public.ingest_feed_items($j$[
  {"source_id":"11111111-1111-1111-1111-111111111111","url":"https://presse.test/a1","title":"Doublon"},
  {"source_id":"22222222-2222-2222-2222-222222222222","url":"https://cert.test/avis/1","title":"Doublon menace"}
]$j$) = '{"articles": 0, "threats": 0}'::jsonb, 'doublons ignorés (url_hash)');
select test.assert(public.ingest_feed_items('[]') = '{"articles": 0, "threats": 0}'::jsonb, 'lot vide accepté');

-- ============================================================ G. ingest_datagouv
select test.assert(public.ingest_datagouv($j$[
  {"id":"ds1","title":"Stationnements illicites des gens du voyage","description":"Aires d'accueil","url":"https://www.data.gouv.fr/datasets/ds1/",
   "tags":["grand passage"],"territory_ids":["dep-31"],"published_at":"2026-11-01T00:00:00Z","formats":["CSV"]},
  {"id":"ds2","title":"Budget communal","url":"https://www.data.gouv.fr/datasets/ds2/"},
  {"id":"","title":"sans id","url":"https://www.data.gouv.fr/datasets/x/"}
]$j$) = 2, 'jeux de données ingérés (ligne invalide ignorée)');
select test.as_owner();
select test.assert((select themes = array['installation-illicite'] and territory_ids @> array['dep-31', 'reg-76'] and formats = array['csv']
                    from public.datasets_datagouv where id = 'ds1'), 'jeu de données : thème détecté, territoire étendu, format en minuscules');
select test.as_service();
select public.ingest_datagouv('[{"id":"ds1","title":"Titre modifié","url":"https://www.data.gouv.fr/datasets/ds1/"}]');
select test.as_owner();
select test.assert((select title = 'Titre modifié' from public.datasets_datagouv where id = 'ds1'), 'mise à jour par identifiant (upsert)');
select test.assert((select count(*) from public.datasets_datagouv where id in ('ds1', 'ds2')) = 2, 'pas de doublon');

-- ============================================================ H. instantané d'accueil + état
select test.as_anon();
select test.assert((public.home_snapshot() -> 'counts' ->> 'articles')::int = 3
                   and (public.home_snapshot() -> 'counts' ->> 'threats')::int = 1
                   and (public.home_snapshot() -> 'counts' ->> 'datasets')::int = 2, 'instantané : compteurs');
select test.assert(jsonb_array_length(public.home_snapshot() -> 'latest_threats') = 1
                   and jsonb_array_length(public.home_snapshot() -> 'latest_articles') = 3, 'instantané : derniers éléments');
select test.assert((public.home_snapshot() -> 'latest_articles' -> 0 ->> 'title') is not null, 'instantané : champs présents');

select test.as_service();
insert into public.ingest_state (key, value) values ('datagouv', '{"zones":{}}');
select test.as_owner();
insert into auth.users (id, email) values ('bbbbbbbb-0000-0000-0000-000000000002', 'admin@test.fr');
update public.profiles set role = 'admin' where id = 'bbbbbbbb-0000-0000-0000-000000000002';
select test.as_user('bbbbbbbb-0000-0000-0000-000000000002');
select test.assert((select count(*) from public.ingest_state) = 1, 'un admin lit ingest_state');
select test.expect_error($$update public.ingest_state set value = '{}'$$, 'un admin ne modifie pas ingest_state par l''API');
insert into public.theme_keywords (theme_slug, keyword) values ('sport', 'piratage de stade');
select test.assert(exists (select 1 from public.theme_keywords where keyword = 'piratage de stade'), 'un admin ajoute un mot-clé');

rollback;
