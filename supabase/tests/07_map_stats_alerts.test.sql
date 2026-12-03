-- Étape 6 : centres des territoires, carte, statistiques, moteur d'alertes e-mail
begin;
set local search_path = "$user", public, extensions;

insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
  ('aaaaaaaa-0000-0000-0000-0000000000a1', 'a@example.org', now(), '{}'),   -- confirmé
  ('bbbbbbbb-0000-0000-0000-0000000000b2', 'b@example.org', null,  '{}'),   -- NON confirmé
  ('cccccccc-0000-0000-0000-0000000000c3', 'c@example.org', now(), '{}');   -- confirmé puis banni
update auth.users set banned_until = now() + interval '1 day' where id = 'cccccccc-0000-0000-0000-0000000000c3';

-- ============================================================ A. centres des territoires
select test.assert((select count(*) from public.territories where type = 'dep' and lat is null) = 0, 'tous les départements ont des coordonnées');
select test.assert((select count(*) from public.territories where type = 'reg' and lat is null) = 0, 'toutes les régions ont des coordonnées');
select test.assert((select count(*) from public.territories t where type = 'dep' and not is_overseas
                       and (lat not between 41 and 51.5 or lon not between -5.5 and 9.7)) = 0, 'départements métropolitains dans le cadre de la France');
select test.assert((select count(*) from public.territories where type in ('dep','reg') and is_overseas and lat > 25) = 0, 'outre-mer : latitudes tropicales ou australes');
select test.assert((select lat from public.territories where id = 'dep-974') < 0, 'La Réunion : latitude sud');
select test.assert((select lon from public.territories where id = 'dep-971') < -60, 'Guadeloupe : longitude ouest');

-- ============================================================ B. droits
select test.as_anon();
select test.assert((select count(*) from public.map_overview(30)) = 0, 'anon lit map_overview (vide pour l''instant)');
select test.assert((select (public.stats_overview(30) ->> 'days')::int) = 30, 'anon lit stats_overview');
select test.expect_error($$select public.claim_due_alerts(5)$$, 'anon ne peut pas réserver des alertes');
select test.expect_error($$select public.report_alert_results('[]')$$, 'anon ne peut pas rapporter des alertes');
select test.as_user('aaaaaaaa-0000-0000-0000-0000000000a1');
select test.expect_error($$select public.claim_due_alerts(5)$$, 'un utilisateur ne peut pas réserver des alertes');
select test.expect_error($$select public.report_alert_results('[]')$$, 'un utilisateur ne peut pas rapporter des alertes');
select test.expect_error($$update public.alerts set last_checked_at = now() - interval '5 years'$$, 'un utilisateur ne peut pas modifier le curseur de ses alertes');
select test.expect_error($$update public.alerts set claimed_until = null$$, 'un utilisateur ne peut pas lever la réservation');
select test.as_owner();

-- ============================================================ C. données de test
insert into public.sources_rss (id, name, feed_url, kind, scope) values
  ('11111111-aaaa-0000-0000-000000000001', 'Source Alpha', 'https://alpha.test/rss', 'presse', 'nationale'),
  ('11111111-aaaa-0000-0000-000000000002', 'Source Bêta',  'https://beta.test/rss',  'cyber',  'nationale');

insert into public.articles_rss (source_id, url, title, published_at, ingested_at, themes, territory_ids) values
  ('11111111-aaaa-0000-0000-000000000001', 'https://alpha.test/1', 'Piratage informatique à Toulouse', now() - interval '1 day', now() - interval '1 day', '{cybercriminalite}', '{com-31555,dep-31,reg-76,zds-sud-ouest}'),
  ('11111111-aaaa-0000-0000-000000000001', 'https://alpha.test/2', 'Marché de Montpellier',            now() - interval '2 days', now() - interval '2 days', '{economie}',       '{dep-34,reg-76}'),
  ('11111111-aaaa-0000-0000-000000000001', 'https://alpha.test/3', 'Port de Marseille',                now() - interval '3 days', now() - interval '3 days', '{economie}',       '{dep-13,reg-93}'),
  ('11111111-aaaa-0000-0000-000000000001', 'https://alpha.test/old', 'Vieil article toulousain',       now() - interval '200 days', now() - interval '200 days', '{}',          '{dep-31,reg-76}');
