'use client';

import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, BookUser, Check, Copy, ExternalLink, Loader2, MessageCircle } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Textarea } from '@/components/ui/Textarea';
import { Modal } from '@/components/Modal';
import { buildWhatsappLink, linkAppWhatsapp } from '@/lib/whatsapp';
import { cn } from '@/lib/utils';
import { oraRitrovo, PREFISSO_BARCA, testoAvviso, type SessioneAvviso } from '@/lib/avviso';

// L'avviso ai soci in tre passi: segna in rubrica chi esce, copia il testo,
// poi in WhatsApp una lista broadcast cercando la parola del prefisso.
// WhatsApp non si puo' riempire da fuori: l'ultimo passo resta a mano.

interface Esito { inBarca: number; creati: number; doppi: string[]; fuori: string[] }

const LUOGO = 'Porto San Nicolò';

export default function AvvisoModal({ date, sessioneId, onClose }: {
  date: string;
  /** Aperta da una sessione: parte con solo quella scelta */
  sessioneId: string | null;
  onClose: () => void;
}) {
  const [sessioni, setSessioni] = useState<SessioneAvviso[] | null>(null);
  const [configurata, setConfigurata] = useState(true);
  const [scelte, setScelte] = useState<Set<string>>(new Set());
  const [ritrovi, setRitrovi] = useState<Record<string, string>>({});
  const [luogo, setLuogo] = useState(LUOGO);
  const [note, setNote] = useState('');
  const [conNomi, setConNomi] = useState(false);
  const [aMano, setAMano] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [esito, setEsito] = useState<Esito | null>(null);
  const [errore, setErrore] = useState<string | null>(null);
  const [copiato, setCopiato] = useState(false);
  const [aperte, setAperte] = useState<Set<string>>(new Set());

  useEffect(() => {
    let vivo = true;
    fetch(`/api/rubrica/avviso?date=${date}`)
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error);
        return j as { configurata: boolean; sessioni: SessioneAvviso[] };
      })
      .then((j) => {
        if (!vivo) return;
        setConfigurata(j.configurata);
        setSessioni(j.sessioni);
        setScelte(new Set(j.sessioni.filter((s) => !sessioneId || s.id === sessioneId).map((s) => s.id)));
        setRitrovi(Object.fromEntries(j.sessioni.map((s) => [s.id, oraRitrovo(s.partenza)])));
      })
      .catch((e) => { if (vivo) { setSessioni([]); setErrore(e.message || 'Non riesco a leggere il planning'); } });
    return () => { vivo = false; };
  }, [date, sessioneId]);

  const attive = useMemo(() => (sessioni ?? []).filter((s) => scelte.has(s.id)), [sessioni, scelte]);
  const persone = useMemo(
    () => [...new Map(attive.flatMap((s) => s.persone).map((p) => [p.member_id, p])).values()],
    [attive]
  );
  const senzaNumero = persone.filter((p) => !p.telefono);
  const testo = aMano ?? testoAvviso({
    giorno: date, luogo, note, conNomi,
    sessioni: attive.map((s) => ({ nome: s.nome, ritrovo: ritrovi[s.id] ?? '', persone: s.persone })),
  });

  // Se cambia chi deve ricevere, i segni in rubrica non valgono piu'
  function scegli(id: string) {
    setScelte((prima) => {
      const n = new Set(prima);
      if (n.has(id)) n.delete(id); else n.add(id);
      return n;
    });
    setEsito(null);
    setAMano(null);
  }
  const cambia = <T,>(fai: (v: T) => void) => (v: T) => { fai(v); setAMano(null); };

  async function prepara() {
    setBusy(true);
    setErrore(null);
    setEsito(null);
    try {
      const r = await fetch('/api/rubrica/avviso', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date, sessioni: [...scelte] }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      setEsito(j);
    } catch (e) {
      setErrore(e instanceof Error && e.message ? e.message : 'Non ha funzionato: riprova');
    } finally {
      setBusy(false);
    }
  }

  async function copia() {
    try {
      await navigator.clipboard.writeText(testo);
      setCopiato(true);
      setTimeout(() => setCopiato(false), 2500);
    } catch {
      setErrore('Copia non riuscita: tieni premuto sul testo e copialo a mano.');
    }
  }

  const giornoIt = new Date(`${date}T12:00:00`).toLocaleDateString('it-IT', {
    weekday: 'long', day: 'numeric', month: 'long',
  });

  return (
    <Modal open onClose={onClose} title="Prepara avviso WhatsApp" description={giornoIt} size="lg">
      {sessioni === null ? (
        <Loader2 className="h-6 w-6 animate-spin mx-auto my-8 text-text-muted" />
      ) : sessioni.length === 0 ? (
        <p className="text-sm text-text-muted">{errore ?? 'Nessuno in programma in questo giorno.'}</p>
      ) : (
        <div className="space-y-6">
          <section className="space-y-2">
            <h3 className="text-sm font-medium">Chi avvisare</h3>
            {sessioni.map((s) => (
              <div key={s.id} className={cn(
                'flex items-center gap-3 rounded border p-3',
                scelte.has(s.id) ? 'border-accent/40 bg-accent/5' : 'border-border'
              )}>
                <label className="flex items-center gap-3 min-w-0 flex-1 cursor-pointer">
                  <input type="checkbox" checked={scelte.has(s.id)} onChange={() => scegli(s.id)} className="h-5 w-5 accent-current text-accent" />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium truncate">{s.nome}</span>
                    <span className="block text-xs text-text-muted">
                      {s.persone.length} {s.persone.length === 1 ? 'persona' : 'persone'}
                    </span>
                  </span>
                </label>
                <label className="text-xs text-text-muted flex items-center gap-2 shrink-0">
                  Ritrovo
                  <input
                    type="time"
                    value={ritrovi[s.id] ?? ''}
                    onChange={(e) => cambia(setRitrovi)({ ...ritrovi, [s.id]: e.target.value })}
                    className="rounded border border-border bg-bg-input px-2 py-1.5 text-sm text-text"
                  />
                </label>
              </div>
            ))}
          </section>

          <section className="space-y-3">
            <h3 className="text-sm font-medium">Messaggio</h3>
            <Input label="Dove" value={luogo} onChange={(e) => cambia(setLuogo)(e.target.value)} />
            <Input label="Aggiungi una nota" placeholder="es. muta pesante, vento forte" value={note} onChange={(e) => cambia(setNote)(e.target.value)} />
            <label className="flex items-center gap-3 text-sm cursor-pointer">
              <input type="checkbox" checked={conNomi} onChange={(e) => cambia(setConNomi)(e.target.checked)} className="h-5 w-5" />
              Scrivi i nomi di chi esce (li vedono tutti)
            </label>
            <Textarea label="Testo da inviare" rows={9} value={testo} onChange={(e) => setAMano(e.target.value)} />
          </section>

          {!configurata ? (
            <div className="p-3 rounded border border-amber-500/30 bg-amber-500/5 text-sm text-amber-400">
              La rubrica Google non è ancora collegata (Configurazione → Rubrica soci). Il testo puoi già copiarlo.
            </div>
          ) : (
            <Button onClick={prepara} disabled={busy || persone.length === 0} className="w-full">
              {busy ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <BookUser className="h-4 w-4 mr-2" />}
              {busy ? 'Aggiorno la rubrica…' : `1. Segna in rubrica (${persone.length})`}
            </Button>
          )}
          {errore && <p className="text-sm text-red-400" role="alert">{errore}</p>}
          {esito && (
            <div className="p-3 rounded border border-emerald-500/30 bg-emerald-500/5 text-sm space-y-1" role="status">
              <p className="text-emerald-400 font-medium">
                {esito.inBarca} {esito.inBarca === 1 ? 'contatto segnato' : 'contatti segnati'} con {PREFISSO_BARCA}
              </p>
              <p className="text-text-muted">Prima di cercarli, aspetta che i nomi arrivino al telefono.</p>
              {esito.fuori.length > 0 && (
                <p className="text-amber-400">Non sono in rubrica, avvisali a parte: {esito.fuori.join(', ')}</p>
              )}
              {esito.doppi.length > 0 && (
                <p className="text-amber-400">
                  Contatti doppi nell&apos;account Google, da eliminare: {esito.doppi.join(', ')}
                </p>
              )}
            </div>
          )}

          <Button variant="secondary" onClick={copia} disabled={attive.length === 0} className="w-full">
            {copiato ? <Check className="h-4 w-4 mr-2" /> : <Copy className="h-4 w-4 mr-2" />}
            {copiato ? 'Copiato' : `${configurata ? '2. ' : ''}Copia il testo`}
          </Button>

          <Button
            variant="secondary"
            onClick={() => { window.location.href = linkAppWhatsapp(navigator.userAgent); }}
            className="w-full"
          >
            <MessageCircle className="h-4 w-4 mr-2" />
            {configurata ? '3. ' : ''}Apri WhatsApp
          </Button>
          {/* Provvisorio: serve a capire quale comando apre WhatsApp su Android */}
          <a href="/prova-whatsapp.html" className="block text-center text-sm text-accent underline">
            Non si apre? Prova gli altri tasti
          </a>

          <p className="text-sm text-text-muted">
            In WhatsApp apri <strong className="text-text">Liste broadcast</strong>, crea una
            lista nuova, cerca <strong className="text-text">{PREFISSO_BARCA}</strong>, seleziona tutti, incolla e invia.
            Riceve solo chi ha salvato il tuo numero.
          </p>

          {senzaNumero.length > 0 && !esito && (
            <p className="text-sm text-amber-400 flex gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              Senza numero valido: {senzaNumero.map((p) => p.nome).join(', ')}
            </p>
          )}

          <details className="border-t border-border pt-4">
            <summary className="text-sm text-text-muted cursor-pointer">Oppure scrivi a uno alla volta</summary>
            <div className="space-y-1.5 mt-3">
              {persone.filter((p) => p.telefono).map((p) => (
                <a
                  key={p.member_id}
                  href={buildWhatsappLink(`+${p.telefono}`, testo) ?? undefined}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setAperte((x) => new Set(x).add(p.member_id))}
                  className="flex items-center justify-between gap-3 p-2.5 rounded border border-border text-sm hover:bg-bg-elevated"
                >
                  <span className="truncate">{p.nome}</span>
                  <span className="flex items-center gap-1 text-xs text-text-muted shrink-0">
                    {aperte.has(p.member_id) ? <Check className="h-3.5 w-3.5" /> : <ExternalLink className="h-3.5 w-3.5" />}
                    {aperte.has(p.member_id) ? 'Riapri' : 'Apri chat'}
                  </span>
                </a>
              ))}
            </div>
          </details>
        </div>
      )}
    </Modal>
  );
}
