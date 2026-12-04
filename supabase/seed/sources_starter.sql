-- Sources de départ (à appliquer une fois, puis à gérer depuis la page admin « Sources »).
-- ATTENTION : adresses non vérifiées depuis l'environnement de développement (réseau bloqué).
-- Les flux inaccessibles apparaissent en erreur dans la page admin ; les corriger ou les désactiver.
insert into public.sources_rss (name, feed_url, site_url, kind, scope, territory_ids, themes, fetch_interval_minutes) values
  ('CERT-FR — Alertes',            'https://www.cert.ssi.gouv.fr/alerte/feed/',   'https://www.cert.ssi.gouv.fr/', 'cyber', 'specialisee', '{}', '{cybercriminalite}', 30),
  ('CERT-FR — Avis de sécurité',   'https://www.cert.ssi.gouv.fr/avis/feed/',     'https://www.cert.ssi.gouv.fr/', 'cyber', 'specialisee', '{}', '{cybercriminalite}', 60),
  ('CERT-FR — Menaces et incidents','https://www.cert.ssi.gouv.fr/cti/feed/',     'https://www.cert.ssi.gouv.fr/', 'cyber', 'specialisee', '{}', '{cybercriminalite}', 120),
  ('CERT-FR — Actualités',         'https://www.cert.ssi.gouv.fr/actualite/feed/','https://www.cert.ssi.gouv.fr/', 'cyber', 'specialisee', '{}', '{cybercriminalite}', 120),
  ('Le Monde — À la une',          'https://www.lemonde.fr/rss/une.xml',          'https://www.lemonde.fr/',       'presse', 'nationale', '{}', '{}', 30),
  ('franceinfo — Titres',          'https://www.francetvinfo.fr/titres.rss',      'https://www.francetvinfo.fr/',  'presse', 'nationale', '{}', '{}', 30),
  ('Le Figaro — Actualité',        'https://www.lefigaro.fr/rss/figaro_actualites.xml', 'https://www.lefigaro.fr/', 'presse', 'nationale', '{}', '{}', 30),
  ('20 Minutes — À la une',        'https://www.20minutes.fr/feeds/rss-une.xml',  'https://www.20minutes.fr/',     'presse', 'nationale', '{}', '{}', 60),
  ('Les Échos — Économie',         'https://services.lesechos.fr/rss/les-echos-economie.xml', 'https://www.lesechos.fr/', 'economie', 'nationale', '{}', '{economie}', 60),
  ('RFI',                          'https://www.rfi.fr/fr/rss',                   'https://www.rfi.fr/',           'geopolitique', 'nationale', '{}', '{}', 60),
  ('France 24',                    'https://www.france24.com/fr/rss',             'https://www.france24.com/fr/',  'geopolitique', 'nationale', '{}', '{}', 60),
  ('Courrier international',       'https://www.courrierinternational.com/feed/all/rss.xml', 'https://www.courrierinternational.com/', 'geopolitique', 'nationale', '{}', '{}', 120),
  ('La Dépêche du Midi',           'https://www.ladepeche.fr/rss.xml',            'https://www.ladepeche.fr/',     'presse', 'regionale', '{reg-76}', '{}', 30),
  ('Midi Libre',                   'https://www.midilibre.fr/rss.xml',            'https://www.midilibre.fr/',     'presse', 'regionale', '{reg-76}', '{}', 30),
  ('Nice-Matin',                   'https://www.nicematin.com/rss',               'https://www.nicematin.com/',    'presse', 'regionale', '{reg-93}', '{}', 30),
  ('La Provence',                  'https://www.laprovence.com/rss',              'https://www.laprovence.com/',   'presse', 'regionale', '{reg-93}', '{}', 30),
  ('Corse-Matin',                  'https://www.corsematin.com/rss',              'https://www.corsematin.com/',   'presse', 'regionale', '{reg-94}', '{}', 30),
  ('Vie-publique.fr — Actualités', 'https://www.vie-publique.fr/actualites-feeds.xml', 'https://www.vie-publique.fr/',  'officiel', 'nationale', '{}', '{}', 120),
  ('Vie-publique.fr — Lois',       'https://www.vie-publique.fr/lois-feeds.xml',        'https://www.vie-publique.fr/',  'officiel', 'nationale', '{}', '{}', 240),
  ('Vie-publique.fr — Rapports',   'https://www.vie-publique.fr/rapports-feeds.xml',    'https://www.vie-publique.fr/',  'officiel', 'nationale', '{}', '{}', 240)
on conflict (feed_url) do nothing;
