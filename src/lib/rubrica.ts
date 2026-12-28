import type { SupabaseClient } from '@supabase/supabase-js';
import { normalizePhone } from '@/lib/whatsapp';
import { PREFISSO_BARCA, type SessioneAvviso } from '@/lib/avviso';

// La rubrica Google del circolo (google/rubrica.gs). Il gestionale manda
// sempre l'elenco completo dei soci; cosa cambiare lo decide lo script.
//
// Variabili su Vercel:
//   RUBRICA_SCRIPT_URL  indirizzo dell'app web dello script
//   CRON_SECRET         parola segreta, la stessa dello script (Vercel la usa
//                       anche per firmare la chiamata serale a /api/rubrica/cron)

export interface SocioRubrica {
  id: string;
  first_name: string;
  last_name: string;
  phone: string | null;
  is_minor: boolean | null;
  parent_phone: string | null;
}

interface Contatto { telefono: string; nome: string; barca: boolean }

export interface EsitoRubrica {
  totale: number; creati: number; aggiornati: number; eliminati: number; inBarca: number; doppi: string[];
}
export interface StatoRubrica { totale: number; inBarca: number; giorno: string | null }

export class ErroreRubrica extends Error {}

const CAMPI = 'id, first_name, last_name, phone, is_minor, parent_phone';
const nomeDi = (m: { first_name: string; last_name: string }) =>
  `${m.first_name} ${m.last_name}`.replace(/\s+/g, ' ').trim();

/** Il numero del socio; per un minore senza numero, quello del genitore. */
export function numeroDi(m: Pick<SocioRubrica, 'phone' | 'is_minor' | 'parent_phone'>): string | null {
  return normalizePhone(m.phone) ?? (m.is_minor ? normalizePhone(m.parent_phone) : null);
}

/** Un contatto per numero: chi condivide il telefono finisce nello stesso. */
export function contattiDaSoci(soci: SocioRubrica[], inBarca: Set<string> = new Set()) {
  const perNumero = new Map<string, Contatto>();
  const senzaNumero: string[] = [];
  for (const m of soci) {
    const telefono = numeroDi(m);
    if (!telefono) { senzaNumero.push(nomeDi(m)); continue; }
    const c = perNumero.get(telefono);
    if (!c) perNumero.set(telefono, { telefono, nome: nomeDi(m), barca: inBarca.has(m.id) });
    else {
      c.nome += ` e ${nomeDi(m)}`;
      c.barca ||= inBarca.has(m.id);
    }
  }
  return { contatti: [...perNumero.values()], senzaNumero };
}

export async function sociAttivi(supabase: SupabaseClient): Promise<SocioRubrica[]> {
  const tutti: SocioRubrica[] = [];
  // Supabase restituisce al massimo 1000 righe per volta
  for (;;) {
    const { data, error } = await supabase
      .from('members').select(CAMPI).eq('active', true)
      .order('id').range(tutti.length, tutti.length + 999);
    if (error) throw new ErroreRubrica(`Non riesco a leggere i soci: ${error.message}`);
    tutti.push(...((data ?? []) as SocioRubrica[]));
    if (!data || data.length < 1000) return tutti;
  }
}

/** Chi esce quel giorno: prenotazioni accettate + chi e' gia' in un'uscita. */
export async function sessioniDelGiorno(supabase: SupabaseClient, giorno: string): Promise<SessioneAvviso[]> {
  const [pren, usc, tmpl] = await Promise.all([
    supabase.from('bookings_with_member')
      .select('member_id, session_template_id, is_waitlist, source, accepted_at, refused_at')
      .eq('booking_date', giorno).eq('status', 'pending'),
    supabase.from('outings')
      .select('session_template_id, outing_participants(member_id)')
      .eq('outing_date', giorno).neq('status', 'annullata'),
    supabase.from('session_templates').select('id, name, default_departure_time').order('sort_order'),
  ]);
  const errore = pren.error || usc.error || tmpl.error;
  if (errore) throw new ErroreRubrica(`Non riesco a leggere il planning: ${errore.message}`);

  const chi = new Map<string, Set<string>>();
  const metti = (sessione: string | null, socio: string) => {
    const k = sessione ?? 'altro';
    if (!chi.has(k)) chi.set(k, new Set());
    chi.get(k)!.add(socio);
  };
  for (const b of pren.data ?? []) {
    const daApprovare = b.source === 'portale' && !b.accepted_at;
    if (!b.is_waitlist && !b.refused_at && !daApprovare) metti(b.session_template_id, b.member_id);
  }
  for (const o of usc.data ?? []) {
    for (const p of (o.outing_participants ?? []) as { member_id: string }[]) metti(o.session_template_id, p.member_id);
  }
  const ids = [...new Set([...chi.values()].flatMap((s) => [...s]))];
  if (ids.length === 0) return [];

  const { data, error } = await supabase.from('members').select(CAMPI).in('id', ids);
  if (error) throw new ErroreRubrica(`Non riesco a leggere i soci: ${error.message}`);
  const soci = new Map(((data ?? []) as SocioRubrica[]).map((m) => [m.id, m]));

  const vedi = (id: string, nome: string, partenza: string | null): SessioneAvviso => ({
    id, nome, partenza,
    persone: [...(chi.get(id) ?? [])]
      .flatMap((m) => soci.get(m) ?? [])
      .map((m) => ({ member_id: m.id, nome: nomeDi(m), telefono: numeroDi(m) }))
      .sort((a, b) => a.nome.localeCompare(b.nome, 'it')),
  });
  return [
    ...(tmpl.data ?? []).map((t) => vedi(t.id, t.name, t.default_departure_time)),
    vedi('altro', 'Altre uscite', null),
  ].filter((s) => s.persone.length > 0);
}

export const rubricaConfigurata = () => !!process.env.RUBRICA_SCRIPT_URL && !!process.env.CRON_SECRET;

async function chiama<T>(corpo: Record<string, unknown>): Promise<T> {
  if (!rubricaConfigurata()) throw new ErroreRubrica('La rubrica Google non è ancora collegata');
  let testo: string;
  try {
    // Apps Script risponde con un rinvio a un altro indirizzo: fetch lo segue da solo
    const r = await fetch(process.env.RUBRICA_SCRIPT_URL!, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...corpo, prefisso: PREFISSO_BARCA, segreto: process.env.CRON_SECRET }),
      signal: AbortSignal.timeout(50000),
    });
    testo = await r.text();
  } catch {
    throw new ErroreRubrica('Google non risponde: riprova tra un minuto');
  }
  let j: { ok?: boolean; errore?: string };
  try { j = JSON.parse(testo); } catch {
    // Pagina HTML di Google: indirizzo sbagliato o app web non aperta a "Chiunque"
    throw new ErroreRubrica('Lo script Google non risponde come dovrebbe: controlla indirizzo e deployment');
  }
  if (!j.ok) throw new ErroreRubrica(j.errore || 'Lo script Google ha dato un errore');
  return j as T;
}

export const statoRubrica = () => chiama<StatoRubrica>({ azione: 'stato' });

export function sincronizzaRubrica(
  contatti: Contatto[],
  /** giorno: rifa' i segni. mantieniDa: li lascia se preparati da quella data in poi. */
  quando: { giorno: string } | { mantieniDa: string },
) {
  return chiama<EsitoRubrica>({ azione: 'sincronizza', contatti, ...quando });
}