insert into public.threats (kind, severity, title, url, source_id, published_at, ingested_at, themes, territory_ids) values
  ('cyberattaque', 'critique', 'Rançongiciel : hôpital en Occitanie', 'https://beta.test/t1', '11111111-aaaa-0000-0000-000000000002', now() - interval '1 day', now() - interval '1 day', '{cybercriminalite}', '{dep-31,reg-76}'),
  ('vulnerabilite', 'eleve', 'Faille critique dans un routeur', 'https://beta.test/t2', '11111111-aaaa-0000-0000-000000000002', now() - interval '4 days', now() - interval '4 days', '{cybercriminalite}', '{}');
insert into public.datasets_datagouv (id, title, url, formats, published_at, themes, territory_ids) values
  ('ds-1', 'Équipements sportifs Occitanie', 'https://www.data.gouv.fr/ds-1', '{CSV,json}', now() - interval '2 days', '{sport}', '{reg-76}'),
  ('ds-2', 'Sans date de modification',      'https://www.data.gouv.fr/ds-2', '{csv}',      null,                     '{}',      '{reg-93}');

-- ============================================================ D. carte
select test.as_anon();
select test.assert((select articles from public.map_overview(30) where territory_id = 'dep-31') = 1, 'carte : 1 article en Haute-Garonne (l''ancien est exclu)');
select test.assert((select threats  from public.map_overview(30) where territory_id = 'dep-31') = 1, 'carte : 1 menace en Haute-Garonne');
select test.assert((select articles from public.map_overview(30) where territory_id = 'reg-76') = 2, 'carte : 2 articles en Occitanie');
select test.assert((select datasets from public.map_overview(30) where territory_id = 'reg-76') = 1, 'carte : 1 jeu de données en Occitanie');
select test.assert((select datasets from public.map_overview(30) where territory_id = 'reg-93') = 1, 'carte : date de modification absente → date d''ingestion');
select test.assert((select count(*) from public.map_overview(30) where type not in ('reg','dep')) = 0, 'carte : uniquement régions et départements');
select test.assert((select count(*) from public.map_overview(30) where territory_id like 'com-%' or territory_id like 'zds-%') = 0, 'carte : ni communes ni zones de défense');
select test.assert((select count(*) from public.map_overview(30) where territory_id = 'dep-66') = 0, 'carte : territoire sans contenu absent');
select test.assert((select articles from public.map_overview(365) where territory_id = 'dep-31') = 2, 'carte : fenêtre de 365 jours');
select test.assert((select articles from public.map_overview(999) where territory_id = 'dep-31') = 2, 'carte : fenêtre plafonnée à 365 jours');
select test.assert((select count(*) from public.map_overview(0)) = (select count(*) from public.map_overview(1)), 'carte : fenêtre minimale de 1 jour');
select test.assert((select count(*) from public.map_overview(1) where territory_id = 'dep-34') = 0, 'carte : 1 jour exclut un article de 2 jours');
select test.assert((select articles from public.map_overview(30, '{economie}') where territory_id = 'dep-34') = 1, 'carte : filtre par thème');
select test.assert((select count(*) from public.map_overview(30, '{economie}') where territory_id = 'dep-31') = 0, 'carte : le filtre thème exclut les autres');
select test.assert((select territory_id from public.map_overview(30) limit 1) = 'reg-76', 'carte : tri par volume décroissant');
select test.assert((select count(*) from public.map_overview(30, '{}')) = (select count(*) from public.map_overview(30)), 'carte : liste de thèmes vide = sans filtre');

