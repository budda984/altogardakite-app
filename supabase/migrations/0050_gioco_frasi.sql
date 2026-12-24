-- ============================================================================
-- CIRCOLO ALTOGARDA KITE ASD - Migration 0050 (applicata il 24 dicembre 2026)
-- Gioco di kite: frasi per soli maggiorenni.
-- ============================================================================
-- PERCHE'
--   Insulti dell'istruttore e parolacce non devono arrivare ai minorenni.
--   L'eta' viene dall'anagrafica soci (Andrea, 24 dicembre 2026).
--
-- COME
--   Le frasi stanno qui e non nei file del gioco, che chiunque puo' leggere.
--   La funzione le da' solo a un socio entrato con la tessera che ha compiuto
--   18 anni. Data di nascita mancante o impossibile = trattato da minorenne.
--   Al gioco non arrivano ne' eta' ne' data di nascita.
--   Ogni dispositivo chiede le proprie: un minorenne vicino a chi le
--   sente non le riceve.
--
-- Serve la 0046. Additiva: una tabella e due funzioni.
-- ============================================================================

begin;

create table if not exists portale.gioco_frasi (
  id         bigint generated always as identity primary key,
  momento    text not null check (momento in ('over','tease','chase','cheer','salto')),
  testo      text not null check (length(btrim(testo)) between 1 and 160),
  attiva     boolean not null default true,
  creato_il  timestamptz not null default now()
);
comment on column portale.gioco_frasi.momento is
  'over = gli salti sopra, tease = dopo una caduta, chase = quando insegue, cheer = dopo un bel trick, salto = grida del socio speciale';

-- Nessuna policy: da fuori non si legge e non si scrive.
alter table portale.gioco_frasi enable row level security;
revoke all on portale.gioco_frasi from public, anon, authenticated;

create or replace function portale.gioco_maggiorenne(p_nascita date)
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(
    p_nascita > date '1900-01-01'
    and p_nascita + interval '18 years' <= (now() at time zone 'Europe/Rome')::date, false);
$$;

create or replace function portale.gioco_frasi_adulti()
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
  if not exists (select 1 from public.members m
                  where m.id = v_id and portale.gioco_maggiorenne(m.birth_date)) then
    return jsonb_build_object('esito', 'ok', 'frasi', '[]'::jsonb);
  end if;
  return jsonb_build_object('esito', 'ok', 'frasi', coalesce(
    (select jsonb_agg(jsonb_build_object('m', f.momento, 't', f.testo) order by f.id)
       from portale.gioco_frasi f where f.attiva), '[]'::jsonb));
end;
$$;

revoke all on function portale.gioco_maggiorenne(date)  from public, anon, authenticated;
revoke all on function portale.gioco_frasi_adulti()     from public, anon;
grant execute on function portale.gioco_frasi_adulti()  to authenticated;

commit;

notify pgrst, 'reload schema';
