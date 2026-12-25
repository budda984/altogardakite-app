-- ============================================================================
-- CIRCOLO ALTOGARDA KITE ASD - Migration 0053
-- Gioco di kite: punti dati ai soci dal gestionale.
-- ============================================================================
-- COME
--   gioco_punti: un movimento per riga (quanti, a chi, da chi, quando). Il
--   totale del socio e' la somma. Le righe non si modificano: per correggere
--   si toglie con un movimento negativo, mai sotto zero.
--   Si scrive solo dalla funzione gioco_dai_punti, riservata allo staff attivo.
--   Il socio legge solo il proprio totale, insieme agli extra.
--
-- Serve la 0051. Additiva: una tabella e due funzioni; gioco_miei_extra
-- aggiunge il campo "punti" e per il resto risponde come prima.
-- ============================================================================

begin;

create table if not exists portale.gioco_punti (
  id         bigint generated always as identity primary key,
  member_id  uuid not null references public.members(id) on delete cascade,
  quanti     integer not null check (quanti <> 0 and abs(quanti) <= 100),
  creato_il  timestamptz not null default now(),
  creato_da  uuid references auth.users(id) on delete set null default auth.uid()
);
create index if not exists gioco_punti_socio on portale.gioco_punti (member_id);

alter table portale.gioco_punti enable row level security;
revoke all on portale.gioco_punti from public, anon, authenticated;
grant select on portale.gioco_punti to authenticated;
drop policy if exists "staff_legge_gioco_punti" on portale.gioco_punti;
create policy "staff_legge_gioco_punti" on portale.gioco_punti
  for select to authenticated using (public.is_active_staff());

-- Aggiunge o toglie punti e restituisce il nuovo totale del socio.
create or replace function portale.gioco_dai_punti(p_socio uuid, p_quanti integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_totale integer;
begin
  if not coalesce(public.is_active_staff(), false) then
    raise exception 'Solo lo staff puo'' dare punti' using errcode = '42501';
  end if;
  if p_quanti is null or p_quanti = 0 or abs(p_quanti) > 100 then
    return jsonb_build_object('esito', 'quantita');
  end if;
  -- un movimento alla volta per socio: due clic insieme non portano sotto zero
  perform 1 from public.members where id = p_socio for update;
  if not found then
    return jsonb_build_object('esito', 'nessun_socio');
  end if;
  select coalesce(sum(quanti), 0) into v_totale from portale.gioco_punti where member_id = p_socio;
  if v_totale + p_quanti < 0 then
    return jsonb_build_object('esito', 'sotto_zero', 'punti', v_totale);
  end if;
  insert into portale.gioco_punti (member_id, quanti) values (p_socio, p_quanti);
  return jsonb_build_object('esito', 'ok', 'punti', v_totale + p_quanti);
end;
$$;

-- Totali per la pagina del gestionale: { id del socio: punti }.
create or replace function portale.gioco_punti_soci()
returns jsonb
language plpgsql
security definer
stable
set search_path = ''
as $$
begin
  if not coalesce(public.is_active_staff(), false) then
    raise exception 'Solo lo staff' using errcode = '42501';
  end if;
  return coalesce((select jsonb_object_agg(t.member_id, t.punti)
    from (select member_id, sum(quanti) as punti from portale.gioco_punti group by member_id) t), '{}'::jsonb);
end;
$$;

-- Quello che il gioco chiede quando un socio entra con la tessera: ora anche i punti.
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
  return jsonb_build_object('esito', 'ok',
    'poteri', coalesce((select to_jsonb(e.poteri) from portale.gioco_extra e where e.member_id = v_id), '[]'::jsonb),
    'punti', coalesce((select sum(p.quanti) from portale.gioco_punti p where p.member_id = v_id), 0));
end;
$$;

revoke all on function portale.gioco_dai_punti(uuid, integer) from public, anon;
revoke all on function portale.gioco_punti_soci() from public, anon;
grant execute on function portale.gioco_dai_punti(uuid, integer) to authenticated;
grant execute on function portale.gioco_punti_soci() to authenticated;

commit;

notify pgrst, 'reload schema';