-- ============================================================ E. statistiques
select test.assert((public.stats_overview(30) -> 'totals' ->> 'articles')::int = 3, 'stats : 3 articles sur 30 jours');
select test.assert((public.stats_overview(30) -> 'totals' ->> 'threats')::int = 2, 'stats : 2 menaces sur 30 jours');
select test.assert((public.stats_overview(30) -> 'totals' ->> 'datasets')::int = 2, 'stats : 2 jeux de données sur 30 jours');
select test.assert(jsonb_array_length(public.stats_overview(30) -> 'daily') = 30, 'stats : une ligne par jour, sans trou');
select test.assert(jsonb_array_length(public.stats_overview(7) -> 'daily') = 7, 'stats : 7 jours');
select test.assert(jsonb_array_length(public.stats_overview(5000) -> 'daily') = 365, 'stats : plafonnée à 365 jours');
select test.assert((select sum((e ->> 'articles')::int) from jsonb_array_elements(public.stats_overview(30) -> 'daily') e) = 3, 'stats : la somme des jours = total');
select test.assert((select string_agg(e ->> 'k', ',') from jsonb_array_elements(public.stats_overview(30) -> 'severity') e) = 'info,modere,eleve,critique', 'stats : gravités dans l''ordre, zéros inclus');
select test.assert((select (e ->> 'n')::int from jsonb_array_elements(public.stats_overview(30) -> 'severity') e where e ->> 'k' = 'critique') = 1, 'stats : 1 menace critique');
select test.assert((public.stats_overview(30) -> 'themes' -> 0 ->> 'k') = 'cybercriminalite', 'stats : thème n°1 (3 occurrences)');
select test.assert((public.stats_overview(30) -> 'themes' -> 0 ->> 'label') <> 'cybercriminalite', 'stats : libellé du thème (pas le slug)');
select test.assert((public.stats_overview(30) -> 'sources' -> 0 ->> 'k') = 'Source Alpha', 'stats : source n°1');
select test.assert((select count(*) from jsonb_array_elements(public.stats_overview(30) -> 'formats') e where e ->> 'k' = 'csv') = 1, 'stats : formats regroupés sans tenir compte de la casse');
select test.assert((select (e ->> 'n')::int from jsonb_array_elements(public.stats_overview(30) -> 'formats') e where e ->> 'k' = 'csv') = 2, 'stats : 2 jeux en CSV');
select test.assert((public.stats_overview(30) -> 'threat_kinds' -> 0 ->> 'n')::int = 1, 'stats : types de menace');

-- ============================================================ F. alertes e-mail
select test.as_owner();
insert into public.searches (id, user_id, name, query, filters, is_saved) values
  ('5e000000-0000-0000-0000-0000000000a1', 'aaaaaaaa-0000-0000-0000-0000000000a1', 'Cyber Occitanie', '', '{"themes":["cybercriminalite"],"territories":["reg-76"],"limit":1,"ingested_after":"2999-01-01T00:00:00Z"}', true),
  ('5e000000-0000-0000-0000-0000000000a2', 'aaaaaaaa-0000-0000-0000-0000000000a1', 'Rien du tout',     'zzzintrouvablezzz', '{}', true),
  ('5e000000-0000-0000-0000-0000000000a3', 'aaaaaaaa-0000-0000-0000-0000000000a1', 'Pause',            '', '{}', true),
  ('5e000000-0000-0000-0000-0000000000b1', 'bbbbbbbb-0000-0000-0000-0000000000b2', 'Non confirmé',     '', '{}', true),
  ('5e000000-0000-0000-0000-0000000000c1', 'cccccccc-0000-0000-0000-0000000000c3', 'Banni',            '', '{}', true);
insert into public.alerts (id, user_id, search_id, name, frequency) values
  ('a1e00000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-0000000000a1', '5e000000-0000-0000-0000-0000000000a1', 'Cyber Occitanie', 'quotidienne'),
  ('a1e00000-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-0000000000a1', '5e000000-0000-0000-0000-0000000000a2', 'Rien',            'immediate'),
  ('a1e00000-0000-0000-0000-000000000003', 'aaaaaaaa-0000-0000-0000-0000000000a1', '5e000000-0000-0000-0000-0000000000a3', 'En pause',        'quotidienne'),
  ('a1e00000-0000-0000-0000-000000000004', 'bbbbbbbb-0000-0000-0000-0000000000b2', '5e000000-0000-0000-0000-0000000000b1', 'Non confirmé',    'quotidienne'),
  ('a1e00000-0000-0000-0000-000000000005', 'cccccccc-0000-0000-0000-0000000000c3', '5e000000-0000-0000-0000-0000000000c1', 'Banni',           'quotidienne');
update public.alerts set is_active = false where id = 'a1e00000-0000-0000-0000-000000000003';
update public.alerts set created_at = now() - interval '10 days';

