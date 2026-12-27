-- ============================================================================
-- CIRCOLO ALTOGARDA KITE ASD - Migration 0055
-- Allinea i permessi di viste e invio notifiche alle policy delle tabelle.
-- ============================================================================
-- 1. Le viste del gestionale seguono le policy di chi le legge.
-- 2. Lo staff legge i profili: serve al nome di chi ha inserito una
--    prenotazione ("Inserito da..."). Le modifiche restano ai soli admin.
-- 3. Le funzioni di invio delle notifiche le usa solo il server.
--
-- Nessun dato e nessuna definizione di vista cambia. Si puo' rieseguire.
-- Se qualcosa non torna si ferma con un errore e non cambia niente.
-- ============================================================================

do $$
declare
  v_viste constant text[] := array[
    'bookings_da_rispondere', 'bookings_with_member', 'dashboard_alerts',
    'member_active_subscriptions', 'member_balances', 'member_lift_balances',
    'member_open_debts', 'member_wallets', 'outings_with_details'
  ];
  v_nome text;
  v_tab  record;
begin
  foreach v_nome in array v_viste loop
    if not exists (
      select 1 from pg_class
       where relnamespace = 'public'::regnamespace and relname = v_nome and relkind = 'v'
    ) then
      raise exception 'Vista % non trovata: niente e'' stato cambiato.', v_nome;
    end if;
  end loop;

  -- Ogni tabella letta dalle viste deve gia' avere la regola dello staff,
  -- altrimenti dopo il cambio il gestionale vedrebbe elenchi vuoti.
  for v_tab in
    select distinct t.oid, t.relname, t.relrowsecurity
      from pg_class v
      join pg_rewrite r on r.ev_class = v.oid
      join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = r.oid
                      and d.refclassid = 'pg_class'::regclass
      join pg_class t on t.oid = d.refobjid and t.relkind = 'r'
     where v.relnamespace = 'public'::regnamespace
       and v.relname = any (v_viste)
       and t.relname <> 'profiles'
  loop
    if not v_tab.relrowsecurity
       or not has_table_privilege('authenticated', v_tab.oid, 'SELECT')
       or not exists (
         select 1 from pg_policies p
          where p.schemaname = 'public' and p.tablename = v_tab.relname
            and p.cmd in ('ALL', 'SELECT') and p.permissive = 'PERMISSIVE'
            and p.qual like '%is_active_staff()%'
       )
    then
      raise exception 'Tabella % senza la regola dello staff: niente e'' stato cambiato.', v_tab.relname;
    end if;
  end loop;

  foreach v_nome in array v_viste loop
    execute format('alter view public.%I set (security_invoker = true)', v_nome);
    execute format('revoke all on public.%I from public, anon, authenticated', v_nome);
    execute format('grant select on public.%I to authenticated, service_role', v_nome);
  end loop;

  drop policy if exists "staff_read_profiles" on public.profiles;
  create policy "staff_read_profiles" on public.profiles
    for select to authenticated using (is_active_staff());

  revoke execute on function portale.push_da_inviare(integer)            from public, anon, authenticated;
  revoke execute on function portale.push_esito(bigint, boolean, text)   from public, anon, authenticated;
  revoke execute on function portale.push_rimuovi_iscrizione(uuid)       from public, anon, authenticated;
  grant  execute on function portale.push_da_inviare(integer)            to service_role;
  grant  execute on function portale.push_esito(bigint, boolean, text)   to service_role;
  grant  execute on function portale.push_rimuovi_iscrizione(uuid)       to service_role;
end;
$$;
