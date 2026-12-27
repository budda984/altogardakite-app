-- ============================================================================
-- CIRCOLO ALTOGARDA KITE ASD - Migration 0054
-- Allinea i permessi delle funzioni di segreteria alle policy delle tabelle.
-- ============================================================================
-- Le funzioni qui sotto girano con i permessi di chi le chiama, come il resto
-- del gestionale: per lo staff valgono le policy staff_all_* gia' esistenti.
--
-- Nessun dato e nessun corpo di funzione cambia. Si puo' rieseguire.
-- Se qualcosa non torna si ferma con un errore e non cambia niente.
-- ============================================================================

do $$
declare
  v_nomi constant text[] := array[
    'adjust_credits', 'cancel_outing', 'close_outing', 'consume_lift',
    'create_outing_from_bookings', 'deactivate_expired_memberships',
    'renew_membership', 'reopen_outing', 'settle_debts'
  ];
  v_nome text;
  v_f    regprocedure;
begin
  foreach v_nome in array v_nomi loop
    if not exists (
      select 1 from pg_proc
       where pronamespace = 'public'::regnamespace and proname = v_nome
    ) then
      raise exception 'Funzione % non trovata: niente e'' stato cambiato.', v_nome;
    end if;
  end loop;

  -- Per nome e non per firma: close_outing esiste in due versioni.
  for v_f in
    select oid::regprocedure from pg_proc
     where pronamespace = 'public'::regnamespace and proname = any (v_nomi)
  loop
    execute format('alter function %s security invoker', v_f);
    execute format('revoke execute on function %s from public, anon', v_f);
    execute format('grant execute on function %s to authenticated, service_role', v_f);
  end loop;
end;
$$;