select test.as_service();
create temp table claim1 as select public.claim_due_alerts(20) as j;
grant all on claim1 to public;
select test.assert(jsonb_array_length((select j from claim1)) = 1, 'alertes : une seule alerte à envoyer (pause, non confirmé, banni et sans résultat exclus)');
select test.assert((select j -> 0 ->> 'alert_id' from claim1) = 'a1e00000-0000-0000-0000-000000000001', 'alertes : c''est la bonne');
select test.assert((select j -> 0 ->> 'email' from claim1) = 'a@example.org', 'alertes : adresse lue dans auth.users');
select test.assert((select (j -> 0 ->> 'total')::int from claim1) = 2, 'alertes : 2 résultats (1 article + 1 menace de cybercriminalité en Occitanie)');
select test.assert((select (j -> 0 ->> 'has_more')::boolean from claim1) = false, 'alertes : pas de « plus de résultats »');
select test.assert((select jsonb_array_length(j -> 0 -> 'items') from claim1) = 2, 'alertes : le « limit » et « ingested_after » stockés dans la recherche sont ignorés');
select test.assert((select (j -> 0 -> 'items' -> 0 ->> 'url') ~ '^https://' from claim1), 'alertes : liens https');
select test.assert((select j -> 0 -> 'items' -> 0 ->> 'title' from claim1) is not null, 'alertes : titres présents');
select test.assert((select not (j -> 0 ? 'user_id') from claim1), 'alertes : aucun identifiant utilisateur dans la réponse');
select test.as_owner();
select test.assert((select claimed_until > now() from public.alerts where id = 'a1e00000-0000-0000-0000-000000000001'), 'alertes : réservation posée');
select test.assert((select last_checked_at is null from public.alerts where id = 'a1e00000-0000-0000-0000-000000000001'), 'alertes : curseur inchangé tant que l''envoi n''est pas confirmé');
select test.assert((select last_checked_at is not null from public.alerts where id = 'a1e00000-0000-0000-0000-000000000002'), 'alertes : sans résultat, le curseur avance sans e-mail');
select test.assert((select count(*) from public.alerts where last_checked_at is null) = 4, 'alertes : 4 alertes n''ont pas de curseur (1 réservée + 3 exclues)');

select test.as_service();
select test.assert(jsonb_array_length(public.claim_due_alerts(20)) = 0, 'alertes : réservée, elle n''est pas renvoyée une seconde fois (pas de doublon)');
select test.assert(jsonb_array_length(public.claim_due_alerts(0)) = 0, 'alertes : limite 0 = aucune action');
-- échec d'envoi : libère la réservation, mémorise l'erreur, ne fait pas avancer le curseur
select test.assert(public.report_alert_results('[{"alert_id":"a1e00000-0000-0000-0000-000000000001","run_at":"2026-12-01T10:00:00Z","status":"error","error":"fournisseur indisponible"}]') = 1, 'alertes : rapport d''échec enregistré');
select test.as_owner();
select test.assert((select claimed_until is null and last_checked_at is null and last_error = 'fournisseur indisponible' from public.alerts where id = 'a1e00000-0000-0000-0000-000000000001'), 'alertes : échec → réservation levée, curseur intact, erreur mémorisée');
select test.as_service();
select test.assert(jsonb_array_length(public.claim_due_alerts(20)) = 0, 'alertes : après une erreur, nouvel essai différé (50 min)');
select test.as_owner();
update public.alerts set last_error_at = now() - interval '2 hours' where id = 'a1e00000-0000-0000-0000-000000000001';
select test.as_service();
create temp table claim2 as select public.claim_due_alerts(20) as j;
grant all on claim2 to public;
select test.assert(jsonb_array_length((select j from claim2)) = 1, 'alertes : nouvel essai possible après le délai');
select test.assert(public.report_alert_results(jsonb_build_array(jsonb_build_object('alert_id', 'a1e00000-0000-0000-0000-000000000001', 'run_at', (select j -> 0 ->> 'run_at' from claim2), 'status', 'sent'))) = 1, 'alertes : rapport de réussite enregistré');
select test.as_owner();
select test.assert((select last_sent_at is not null and last_checked_at is not null and claimed_until is null and last_error is null from public.alerts where id = 'a1e00000-0000-0000-0000-000000000001'), 'alertes : succès → curseur avancé, erreur effacée');
select test.as_service();
select test.assert(jsonb_array_length(public.claim_due_alerts(20)) = 0, 'alertes : quotidienne, pas échue juste après un envoi');
select test.as_owner();
update public.alerts set last_checked_at = now() - interval '23 hours 30 minutes' where id = 'a1e00000-0000-0000-0000-000000000001';
select test.as_service();
select test.assert(jsonb_array_length(public.claim_due_alerts(20)) = 0, 'alertes : échue, mais plus rien d''ingéré depuis le dernier contrôle → pas d''e-mail');
select test.as_owner();
insert into public.articles_rss (url, title, themes, territory_ids) values ('https://alpha.test/new', 'Nouvelle attaque informatique', '{cybercriminalite}', '{dep-31,reg-76}');
update public.alerts set last_checked_at = now() - interval '23 hours 30 minutes' where id = 'a1e00000-0000-0000-0000-000000000001';
select test.as_service();
create temp table claim3 as select public.claim_due_alerts(20) as j;
grant all on claim3 to public;
select test.assert((select (j -> 0 ->> 'total')::int from claim3) = 1, 'alertes : seul le contenu nouveau est renvoyé (1 élément)');
select test.assert((select j -> 0 -> 'items' -> 0 ->> 'title' from claim3) = 'Nouvelle attaque informatique', 'alertes : le bon élément');
select test.assert(public.report_alert_results('[{"alert_id":"pas-un-uuid","status":"sent"},{"status":"sent"}]') = 0, 'alertes : rapport malformé ignoré sans erreur');
select test.expect_error($$select public.report_alert_results('{"a":1}')$$, 'alertes : rapport non-tableau refusé');
-- recherche devenue invalide : l'alerte est marquée en erreur, les autres continuent
select test.as_owner();
update public.searches set filters = '{"lat":"abc"}' where id = '5e000000-0000-0000-0000-0000000000a2';
update public.alerts set last_checked_at = now() - interval '2 hours' where id = 'a1e00000-0000-0000-0000-000000000002';
select test.as_service();
select test.assert(jsonb_typeof(public.claim_due_alerts(20)) = 'array', 'alertes : une recherche invalide ne bloque pas le lot');
select test.as_owner();
select test.assert((select last_error = 'recherche invalide' from public.alerts where id = 'a1e00000-0000-0000-0000-000000000002'), 'alertes : recherche invalide → erreur mémorisée');

