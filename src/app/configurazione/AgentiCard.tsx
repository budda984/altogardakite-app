'use client';

import { useEffect, useState } from 'react';
import { Bot, Check, Copy } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { createClient } from '@/lib/supabase/client';

// Collegare Claude, ChatGPT o Gemini al gestionale: indirizzo da incollare,
// passaggi e app gia' collegate con il proprio account.

type Collegata = { id: string; nome: string; dal: string };

export default function AgentiCard() {
  const [indirizzo, setIndirizzo] = useState('');
  const [copiato, setCopiato] = useState(false);
  const [app, setApp] = useState<Collegata[] | null>(null);
  const [messaggio, setMessaggio] = useState('');

  async function carica() {
    const { data, error } = await createClient().auth.oauth.listGrants();
    if (error) {
      setApp(null);
      setMessaggio('Il collegamento degli agenti non è ancora acceso in Supabase (Authentication → OAuth Server).');
      return;
    }
    setMessaggio('');
    setApp((data ?? []).map((g) => ({ id: g.client.id, nome: g.client.name || 'App senza nome', dal: g.granted_at })));
  }

  useEffect(() => {
    setIndirizzo(`${window.location.origin}/mcp`);
    carica();
  }, []);

  async function copia() {
    try {
      await navigator.clipboard.writeText(indirizzo);
      setCopiato(true);
      setTimeout(() => setCopiato(false), 2000);
    } catch {
      setMessaggio('Copia non riuscita: seleziona l\'indirizzo a mano.');
    }
  }

  async function scollega(a: Collegata) {
    if (!window.confirm(`Scollegare ${a.nome}?`)) return;
    const { error } = await createClient().auth.oauth.revokeGrant({ clientId: a.id });
    if (error) setMessaggio('Non sono riuscito a scollegarla: riprova.');
    else await carica();
  }

  return (
    <div className="bg-bg-surface border border-border rounded-lg p-5 mb-6">
      <h2 className="font-display text-lg font-semibold tracking-tight flex items-center gap-2">
        <Bot className="h-5 w-5 text-accent" />
        Agenti AI
      </h2>
      <p className="text-xs text-text-muted mt-1">
        Collega Claude, ChatGPT o Gemini e fai il lavoro di segreteria parlando: richieste,
        prenotazioni, uscite, messaggi. Ogni modifica passa prima da un&apos;anteprima. Incassi,
        pacchetti e rinnovi restano da fare qui.
      </p>

      <div className="flex gap-2 mt-4">
        <code className="flex-1 min-w-0 truncate px-3 py-2 rounded bg-bg-elevated border border-border text-sm select-all">
          {indirizzo}
        </code>
        <Button size="sm" variant="secondary" onClick={copia} aria-label="Copia indirizzo">
          {copiato ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
        </Button>
      </div>

      <ul className="text-sm text-text-muted mt-4 space-y-2">
        <li><strong className="text-text">Claude</strong>: Impostazioni → Connettori → aggiungi connettore personalizzato, incolla l&apos;indirizzo.</li>
        <li><strong className="text-text">ChatGPT</strong>: dal sito, impostazioni dei connettori, nuovo server MCP con accesso OAuth. Dipende dal piano.</li>
        <li><strong className="text-text">Gemini</strong>: con Gemini CLI. Nell&apos;app Gemini per ora Google lo permette solo negli Stati Uniti.</li>
      </ul>
      <p className="text-xs text-text-muted mt-2">
        Si apre il gestionale: entri con il tuo account e premi Consenti.
      </p>

      {messaggio && <p className="text-sm text-amber-400 mt-3">{messaggio}</p>}
      {app && (
        <div className="mt-4 pt-4 border-t border-border">
          <h3 className="text-sm font-medium">Collegate al tuo account</h3>
          {app.length === 0 && <p className="text-sm text-text-muted mt-1">Nessuna app collegata.</p>}
          {app.map((a) => (
            <div key={a.id} className="flex items-center justify-between gap-3 mt-2 text-sm">
              <span>{a.nome} <span className="text-text-muted">dal {new Date(a.dal).toLocaleDateString('it-IT')}</span></span>
              <Button size="sm" variant="secondary" onClick={() => scollega(a)}>Scollega</Button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
