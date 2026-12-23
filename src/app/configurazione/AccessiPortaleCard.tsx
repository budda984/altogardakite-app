'use client';

import { useEffect, useState } from 'react';
import { KeyRound, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';

// Crea in una volta gli accessi al portale di tutti i soci attivi che non ce
// l'hanno ancora. I soci nuovi lo ricevono da soli quando vengono registrati.
type Situazione = { totale: number; entrati: number; mancanti: number };

export default function AccessiPortaleCard() {
  const [dati, setDati] = useState<Situazione | null>(null);
  const [busy, setBusy] = useState(false);
  const [errore, setErrore] = useState<string | null>(null);
  const [soloAdmin, setSoloAdmin] = useState(false);

  async function chiedi(metodo: 'GET' | 'POST'): Promise<Situazione> {
    const r = await fetch('/api/accessi-portale', { method: metodo });
    if (r.status === 403) setSoloAdmin(true);
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || 'Non riuscito.');
    return j;
  }

  useEffect(() => {
    chiedi('GET').then(setDati).catch((e) => setErrore(e.message));
  }, []);

  async function crea() {
    if (
      !dati ||
      !confirm(
        `Creare l\u2019accesso per ${dati.mancanti} soci? Chi usa già il portale verrà scollegato e dovrà rientrare con la tessera e la password iniziale.`
      )
    ) {
      return;
    }
    setBusy(true);
    setErrore(null);
    try {
      let s = dati;
      while (s.mancanti > 0) {
        s = await chiedi('POST');
        setDati(s);
      }
    } catch (e) {
      setErrore(e instanceof Error ? e.message : 'Non riuscito.');
    } finally {
      setBusy(false);
    }
  }

  if (soloAdmin) return null;

  return (
    <div className="bg-bg-surface border border-border rounded-lg p-5 mb-6">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h2 className="font-display text-lg font-semibold tracking-tight flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-accent" /> Accessi al portale
          </h2>
          <p className="text-xs text-text-muted mt-1">
            Il socio entra con il numero di tessera. Al primo accesso conferma l&apos;email
            che ha in anagrafica e sceglie la sua password.
          </p>
        </div>
        {dati && dati.mancanti > 0 && (
          <Button onClick={crea} disabled={busy}>
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            {busy ? `Ne mancano ${dati.mancanti}…` : `Crea ${dati.mancanti} accessi`}
          </Button>
        )}
      </div>
      {dati && (
        <p className="text-sm text-text mt-3">
          {dati.totale - dati.mancanti} soci su {dati.totale} hanno l&apos;accesso,{' '}
          {dati.entrati} hanno completato il primo ingresso.
        </p>
      )}
      {errore && <p className="text-xs text-danger mt-3">{errore}</p>}
    </div>
  );
}