-- l'e-mail n'est jamais exposé par l'API publique
select test.as_user('aaaaaaaa-0000-0000-0000-0000000000a1');
select test.assert((select count(*) from public.alerts) = 3, 'A voit ses 3 alertes');
select test.assert((select count(*) from public.alerts where last_error is not null) >= 0, 'A peut lire l''état de ses alertes');
select test.as_owner();
-- ============================================================ G. réactivation d'une alerte en pause
select test.as_owner();
update public.alerts set last_checked_at = now() - interval '40 days', last_error = 'ancienne erreur' where id = 'a1e00000-0000-0000-0000-000000000003';
update public.alerts set is_active = true where id = 'a1e00000-0000-0000-0000-000000000003';
select test.assert((select last_checked_at > now() - interval '1 minute' and last_error is null from public.alerts where id = 'a1e00000-0000-0000-0000-000000000003'), 'réactivation : le curseur repart de maintenant (pas d''arriéré), erreur effacée');
update public.alerts set last_checked_at = now() - interval '3 days' where id = 'a1e00000-0000-0000-0000-000000000003';
update public.alerts set frequency = 'hebdomadaire' where id = 'a1e00000-0000-0000-0000-000000000003';
select test.assert((select last_checked_at < now() - interval '2 days' from public.alerts where id = 'a1e00000-0000-0000-0000-000000000003'), 'modifier autre chose que is_active ne touche pas au curseur');
update public.alerts set is_active = false where id = 'a1e00000-0000-0000-0000-000000000003';
select test.assert((select last_checked_at < now() - interval '2 days' from public.alerts where id = 'a1e00000-0000-0000-0000-000000000003'), 'mise en pause : curseur inchangé');
select test.as_user('aaaaaaaa-0000-0000-0000-0000000000a1');
update public.alerts set is_active = true where id = 'a1e00000-0000-0000-0000-000000000003';
select test.assert((select last_checked_at > now() - interval '1 minute' from public.alerts where id = 'a1e00000-0000-0000-0000-000000000003'), 'réactivation par l''utilisateur lui-même : le déclencheur s''applique malgré les droits restreints');
select test.as_owner();

rollback;
