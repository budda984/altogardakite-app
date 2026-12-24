-- ============================================================================
-- CIRCOLO ALTOGARDA KITE ASD - Migration 0051 (BOZZA, non applicata)
-- Gioco di kite: extra dei soci e frasi, gestiti dal gestionale.
-- ============================================================================
-- COME
--   gioco_extra: quali extra ha ogni socio (maschera, cuori, ...). Li assegna
--   lo staff dal gestionale; il socio legge solo i propri, da una funzione.
--   gioco_frasi (0050): lo staff ora puo' leggerle e modificarle.
--   I permessi sono nel database: a un socio che chiama direttamente il server
--   le tabelle risultano vuote e le scritture vengono rifiutate.
--   L'elenco degli extra e' lo stesso di src/poteri.js del gioco.
--
-- Serve la 0050. Additiva: una tabella, una funzione, regole di accesso.
-- ============================================================================

begin;

create table if not exists portale.gioco_extra (
  member_id      uuid primary key references public.members(id) on delete cascade,
  poteri         text[] not null default '{}',
  aggiornato_il  timestamptz not null default now(),
  aggiornato_da  uuid references auth.users(id) on delete set null default auth.uid(),
  constraint gioco_extra_poteri_validi check (
    array_position(poteri, null) is null
    and poteri <@ array['maschera','cuori','grida','chioma','pirati','birra']::text[])
);

alter table portale.gioco_extra enable row level security;
revoke all on portale.gioco_extra from public, anon, authenticated;
grant select, insert, update, delete on portale.gioco_extra to authenticated;

drop policy if exists "staff_all_gioco_extra" on portale.gioco_extra;
create policy "staff_all_gioco_extra" on portale.gioco_extra
  for all to authenticated
  using (public.is_active_staff()) with check (public.is_active_staff());

grant select, insert, update, delete on portale.gioco_frasi to authenticated;
drop policy if exists "staff_all_gioco_frasi" on portale.gioco_frasi;
create policy "staff_all_gioco_frasi" on portale.gioco_frasi
  for all to authenticated
  using (public.is_active_staff()) with check (public.is_active_staff());

-- Quello che il gioco chiede quando un socio entra con la tessera.
create or replace function portale.gioco_miei_extra()
returns jsonb
language plpgsql
security definer
stable
set search_path = ''
as $$
declare
  v_id uuid := portale.socio_member_id();
begin
  if v_id is null then
    return jsonb_build_object('esito', 'nessun_socio');
  end if;
  return jsonb_build_object('esito', 'ok', 'poteri', coalesce(
    (select to_jsonb(e.poteri) from portale.gioco_extra e where e.member_id = v_id), '[]'::jsonb));
end;
$$;

revoke all on function portale.gioco_miei_extra() from public, anon;
grant execute on function portale.gioco_miei_extra() to authenticated;

commit;

notify pgrst, 'reload schema';
