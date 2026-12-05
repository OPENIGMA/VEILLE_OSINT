-- Rétention des articles en JOURS (15 j) pour rester sous les 500 Mo du plan gratuit.
-- Mesuré le 05/12/2026 : ≈ 2 500 articles/jour, ≈ 1,8 Ko chacun (index compris) ;
-- 15 jours ≈ 40 000 articles ≈ 70 Mo. Les menaces restent 24 mois (≈ 12 par jour).
-- Les favoris ne sont jamais purgés. Remplace la version « en mois » (12 mois = ≈ 1,6 Go).
drop function if exists public.purge_old_content(integer, integer, integer);

create or replace function public.purge_old_content(
  p_articles_days  integer default 15,
  p_threats_months integer default 24,
  p_batch          integer default 5000
)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_articles integer;
  v_threats  integer;
  v_history  integer;
begin
  if p_articles_days < 1 or p_threats_months < 1 or p_batch < 1 then
    raise exception 'paramètres invalides' using errcode = '22023';
  end if;

  with doomed as (
    select a.id from public.articles_rss a
    where a.published_at < now() - make_interval(days => p_articles_days)
      and not exists (select 1 from public.favorites f where f.target_type = 'article' and f.target_id = a.id::text)
    order by a.published_at
    limit p_batch
  ), del as (
    delete from public.articles_rss a using doomed d where a.id = d.id returning 1
  )
  select count(*) into v_articles from del;

  with doomed as (
    select t.id from public.threats t
    where t.published_at < now() - make_interval(months => p_threats_months)
      and not exists (select 1 from public.favorites f where f.target_type = 'threat' and f.target_id = t.id::text)
    order by t.published_at
    limit p_batch
  ), del as (
    delete from public.threats t using doomed d where t.id = d.id returning 1
  )
  select count(*) into v_threats from del;

  with del as (
    delete from public.searches s
    where not s.is_saved and s.created_at < now() - interval '90 days'
    returning 1
  )
  select count(*) into v_history from del;

  return jsonb_build_object('articles', v_articles, 'threats', v_threats, 'search_history', v_history);
end;
$$;

revoke execute on function public.purge_old_content(integer, integer, integer) from public, anon, authenticated;
grant  execute on function public.purge_old_content(integer, integer, integer) to service_role;
