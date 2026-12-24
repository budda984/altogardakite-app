import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getAuth } from '@/lib/auth';
import { logActivity } from '@/lib/activityLog';
import { EXTRA, FRASE_MAX, MOMENTI } from '@/lib/gioco';

// Gioco di kite, solo staff: extra dei soci e frasi per maggiorenni.
// GET    -> soci con i loro extra, e tutte le frasi.
// PUT    { member_id, extra: [...] }          -> extra di un socio.
// POST   { momento, testo }                   -> frase nuova.
// PATCH  { id, testo?, attiva? }              -> modifica o spegne una frase.
// DELETE ?id=                                 -> elimina una frase.
// I permessi veri sono nel database (0051): qui si risponde solo in modo chiaro.

const PAGINA = 1000; // Supabase non da' piu' di 1000 righe per volta

type Riga = {
  id: string;
  membership_number: number | null;
  first_name: string;
  last_name: string;
  birth_date: string | null;
  active: boolean;
};

const nega = () => NextResponse.json({ error: 'Non autorizzato' }, { status: 403 });
const sbagliato = (error: string) => NextResponse.json({ error }, { status: 400 });

function errore(e: { code?: string; message: string }) {
  // tabella assente o permessi non ancora dati: la 0051 non e' applicata
  if (e.code && ['42P01', 'PGRST205', '42501'].includes(e.code)) {
    return NextResponse.json(
      { error: 'Il database non è pronto: va applicata la migration 0051.' },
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

  const [extra, frasi] = await Promise.all([
    supabase.schema('portale').from('gioco_extra').select('member_id, poteri'),
    supabase.schema('portale').from('gioco_frasi').select('id, momento, testo, attiva').order('id'),
  ]);
  const guasto = extra.error || frasi.error;
  if (guasto) return errore(guasto);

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
    })),
    frasi: frasi.data || [],
  });
}

export async function PUT(request: NextRequest) {
  const auth = await getAuth();
  if (!auth?.isStaff) return nega();
  const body = await leggiCorpo(request);
  const member_id = String(body?.member_id || '');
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
