'use client';

import { useEffect, useMemo, useState } from 'react';
import { Gamepad2, Loader2, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { cn } from '@/lib/utils';
import { EXTRA, FRASE_MAX, MOMENTI, PUNTI_MAX, type Frase, type SocioGioco } from '@/lib/gioco';

const TROVATI_MAX = 8;
const semplice = (s: string) =>
  s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

async function chiama(metodo: string, corpo?: unknown, coda = '') {
  let r: Response;
  try {
    r = await fetch(`/api/gioco${coda}`, {
      method: metodo,
      ...(corpo !== undefined && {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(corpo),
      }),
    });
  } catch {
    throw new Error('Connessione assente: la modifica non è stata salvata.');
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Non riuscito.');
  return j;
}

export default function GiocoPage() {
  const [soci, setSoci] = useState<SocioGioco[] | null>(null);
  const [frasi, setFrasi] = useState<Frase[]>([]);
  const [puntiPronti, setPuntiPronti] = useState(false);
  const [cerca, setCerca] = useState('');
  const [errore, setErrore] = useState<string | null>(null);
  const [salvo, setSalvo] = useState<string | null>(null);

  useEffect(() => {
    chiama('GET')
      .then((j) => { setSoci(j.soci); setFrasi(j.frasi); setPuntiPronti(j.puntiPronti); })
      .catch((e) => setErrore(e.message));
  }, []);

  const trovati = useMemo(() => {
    const q = semplice(cerca.trim().replace(/^#/, ''));
    if (!q || !soci) return [];
    if (/^\d+$/.test(q)) return soci.filter((s) => String(s.tessera) === String(Number(q)));
    const parole = q.split(/\s+/);
    return soci.filter((s) => { const n = semplice(s.nome); return parole.every((p) => n.includes(p)); });
  }, [cerca, soci]);
  const conExtra = (soci || []).filter((s) => s.extra.length > 0 || s.punti > 0);

  async function prova(id: string, fai: () => Promise<void>) {
    setSalvo(id);
    setErrore(null);
    try {
      await fai();
      return true;
    } catch (e) {
      setErrore(e instanceof Error ? e.message : 'Non riuscito.');
      return false;
    } finally {
      setSalvo(null);
    }
  }

  const cambiaExtra = (s: SocioGioco, k: string) =>
    prova(s.id, async () => {
      const extra = s.extra.includes(k) ? s.extra.filter((x) => x !== k) : [...s.extra, k];
      const j = await chiama('PUT', { member_id: s.id, extra });
      setSoci((l) => l && l.map((x) => (x.id === s.id ? { ...x, extra: j.extra } : x)));
    });

  const daiPunti = (s: SocioGioco, n: number) =>
    prova(s.id, async () => {
      const j = await chiama('PUT', { member_id: s.id, punti: n });
      setSoci((l) => l && l.map((x) => (x.id === s.id ? { ...x, punti: j.punti } : x)));
    });

  const aggiungi = (momento: string, testo: string) =>
    prova(`nuova-${momento}`, async () => {
      const j = await chiama('POST', { momento, testo });
      setFrasi((l) => [...l, j.frase]);
    });
  const cambiaFrase = (id: number, cambi: Partial<Frase>) =>
    prova(`frase-${id}`, async () => {
      const j = await chiama('PATCH', { id, ...cambi });
      setFrasi((l) => l.map((f) => (f.id === id ? j.frase : f)));
    });
  const elimina = (f: Frase) => {
    if (!confirm(`Eliminare «${f.testo}»?`)) return;
    prova(`frase-${f.id}`, async () => {
      await chiama('DELETE', undefined, `?id=${f.id}`);
      setFrasi((l) => l.filter((x) => x.id !== f.id));
    });
  };

  const scheda = (s: SocioGioco) => (
    <li key={s.id} className="border border-border rounded-lg p-4 bg-bg-surface">
      <p className="font-semibold text-text flex items-center gap-2 flex-wrap">
        {s.nome}
        <span className="text-xs font-normal text-text-muted">
          {s.tessera ? `tessera ${s.tessera}` : 'senza tessera'}
          {!s.attivo && ', non attivo'}
        </span>
        {salvo === s.id && <Loader2 className="h-4 w-4 animate-spin text-text-muted" />}
      </p>
      {s.senzaNascita && (
        <p className="text-xs text-text-muted mt-1">
          Manca la data di nascita: nel gioco sente solo le frasi pulite.
        </p>
      )}
      <div className="flex flex-wrap gap-2 mt-3">
        {Object.entries(EXTRA).map(([k, nome]) => {
          const acceso = s.extra.includes(k);
          return (
            <button
              key={k}
              type="button"
              aria-pressed={acceso}
              disabled={salvo !== null}
              onClick={() => cambiaExtra(s, k)}
              className={cn(
                'min-h-[44px] px-3 rounded-md border text-sm transition-colors disabled:opacity-60',
                acceso
                  ? 'bg-accent text-bg border-accent font-medium'
                  : 'border-border text-text-muted hover:text-text hover:border-accent'
              )}
            >
              {nome}
            </button>
          );
        })}
      </div>
      {puntiPronti && <Punti s={s} occupato={salvo !== null} dai={(n) => daiPunti(s, n)} />}
    </li>
  );

  return (
    <div className="p-4 lg:p-8 max-w-3xl pb-24 lg:pb-10">
      <div className="mb-6">
        <h1 className="font-display text-3xl font-bold tracking-tight flex items-center gap-3">
          <Gamepad2 className="h-7 w-7 text-accent" />
          Gioco
        </h1>
        <p className="text-sm text-text-muted mt-1">
          Extra e punti dei soci, frasi dell&apos;istruttore. Chi sta giocando vede le modifiche
          quando riapre il gioco.
        </p>
      </div>

      {errore && (
        <div role="alert" className="p-3 rounded border border-red-500/30 bg-red-500/5 text-sm text-red-400 mb-4">
          {errore}
        </div>
      )}

      {!soci ? (
        !errore && (
          <div className="flex justify-center py-12 text-text-muted">
            <Loader2 className="h-6 w-6 animate-spin" />
          </div>
        )
      ) : (
        <>
          <section className="mb-10">
            <h2 className="font-display text-lg font-semibold tracking-tight mb-3">Extra e punti dei soci</h2>
            <Input
              type="search"
              value={cerca}
              onChange={(e) => setCerca(e.target.value)}
              placeholder="Cerca per nome o numero di tessera"
              aria-label="Cerca un socio"
            />
            {cerca.trim() ? (
              <>
                <ul className="space-y-3 mt-4">{trovati.slice(0, TROVATI_MAX).map(scheda)}</ul>
                {trovati.length === 0 && (
                  <p className="text-sm text-text-muted mt-4">Nessun socio trovato.</p>
                )}
                {trovati.length > TROVATI_MAX && (
                  <p className="text-sm text-text-muted mt-3">
                    Altri {trovati.length - TROVATI_MAX}: scrivi il nome completo.
                  </p>
                )}
              </>
            ) : conExtra.length > 0 ? (
              <ul className="space-y-3 mt-4">{conExtra.map(scheda)}</ul>
            ) : (
              <p className="text-sm text-text-muted mt-4">
                Nessun socio ha extra o punti. Cercane uno per assegnarli.
              </p>
            )}
          </section>

          <section>
            <h2 className="font-display text-lg font-semibold tracking-tight">Frasi per maggiorenni</h2>
            <p className="text-sm text-text-muted mt-1 mb-4">
              Le sente solo chi entra con la tessera e ha 18 anni secondo l&apos;anagrafica.
            </p>
            <div className="space-y-4">
              {Object.entries(MOMENTI).map(([k, m]) => (
                <Momento
                  key={k}
                  nome={m.nome}
                  quando={m.quando}
                  frasi={frasi.filter((f) => f.momento === k)}
                  occupato={salvo !== null}
                  aggiungi={(t) => aggiungi(k, t)}
                  cambia={cambiaFrase}
                  elimina={elimina}
                />
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  );
}

function Punti({ s, occupato, dai }: {
  s: SocioGioco;
  occupato: boolean;
  dai: (n: number) => Promise<boolean>;
}) {
  const [quanti, setQuanti] = useState('');
  const n = Number(quanti);
  const valido = Number.isInteger(n) && n >= 1 && n <= PUNTI_MAX;
  const manda = async (v: number) => {
    if (valido && (await dai(v))) setQuanti('');
  };

  return (
    <form
      className="flex flex-wrap items-center gap-2 mt-4 pt-4 border-t border-border"
      onSubmit={(e) => {
        e.preventDefault();
        manda(n);
      }}
    >
      <p className="text-sm text-text-muted mr-auto">
        Punti dal circolo: <span className="font-semibold text-text tabular-nums">{s.punti}</span>
      </p>
      <div className="w-24">
        <Input
          type="number"
          inputMode="numeric"
          min={1}
          max={PUNTI_MAX}
          step={1}
          value={quanti}
          onChange={(e) => setQuanti(e.target.value)}
          placeholder="Quanti"
          aria-label={`Punti per ${s.nome}`}
        />
      </div>
      <Button type="submit" className="min-h-[44px]" disabled={occupato || !valido}>
        Aggiungi
      </Button>
      <Button
        type="button"
        variant="secondary"
        className="min-h-[44px]"
        disabled={occupato || !valido || n > s.punti}
        onClick={() => manda(-n)}
      >
        Togli
      </Button>
    </form>
  );
}

function Momento({ nome, quando, frasi, occupato, aggiungi, cambia, elimina }: {
  nome: string;
  quando: string;
  frasi: Frase[];
  occupato: boolean;
  aggiungi: (testo: string) => Promise<boolean>;
  cambia: (id: number, cambi: Partial<Frase>) => Promise<boolean>;
  elimina: (f: Frase) => void;
}) {
  const [nuova, setNuova] = useState('');

  return (
    <div className="border border-border rounded-lg p-4 bg-bg-surface">
      <h3 className="font-semibold text-text">{nome}</h3>
      <p className="text-xs text-text-muted mt-0.5">{quando}</p>
      <ul className="space-y-2 mt-3">
        {frasi.map((f) => (
          <RigaFrase key={`${f.id}-${f.testo}`} f={f} occupato={occupato} cambia={cambia} elimina={elimina} />
        ))}
      </ul>
      <form
        className="flex gap-2 mt-3"
        onSubmit={async (e) => {
          e.preventDefault();
          if (nuova.trim() && (await aggiungi(nuova))) setNuova('');
        }}
      >
        <div className="flex-1">
          <Input
            value={nuova}
            maxLength={FRASE_MAX}
            onChange={(e) => setNuova(e.target.value)}
            placeholder="Nuova frase"
            aria-label={`Nuova frase: ${nome}`}
          />
        </div>
        <Button type="submit" variant="secondary" disabled={occupato || !nuova.trim()}>
          <Plus className="h-4 w-4" /> Aggiungi
        </Button>
      </form>
    </div>
  );
}

function RigaFrase({ f, occupato, cambia, elimina }: {
  f: Frase;
  occupato: boolean;
  cambia: (id: number, cambi: Partial<Frase>) => Promise<boolean>;
  elimina: (f: Frase) => void;
}) {
  const [testo, setTesto] = useState(f.testo);
  const diverso = testo.trim() !== f.testo && testo.trim() !== '';

  return (
    <li className="bg-bg-elevated border border-border rounded-md p-3">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (diverso) cambia(f.id, { testo });
        }}
      >
        <Input
          value={testo}
          maxLength={FRASE_MAX}
          onChange={(e) => setTesto(e.target.value)}
          aria-label="Testo della frase"
          className={cn(!f.attiva && 'opacity-60')}
        />
        <div className="flex items-center gap-4 mt-2 min-h-[36px]">
          <label className="flex items-center gap-2 text-sm text-text-muted cursor-pointer py-2">
            <input
              type="checkbox"
              checked={f.attiva}
              disabled={occupato}
              onChange={(e) => cambia(f.id, { attiva: e.target.checked })}
              className="h-4 w-4 accent-accent"
            />
            Attiva
          </label>
          {diverso && (
            <Button type="submit" size="sm" disabled={occupato}>Salva</Button>
          )}
          <button
            type="button"
            onClick={() => elimina(f)}
            disabled={occupato}
            className="ml-auto p-3 -m-1 text-text-dim hover:text-red-400"
            aria-label={`Elimina: ${f.testo}`}
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </form>
    </li>
  );
}
