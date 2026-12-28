'use client';

import { useCallback, useEffect, useState } from 'react';
import { BookUser, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';

// Rubrica Google del circolo: stato, prova con 3 soci, caricamento.

interface Stato {
  configurata: boolean;
  daCaricare: number;
  senzaNumero: string[];
  stato?: { totale: number; inBarca: number; giorno: string | null };
  errore?: string;
  error?: string;
}
interface Esito {
  creati: number; aggiornati: number; eliminati: number; doppi: string[]; nomi?: string[]; error?: string;
}

export default function RubricaCard() {
  const [dati, setDati] = useState<Stato | null>(null);
  const [busy, setBusy] = useState(false);
  const [esito, setEsito] = useState<Esito | null>(null);

  const carica = useCallback(async () => {
    try {
      setDati(await (await fetch('/api/rubrica')).json());
    } catch {
      setDati({ configurata: false, daCaricare: 0, senzaNumero: [], error: 'Non riesco a contattare il gestionale.' });
    }
  }, []);
  useEffect(() => { carica(); }, [carica]);

  async function sincronizza(opzioni: { prova?: true; togliSegni?: true } = {}) {
    setBusy(true);
    setEsito(null);
    try {
      const r = await fetch('/api/rubrica', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(opzioni),
      });
      setEsito(await r.json());
      await carica();
    } catch {
      setEsito({ creati: 0, aggiornati: 0, eliminati: 0, doppi: [], error: 'Non ha funzionato: riprova.' });
    } finally {
      setBusy(false);
    }
  }

  const problema = dati?.error ?? dati?.errore;
  return (
    <div className="bg-bg-surface border border-border rounded-lg p-5 mb-6">
      <h2 className="font-display text-lg font-semibold tracking-tight flex items-center gap-2">
        <BookUser className="h-5 w-5 text-accent" />
        Rubrica soci
      </h2>
      <p className="text-xs text-text-muted mt-1">
        Tiene i soci nei contatti Google del circolo, per gli avvisi WhatsApp. Si aggiorna da sola ogni sera.
      </p>

      <div className="mt-4 text-sm">
        {!dati ? (
          <Loader2 className="h-4 w-4 animate-spin text-text-muted" />
        ) : problema ? (
          <p className="text-red-400">{problema}</p>
        ) : !dati.configurata ? (
          <p className="text-amber-400">Non ancora collegata: mancano le variabili su Vercel.</p>
        ) : (
          <p className="text-text-muted">
            <strong className="text-text">{dati.stato?.totale ?? 0}</strong> contatti in rubrica su {dati.daCaricare} da
            tenere. In barca: <strong className="text-text">{dati.stato?.inBarca ?? 0}</strong>.
          </p>
        )}
      </div>

      {dati?.configurata && !problema && (
        <div className="flex flex-wrap gap-2 mt-4">
          {dati.stato?.totale === 0 && (
            <Button size="sm" variant="secondary" onClick={() => sincronizza({ prova: true })} disabled={busy}>
              Prova con 3 soci
            </Button>
          )}
          <Button size="sm" onClick={() => sincronizza()} disabled={busy}>
            {busy && <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />}
            {dati.stato?.totale === 0 ? 'Carica tutti i soci' : 'Aggiorna adesso'}
          </Button>
          {(dati.stato?.inBarca ?? 0) > 0 && (
            <Button size="sm" variant="secondary" onClick={() => sincronizza({ togliSegni: true })} disabled={busy}>
              Togli BARCAAGK a tutti
            </Button>
          )}
        </div>
      )}

      {esito && (
        <div className="mt-3 text-sm" role="status">
          {esito.error ? <p className="text-red-400">{esito.error}</p> : (
            <p className="text-emerald-400">
              Fatto: {esito.creati} aggiunti, {esito.aggiornati} aggiornati, {esito.eliminati} tolti.
              {esito.nomi && ` Cercali in rubrica: ${esito.nomi.join(', ')}.`}
            </p>
          )}
          {esito.doppi?.length > 0 && (
            <p className="text-amber-400 mt-1">Contatti doppi nell&apos;account Google, da eliminare: {esito.doppi.join(', ')}</p>
          )}
        </div>
      )}

      {dati && dati.senzaNumero.length > 0 && (
        <details className="mt-3 text-sm">
          <summary className="text-text-muted cursor-pointer">{dati.senzaNumero.length} soci senza numero valido</summary>
          <p className="text-text-muted mt-2">{dati.senzaNumero.join(', ')}</p>
        </details>
      )}
    </div>
  );
}
