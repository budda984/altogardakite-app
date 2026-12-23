-- ============================================================================
-- CIRCOLO ALTOGARDA KITE ASD - Migration 0046
-- Portale soci: accesso con numero di tessera e password.
-- ============================================================================
-- PERCHE'
--   Il socio entra con il numero di tessera e una password, non piu' con il
--   link via email. La password iniziale e' uguale per tutti e i numeri di
--   tessera si indovinano: finche' il socio non ha confermato l'email che ha
--   in anagrafica e scelto una password sua, il portale non gli mostra niente.
--
-- COME
--   portale.accessi ha una riga per ogni account creato dalla segreteria.
--   Se completato_il e' vuoto, socio_member_id() risponde null: tutte le
--   viste, le policy e le funzioni del portale passano da li', quindi si
--   chiudono tutte insieme.
--
-- EFFETTO IMMEDIATO: nessuno. Chi usa il portale oggi non ha una riga in
--   portale.accessi e continua a entrare come prima, finche' la segreteria
--   non gli crea l'accesso dal gestionale.
--
-- Additiva: una tabella, cinque funzioni e una condizione in piu' in
-- socio_member_id().
-- ============================================================================

begin;

create table if not exists portale.accessi (
  user_id              uuid primary key references auth.users(id) on delete cascade,
  member_id            uuid not null unique references public.members(id) on delete cascade,
  -- Impronta della password iniziale: serve solo a sapere se e' cambiata.
  impronta_iniziale    text not null,
  email_confermata_il  timestamptz,
  completato_il        timestamptz,
  tentativi            integer not null default 0,
  bloccato_fino        timestamptz,
  creato_il            timestamptz not null default now(),
  reimpostato_il       timestamptz
);

alter table portale.accessi enable row level security;

drop policy if exists "staff_legge_accessi" on portale.accessi;
create policy "staff_legge_accessi" on portale.accessi
  for select to authenticated using (is_active_staff());

-- L'impronta resta fuori: non serve a nessuna schermata.
revoke all on portale.accessi from anon, authenticated;
grant select (user_id, member_id, email_confermata_il, completato_il,
              tentativi, bloccato_fino, creato_il, reimpostato_il)
  on portale.accessi to authenticated;
grant select on portale.accessi to service_role;


-- ----------------------------------------------------------------------------
-- CHI SONO: come nella 0026, ma chi non ha finito il primo accesso non e'
-- ancora nessuno.
-- ----------------------------------------------------------------------------
create or replace function portale.socio_member_id()
returns uuid
language sql
security definer
stable
set search_path = public
as $$
  select member_id
    from profiles
   where id = auth.uid()
     and role = 'socio'
     and suspended = false
     and member_id is not null
     and not exists (
       select 1 from portale.accessi a
        where a.user_id = auth.uid()
          and a.completato_il is null
     );
$$;


-- ----------------------------------------------------------------------------
-- LATO GESTIONALE (solo service role)
-- ----------------------------------------------------------------------------

-- L'account che questo socio ha gia', se ce l'ha: collegato alla scheda
-- oppure creato a meta' da un tentativo precedente interrotto.
create or replace function portale.account_del_socio(p_member_id uuid, p_email_accesso text)
returns uuid
language sql
security definer
stable
set search_path = ''
as $$
  select coalesce(
    (select p.id from public.profiles p where p.member_id = p_member_id),
    (select u.id from auth.users u where lower(u.email) = lower(p_email_accesso) limit 1)
  );
$$;

