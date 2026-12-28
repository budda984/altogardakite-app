import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getAuth } from '@/lib/auth';
import { logActivity } from '@/lib/activityLog';
import {
  contattiDaSoci, rubricaConfigurata, sessioniDelGiorno, sincronizzaRubrica, sociAttivi,
} from '@/lib/rubrica';

export const maxDuration = 60;

const GIORNO = /^\d{4}-\d{2}-\d{2}$/;
const messaggio = (e: unknown) => (e instanceof Error ? e.message : 'Errore server');

/** GET ?date= : chi esce quel giorno, sessione per sessione. */
export async function GET(request: NextRequest) {
  const auth = await getAuth();
  if (!auth?.isStaff) return NextResponse.json({ error: 'Non autorizzato' }, { status: 403 });
  const giorno = request.nextUrl.searchParams.get('date') ?? '';
  if (!GIORNO.test(giorno)) return NextResponse.json({ error: 'Giorno non valido' }, { status: 400 });
  try {
    return NextResponse.json({
      configurata: rubricaConfigurata(),
      sessioni: await sessioniDelGiorno(await createClient(), giorno),
    });
  } catch (e) {
    return NextResponse.json({ error: messaggio(e) }, { status: 500 });
  }
}

/** POST { date, sessioni: [id] } : segna in rubrica chi esce e toglie il segno agli altri. */
export async function POST(request: NextRequest) {
  const auth = await getAuth();
  if (!auth?.isStaff) return NextResponse.json({ error: 'Non autorizzato' }, { status: 403 });
  const corpo = await request.json().catch(() => null);
  const scelte: unknown = corpo?.sessioni;
  if (!GIORNO.test(corpo?.date ?? '') || !Array.isArray(scelte) || scelte.length === 0) {
    return NextResponse.json({ error: 'Scegli almeno una sessione' }, { status: 400 });
  }
  try {
    const supabase = await createClient();
    const persone = (await sessioniDelGiorno(supabase, corpo.date))
      .filter((s) => scelte.includes(s.id)).flatMap((s) => s.persone);
    if (persone.length === 0) {
      return NextResponse.json({ error: 'Nessuno in programma in queste sessioni' }, { status: 409 });
    }
    const soci = await sociAttivi(supabase);
    const presenti = new Set(persone.map((p) => p.member_id));
    const { contatti } = contattiDaSoci(soci, presenti);
    const esito = await sincronizzaRubrica(contatti, { giorno: corpo.date });

    const attivi = new Set(soci.map((m) => m.id));
    const fuori = persone.filter((p) => !p.telefono || !attivi.has(p.member_id));
    await logActivity(supabase, auth, 'booking.notify',
      `Avviso WhatsApp preparato per il ${corpo.date}: ${esito.inBarca} contatti in rubrica`,
      { date: corpo.date, sessioni: scelte });
    return NextResponse.json({
      inBarca: esito.inBarca, creati: esito.creati, doppi: esito.doppi,
      fuori: [...new Set(fuori.map((p) => p.nome))],
    });
  } catch (e) {
    return NextResponse.json({ error: messaggio(e) }, { status: 502 });
  }
}
