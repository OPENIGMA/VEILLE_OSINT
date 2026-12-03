-- Réactiver une alerte restée en pause ne doit pas envoyer tout l'arriéré accumulé
-- pendant la pause : le curseur de contrôle repart de « maintenant ».
create or replace function private.alerts_resume_cursor()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if old.is_active is false and new.is_active is true then
    new.last_checked_at := now();
    new.claimed_until   := null;
    new.last_error      := null;
    new.last_error_at   := null;
  end if;
  return new;
end;
$$;

revoke execute on function private.alerts_resume_cursor() from public, anon, authenticated;

create trigger alerts_resume_cursor
  before update of is_active on public.alerts
  for each row execute function private.alerts_resume_cursor();
