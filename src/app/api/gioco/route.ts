import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getAuth } from '@/lib/auth';
import { logActivity } from '@/lib/activityLog';
import { EXTRA, FRASE_MAX, MOMENTI, PUNTI_MAX } from '@/lib/gioco';

// Gioco di kite, solo staff: extra e punti dei soci, frasi per maggiorenni.
// GET    -> soci con extra e punti, e tutte le frasi.
// PUT    { member_id, punti: n }              -> aggiunge n punti (li toglie se negativo).
// PUT    { member_id, extra: [...] }          -> extra di un socio.
// POST   { momento, testo }                   -> frase nuova.
// PATCH  { id, testo?, attiva? }              -> modifica o spegne una frase.
// DELETE ?id=                                 -> elimina una frase.
// I permessi veri sono nel database (0051 e 0053): qui si risponde solo in modo chiaro.

const PAGINA = 1000; // Supabase non da' piu' di 1000 righe per volta

type Riga = {
  id: string;
  membership_number: number | null;
  first_name: string;
  last_name: string;
  birth_date: string | null;
  active: boolean;
};

type Staff = NonNullable<Awaited<ReturnType<typeof getAuth>>>;

const nega = () => NextResponse.json({ error: 'Non autorizzato' }, { status: 403 });
const sbagliato = (error: string) => NextResponse.json({ error }, { status: 400 });

function errore(e: { code?: string; message: string }, migration = '0051') {
  // tabella assente o permessi non ancora dati: la migration non e' applicata
  if (e.code && ['42P01', 'PGRST205', 'PGRST202', '42501'].includes(e.code)) {
    return NextResponse.json(
      { error: `Il database non è pronto: va applicata la migration ${migration}.` },
      { status: 503 }
    );
  }
  return NextResponse.json({ error: e.message }, { status: 500 });
}

async function leggiCorpo(request: NextRequest): Promise<Record<string, unknown> | null> {
  try {
    const b = await request.json();
    return b && typeof b === 'object' && !Array.isArray(b) ? b : null;
  } catch {
    return null;
  }
}

export async function GET() {
  const auth = await getAuth();
  if (!auth?.isStaff) return nega();
  const supabase = await createClient();

  const [extra, frasi, punti] = await Promise.all([
    supabase.schema('portale').from('gioco_extra').select('member_id, poteri'),
    supabase.schema('portale').from('gioco_frasi').select('id, momento, testo, attiva').order('id'),
    supabase.schema('portale').rpc('gioco_punti_soci'),
  ]);
  const guasto = extra.error || frasi.error;
  if (guasto) return errore(guasto);
  // senza la 0053 il resto della pagina funziona lo stesso
  const totali = punti.error ? null : ((punti.data || {}) as Record<string, number>);

  const righe: Riga[] = [];
  for (let da = 0; ; da += PAGINA) {
    const { data, error } = await supabase
      .from('members')
      .select('id, membership_number, first_name, last_name, birth_date, active')
      .order('last_name')
      .order('id')
      .range(da, da + PAGINA - 1);
    if (error) return errore(error);
    righe.push(...((data || []) as Riga[]));
    if (!data || data.length < PAGINA) break;
  }

  const suoi = new Map((extra.data || []).map((e) => [e.member_id, e.poteri as string[]]));
  return NextResponse.json({
    // la data di nascita resta sul server: alla pagina basta sapere se manca
    soci: righe.map((m) => ({
      id: m.id,
      tessera: m.membership_number,
      nome: `${m.first_name} ${m.last_name}`.trim(),
      senzaNascita: !m.birth_date,
      attivo: m.active,
      extra: suoi.get(m.id) || [],
      punti: totali?.[m.id] ?? 0,
    })),
    frasi: frasi.data || [],
    puntiPronti: totali !== null,
  });
}

