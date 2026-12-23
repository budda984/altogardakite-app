-- ============================================================================
-- CIRCOLO ALTOGARDA KITE ASD - Migration 0047
-- Gioco di kite: i progressi del socio seguono la sua tessera.
-- ============================================================================
-- PERCHE'
--   Il gioco usa lo stesso accesso del portale (0046). Personaggio, record e
--   progressi oggi restano nel browser: qui se ne tiene una copia per socio,
--   cosi' li ritrova su ogni dispositivo.
--
-- COME
--   Una riga per socio. Il socio non tocca la tabella: passa da due funzioni,
--   che lavorano solo sulla sua riga (socio_member_id() e' null finche' non ha
--   finito il primo accesso). "versione" evita che due dispositivi si
--   cancellino i progressi a vicenda.
--
-- LIMITE VOLUTO: i dati arrivano dal browser, quindi valgono come salvataggio
--   personale e non come prova. Crediti dai lift e classifica comune andranno
--   calcolati qui, in tabelle loro.
--
-- Additiva: una tabella e due funzioni. Per tornare indietro si eliminano.
-- ============================================================================

begin;

create table if not exists portale.gioco_salvataggi (
  member_id      uuid primary key references public.members(id) on delete cascade,
  dati           jsonb not null,
  versione       integer not null default 1,
  creato_il      timestamptz not null default now(),
  aggiornato_il  timestamptz not null default now()
);

-- Nessuna policy: da fuori non si legge e non si scrive.
alter table portale.gioco_salvataggi enable row level security;
revoke all on portale.gioco_salvataggi from public, anon, authenticated;


create or replace function portale.gioco_carica()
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
  return (
    select jsonb_build_object(
             'esito', 'ok',
             'nome', m.first_name,
             'tessera', m.membership_number,
             'dati', g.dati,
             'versione', coalesce(g.versione, 0))
      from public.members m
      left join portale.gioco_salvataggi g on g.member_id = m.id
     where m.id = v_id
  );
end;
$$;

-- p_versione e' quella letta l'ultima volta (0 = mai salvato). Se nel frattempo
-- ha salvato un altro dispositivo non si scrive niente: si restituisce la copia
-- piu' nuova e il gioco unisce le due.
create or replace function portale.gioco_salva(p_dati jsonb, p_versione integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id       uuid := portale.socio_member_id();
  v_versione integer;
begin
  if v_id is null then
    return jsonb_build_object('esito', 'nessun_socio');
  end if;
  if p_dati is null or jsonb_typeof(p_dati) <> 'object' then
    return jsonb_build_object('esito', 'non_valido');
  end if;
  if octet_length(p_dati::text) > 524288 then
    return jsonb_build_object('esito', 'troppo_grande');
  end if;

  update portale.gioco_salvataggi
     set dati = p_dati, versione = versione + 1, aggiornato_il = now()
   where member_id = v_id and versione = p_versione
  returning versione into v_versione;

  if v_versione is null and p_versione = 0 then
    insert into portale.gioco_salvataggi (member_id, dati)
    values (v_id, p_dati)
    on conflict (member_id) do nothing
    returning versione into v_versione;
  end if;

  if v_versione is not null then
    return jsonb_build_object('esito', 'ok', 'versione', v_versione);
  end if;

  return coalesce(
    (select jsonb_build_object('esito', 'superata', 'dati', g.dati, 'versione', g.versione)
       from portale.gioco_salvataggi g where g.member_id = v_id),
    jsonb_build_object('esito', 'superata', 'dati', null, 'versione', 0));
end;
$$;

revoke all on function portale.gioco_carica()              from public, anon;
revoke all on function portale.gioco_salva(jsonb, integer) from public, anon;
grant execute on function portale.gioco_carica()              to authenticated;
grant execute on function portale.gioco_salva(jsonb, integer) to authenticated;

commit;

notify pgrst, 'reload schema';