-- Collega l'account alla scheda e lo rimette al primo accesso.
create or replace function portale.registra_accesso(p_user_id uuid, p_member_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role     public.user_role;
  v_collegato uuid;
  v_impronta text;
begin
  select role, member_id into v_role, v_collegato
    from public.profiles where id = p_user_id for update;
  if not found then
    raise exception 'Account senza profilo.';
  end if;
  if v_role in ('staff', 'admin') then
    raise exception 'Questo account e'' dello staff: non si puo'' usare per un socio.';
  end if;
  if v_collegato is not null and v_collegato <> p_member_id then
    raise exception 'Questo account e'' gia'' collegato a un altro socio.';
  end if;

  select md5(coalesce(encrypted_password, '')) into v_impronta
    from auth.users where id = p_user_id;

  update public.profiles
     set member_id = p_member_id,
         role      = 'socio',
         linked_at = coalesce(linked_at, now())
   where id = p_user_id;

  insert into portale.accessi (user_id, member_id, impronta_iniziale)
  values (p_user_id, p_member_id, v_impronta)
  on conflict (user_id) do update
     set impronta_iniziale   = excluded.impronta_iniziale,
         email_confermata_il = null,
         completato_il       = null,
         tentativi           = 0,
         bloccato_fino       = null,
         reimpostato_il      = now();
end;
$$;


-- ----------------------------------------------------------------------------
-- LATO SOCIO
-- ----------------------------------------------------------------------------

-- Cosa manca a questo account per entrare.
create or replace function portale.stato_accesso()
returns jsonb
language sql
security definer
stable
set search_path = ''
as $$
  select coalesce(
    (select jsonb_build_object(
              'da_completare', a.completato_il is null,
              'tessera', m.membership_number,
              'ha_email', coalesce(trim(m.email), '') <> ''
                          or (m.is_minor and coalesce(trim(m.parent_email), '') <> ''))
       from portale.accessi a
       join public.members m on m.id = a.member_id
      where a.user_id = auth.uid()),
    jsonb_build_object('da_completare', false)
  );
$$;

-- Passo 1: l'email scritta deve essere quella in anagrafica (o quella del
-- genitore, per i minori). Cinque errori e ci si ferma un'ora. L'esito e' un
-- valore e non un'eccezione: un'eccezione annullerebbe anche il conteggio.
create or replace function portale.conferma_email(p_email text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_acc   portale.accessi%rowtype;
  v_email text := lower(trim(coalesce(p_email, '')));
  v_ok    boolean;
begin
  select * into v_acc from portale.accessi where user_id = auth.uid() for update;
  if not found then
    return jsonb_build_object('esito', 'nessun_accesso');
  end if;
  if v_acc.completato_il is not null or v_acc.email_confermata_il is not null then
    return jsonb_build_object('esito', 'ok');
  end if;
  if v_acc.bloccato_fino is not null and v_acc.bloccato_fino > now() then
    return jsonb_build_object('esito', 'bloccato');
  end if;

  select v_email <> '' and (
           lower(trim(m.email)) = v_email
           or (m.is_minor and lower(trim(m.parent_email)) = v_email))
    into v_ok
    from public.members m where m.id = v_acc.member_id;

  if v_ok is true then
    update portale.accessi
       set email_confermata_il = now(), tentativi = 0, bloccato_fino = null
     where user_id = v_acc.user_id;
    return jsonb_build_object('esito', 'ok');
  end if;

  if v_acc.tentativi + 1 >= 5 then
    update portale.accessi
       set tentativi = 0, bloccato_fino = now() + interval '1 hour'
     where user_id = v_acc.user_id;
    return jsonb_build_object('esito', 'bloccato');
  end if;

  update portale.accessi set tentativi = tentativi + 1 where user_id = v_acc.user_id;
  return jsonb_build_object('esito', 'email_diversa');
end;
$$;

-- Passo 2, dopo il cambio password: apre il portale solo se la password non e'
-- piu' quella iniziale.
create or replace function portale.concludi_primo_accesso()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_acc      portale.accessi%rowtype;
  v_impronta text;
begin
  select * into v_acc from portale.accessi where user_id = auth.uid() for update;
  if not found then
    return jsonb_build_object('esito', 'nessun_accesso');
  end if;
  if v_acc.completato_il is not null then
    return jsonb_build_object('esito', 'ok');
  end if;
  if v_acc.email_confermata_il is null then
    return jsonb_build_object('esito', 'email_da_confermare');
  end if;

  select md5(coalesce(encrypted_password, '')) into v_impronta
    from auth.users where id = v_acc.user_id;
  if v_impronta = v_acc.impronta_iniziale then
    return jsonb_build_object('esito', 'password_da_cambiare');
  end if;

  update portale.accessi set completato_il = now() where user_id = v_acc.user_id;
  return jsonb_build_object('esito', 'ok');
end;
$$;

revoke all on function portale.account_del_socio(uuid, text) from public, anon, authenticated;
revoke all on function portale.registra_accesso(uuid, uuid)  from public, anon, authenticated;
grant execute on function portale.account_del_socio(uuid, text) to service_role;
grant execute on function portale.registra_accesso(uuid, uuid)  to service_role;

revoke all on function portale.stato_accesso()          from public, anon;
revoke all on function portale.conferma_email(text)     from public, anon;
revoke all on function portale.concludi_primo_accesso() from public, anon;
grant execute on function portale.stato_accesso()          to authenticated;
grant execute on function portale.conferma_email(text)     to authenticated;
grant execute on function portale.concludi_primo_accesso() to authenticated;

commit;
