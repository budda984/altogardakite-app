'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { KeyRound } from 'lucide-react';

// Accesso del socio al portale: crea l'account o riporta la password a quella
// iniziale (password persa, telefono perso, qualcuno entrato al posto suo).
export default function AccessoPortale({
  memberId,
  stato,
  haEmail,
}: {
  memberId: string;
  stato: 'assente' | 'da_completare' | 'attivo';
  haEmail: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [esito, setEsito] = useState<string | null>(null);

  async function prepara() {
    if (
      stato !== 'assente' &&
      !confirm(
        'Reimpostare la password del portale? Il socio dovrà rientrare con la password iniziale, confermare l\u2019email e sceglierne una nuova.'
      )
    ) {
      return;
    }
    setBusy(true);
    setEsito(null);
    try {
      const r = await fetch(`/api/soci/${memberId}/accesso`, { method: 'POST' });
      const j = await r.json();
      if (!r.ok) {
        setEsito(j.error || 'Non riuscito.');
      } else {
        setEsito(`Pronto: utente ${j.tessera}, password iniziale ${j.password}.`);
        router.refresh();
      }
    } catch {
      setEsito('Non riesco a contattare il gestionale.');
    } finally {
      setBusy(false);
    }
  }

  const testoStato = {
    assente: 'Nessun accesso',
    da_completare: 'Primo accesso da fare',
    attivo: 'Attivo',
  }[stato];

  return (
    <div className="space-y-3 text-sm">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <span className="text-text-muted">{testoStato}</span>
        <button
          onClick={prepara}
          disabled={busy}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-accent/10 text-accent border border-accent/25 hover:bg-accent/20 transition-colors disabled:opacity-50"
        >
          <KeyRound className="h-4 w-4" />
          {busy ? 'Un attimo…' : stato === 'assente' ? 'Crea accesso' : 'Reimposta password'}
        </button>
      </div>
      {!haEmail && stato !== 'attivo' && (
        <p className="text-xs text-warning">
          Manca l&apos;email in anagrafica: senza, il socio non può completare il primo accesso.
        </p>
      )}
      {esito && <p className="text-xs text-text">{esito}</p>}
    </div>
  );
}