export async function PUT(request: NextRequest) {
  const auth = await getAuth();
  if (!auth?.isStaff) return nega();
  const body = await leggiCorpo(request);
  const member_id = String(body?.member_id || '');
  if (member_id && body?.punti !== undefined) return daiPunti(auth, member_id, body.punti);
  if (!member_id || !Array.isArray(body?.extra)) return sbagliato('Dati mancanti');
  const poteri = [...new Set(body.extra as unknown[])];
  if (poteri.some((p) => typeof p !== 'string' || !Object.hasOwn(EXTRA, p))) {
    return sbagliato('Extra sconosciuto');
  }

  const supabase = await createClient();
  const { error } = await supabase
    .schema('portale')
    .from('gioco_extra')
    .upsert(
      { member_id, poteri, aggiornato_il: new Date().toISOString(), aggiornato_da: auth.userId },
      { onConflict: 'member_id' }
    );
  if (error) return errore(error);

  const { data: socio } = await supabase
    .from('members')
    .select('first_name, last_name')
    .eq('id', member_id)
    .single();
  const nomi = (poteri as string[]).map((p) => EXTRA[p]).join(', ') || 'nessuno';
  await logActivity(
    supabase,
    auth,
    'gioco.extra',
    `Extra del gioco per ${socio ? `${socio.first_name} ${socio.last_name}` : 'un socio'}: ${nomi}`,
    { member_id, extra: poteri }
  );
  return NextResponse.json({ extra: poteri });
}

async function daiPunti(auth: Staff, member_id: string, valore: unknown) {
  const quanti = Number(valore);
  if (!Number.isInteger(quanti) || quanti === 0 || Math.abs(quanti) > PUNTI_MAX) {
    return sbagliato(`Scrivi un numero intero da 1 a ${PUNTI_MAX}.`);
  }
  const supabase = await createClient();
  const { data, error } = await supabase
    .schema('portale')
    .rpc('gioco_dai_punti', { p_socio: member_id, p_quanti: quanti });
  if (error) return errore(error, '0053');
  if (data?.esito === 'sotto_zero') {
    return sbagliato(`Non si può: dal circolo ha avuto ${data.punti} punti.`);
  }
  if (data?.esito !== 'ok') return sbagliato('Socio non trovato');

  const { data: socio } = await supabase
    .from('members')
    .select('first_name, last_name')
    .eq('id', member_id)
    .single();
  await logActivity(
    supabase,
    auth,
    'gioco.punti',
    `Punti del gioco per ${socio ? `${socio.first_name} ${socio.last_name}` : 'un socio'}: ${quanti > 0 ? '+' : ''}${quanti}, totale ${data.punti}`,
    { member_id, quanti, totale: data.punti }
  );
  return NextResponse.json({ punti: data.punti });
}

function testoValido(v: unknown): string | null {
  const t = typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '';
  return t && t.length <= FRASE_MAX ? t : null;
}

export async function POST(request: NextRequest) {
  const auth = await getAuth();
  if (!auth?.isStaff) return nega();
  const body = await leggiCorpo(request);
  const momento = String(body?.momento || '');
  const testo = testoValido(body?.testo);
  if (!Object.hasOwn(MOMENTI, momento)) return sbagliato('Momento sconosciuto');
  if (!testo) return sbagliato(`Scrivi una frase, al massimo ${FRASE_MAX} caratteri.`);

  const supabase = await createClient();
  const { data, error } = await supabase
    .schema('portale')
    .from('gioco_frasi')
    .insert({ momento, testo })
    .select('id, momento, testo, attiva')
    .single();
  if (error) return errore(error);
  return NextResponse.json({ frase: data });
}

export async function PATCH(request: NextRequest) {
  const auth = await getAuth();
  if (!auth?.isStaff) return nega();
  const body = await leggiCorpo(request);
  const id = Number(body?.id);
  if (!Number.isInteger(id) || id < 1) return sbagliato('Frase mancante');
  const cambi: { testo?: string; attiva?: boolean } = {};
  if (body?.testo !== undefined) {
    const testo = testoValido(body.testo);
    if (!testo) return sbagliato(`Scrivi una frase, al massimo ${FRASE_MAX} caratteri.`);
    cambi.testo = testo;
  }
  if (typeof body?.attiva === 'boolean') cambi.attiva = body.attiva;
  if (!Object.keys(cambi).length) return sbagliato('Niente da cambiare');

  const supabase = await createClient();
  const { data, error } = await supabase
    .schema('portale')
    .from('gioco_frasi')
    .update(cambi)
    .eq('id', id)
    .select('id, momento, testo, attiva')
    .single();
  if (error) return errore(error);
  return NextResponse.json({ frase: data });
}

export async function DELETE(request: NextRequest) {
  const auth = await getAuth();
  if (!auth?.isStaff) return nega();
  const id = Number(request.nextUrl.searchParams.get('id'));
  if (!Number.isInteger(id) || id < 1) return sbagliato('Frase mancante');
  const supabase = await createClient();
  const { error } = await supabase.schema('portale').from('gioco_frasi').delete().eq('id', id);
  if (error) return errore(error);
  return NextResponse.json({ ok: true });
}
