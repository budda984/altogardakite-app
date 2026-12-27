import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import type { AuthState } from '@/lib/auth';

/** Errore da mostrare cosi' com'e' a chi usa l'agente. */
export class ErroreAgente extends Error {}

export interface Contesto {
  supabase: SupabaseClient;
  auth: AuthState;
  base: string;
}

export type Argomenti = Record<string, unknown>;

interface Comune {
  nome: string;
  titolo: string;
  descrizione: string;
  campi: Record<string, unknown>;
  obbligatori?: string[];
}

export interface Lettura extends Comune {
  leggi: (c: Contesto, a: Argomenti) => Promise<unknown>;
}

/** Quello che succederebbe, senza scrivere niente. */
export interface Anteprima {
  /** Frase chiara per la persona. */
  azione: string;
  dettagli?: unknown;
  avvisi?: string[];
  /** Dati non mostrati che, se cambiano, fanno scadere il codice. */
  stato?: unknown;
  /** L'esecuzione, con i dati gia' controllati. */
  esegui: () => Promise<unknown>;
}

export interface Modifica extends Comune {
  toglie?: boolean;
  /** Scrive a delle persone (notifica nel portale). */
  versoFuori?: boolean;
  prepara: (c: Contesto, a: Argomenti) => Promise<Anteprima>;
}

export type Strumento = Lettura | Modifica;
export const eModifica = (s: Strumento): s is Modifica => 'prepara' in s;

const CAMPI_CONFERMA = {
  conferma: {
    type: 'boolean',
    description: "true SOLO dopo che la persona ha visto l'anteprima e ha detto si'. Senza, non cambia nulla.",
  },
  codice_anteprima: {
    type: 'string',
    description: "Il codice_anteprima ricevuto con l'anteprima: va rimandato insieme a conferma: true",
  },
};

export function schemaDi(s: Strumento) {
  return {
    type: 'object',
    additionalProperties: false,
    properties: eModifica(s) ? { ...s.campi, ...CAMPI_CONFERMA } : s.campi,
    ...(s.obbligatori?.length ? { required: s.obbligatori } : {}),
  };
}

/**
 * Chi scrive lo fa in due passi. Il codice e' l'impronta di chi, cosa e stato
 * attuale: se nel frattempo qualcosa cambia, la conferma non vale piu' e si
 * torna all'anteprima. Cosi' il si' della persona vale solo per quello che ha
 * visto davvero.
 */
export async function usa(s: Strumento, c: Contesto, a: Argomenti): Promise<unknown> {
  if (!eModifica(s)) return s.leggi(c, a);

  const { conferma, codice_anteprima, ...dati } = a;
  const { esegui, stato, ...mostra } = await s.prepara(c, dati);
  const codice = createHash('sha256')
    .update(JSON.stringify([c.auth.userId, s.nome, dati, mostra, stato ?? null]))
    .digest('hex')
    .slice(0, 12);

  if (conferma !== true) {
    return {
      anteprima: true,
      niente_e_cambiato: true,
      ...mostra,
      codice_anteprima: codice,
      prossimo_passo:
        "Mostra alla persona azione, dettagli e avvisi. Solo se dice si', richiama con gli stessi dati, conferma: true e questo codice_anteprima.",
    };
  }
  if (codice_anteprima !== codice) {
    throw new ErroreAgente(
      codice_anteprima
        ? "Niente e' stato cambiato: dall'anteprima qualcosa e' diverso. Rifai l'anteprima e chiedi di nuovo conferma."
        : "Niente e' stato cambiato: prima serve l'anteprima (senza conferma), poi la conferma con il suo codice_anteprima."
    );
  }
  return { fatto: true, azione: mostra.azione, risultato: await esegui() };
}

type Gestore<P> = (r: NextRequest, x: { params: Promise<P> }) => Promise<Response>;

/** Chiama una API del gestionale come farebbe un tasto dell'interfaccia. */
export async function chiama<P extends Record<string, string>>(
  gestore: Gestore<P> | ((r: NextRequest) => Promise<Response>),
  corpo: unknown,
  params: P = {} as P
): Promise<Record<string, unknown>> {
  const richiesta = new NextRequest('http://interno/agente', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(corpo ?? {}),
  });
  const r = await (gestore as Gestore<P>)(richiesta, { params: Promise.resolve(params) });
  const esito = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  if (!r.ok) throw new ErroreAgente(String(esito.error || esito.messaggio || 'Il gestionale ha rifiutato la modifica.'));
  return esito;
}

export function dati<T>(r: { data: unknown; error: { message: string } | null }): T {
  if (r.error) throw new Error(r.error.message);
  return (r.data ?? []) as T;
}

// ---------------------------------------------------------------------------
// Controllo degli argomenti
// ---------------------------------------------------------------------------
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const eId = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);

export function id(v: unknown, campo: string): string {
  if (!eId(v)) throw new ErroreAgente(`${campo}: serve l'id (uuid) dato dagli altri strumenti`);
  return v.toLowerCase();
}

export function elencoId(v: unknown, campo: string, massimo = 30): string[] {
  if (!Array.isArray(v) || !v.length) throw new ErroreAgente(`${campo}: serve almeno un id`);
  if (v.length > massimo) throw new ErroreAgente(`${campo}: al massimo ${massimo} per volta`);
  return [...new Set(v.map((x) => id(x, campo)))];
}

export function data(v: unknown, campo: string, predefinita?: string): string {
  if ((v === undefined || v === null || v === '') && predefinita) return predefinita;
  const ok =
    typeof v === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(v) &&
    !Number.isNaN(Date.parse(`${v}T12:00:00Z`)) &&
    new Date(`${v}T12:00:00Z`).toISOString().slice(0, 10) === v;
  if (!ok) throw new ErroreAgente(`${campo}: serve una data AAAA-MM-GG`);
  return v as string;
}

export function ora(v: unknown, campo: string): string | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  if (typeof v !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) {
    throw new ErroreAgente(`${campo}: serve un orario HH:MM`);
  }
  return v;
}

export function testo(v: unknown, campo: string, massimo: number, obbligatorio = false): string {
  const t = typeof v === 'string' ? v.trim() : '';
  if (obbligatorio && !t) throw new ErroreAgente(`${campo}: manca il testo`);
  if (t.length > massimo) throw new ErroreAgente(`${campo}: al massimo ${massimo} caratteri`);
  return t;
}

export function scelta<T extends string>(v: unknown, campo: string, valori: readonly T[], predefinita?: T): T {
  if ((v === undefined || v === null || v === '') && predefinita) return predefinita;
  if (!valori.includes(v as T)) throw new ErroreAgente(`${campo}: scegli tra ${valori.join(', ')}`);
  return v as T;
}

export const piuGiorni = (g: string, n: number) => {
  const d = new Date(`${g}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

export const giornoIt = (g: string) =>
  new Date(`${g}T12:00:00Z`).toLocaleDateString('it-IT', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  });

export const hhmm = (t: string | null | undefined) => (t ? t.slice(0, 5) : null);
