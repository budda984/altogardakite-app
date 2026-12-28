import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getAuth } from '@/lib/auth';
import { oggiItalia } from '@/lib/dataLocale';
import {
  contattiDaSoci, rubricaConfigurata, sincronizzaRubrica, sociAttivi, statoRubrica,
} from '@/lib/rubrica';

export const maxDuration = 60;

const messaggio = (e: unknown) => (e instanceof Error ? e.message : 'Errore server');

/** Stato della rubrica Google, per la Configurazione. Non cambia niente. */
export async function GET() {
  const auth = await getAuth();
  if (!auth?.isStaff) return NextResponse.json({ error: 'Non autorizzato' }, { status: 403 });
  try {
    const { contatti, senzaNumero } = contattiDaSoci(await sociAttivi(await createClient()));
    const base = { configurata: rubricaConfigurata(), daCaricare: contatti.length, senzaNumero };
    if (!base.configurata) return NextResponse.json(base);
    try {
      return NextResponse.json({ ...base, stato: await statoRubrica() });
    } catch (e) {
      return NextResponse.json({ ...base, errore: messaggio(e) });
    }
  } catch (e) {
    return NextResponse.json({ error: messaggio(e) }, { status: 500 });
  }
}

/**
 * Allinea la rubrica ai soci. { prova: true } carica solo i primi 3, a rubrica vuota.
 * { togliSegni: true } toglie anche il prefisso a tutti, senza aspettare la sera.
 */
export async function POST(request: NextRequest) {
  const auth = await getAuth();
  if (!auth?.isStaff) return NextResponse.json({ error: 'Non autorizzato' }, { status: 403 });
  try {
    const { prova, togliSegni } = await request.json().catch(() => ({}));
    let { contatti } = contattiDaSoci(await sociAttivi(await createClient()));
    if (prova === true) {
      if ((await statoRubrica()).totale > 0) {
        return NextResponse.json({ error: 'La prova si fa solo a rubrica vuota' }, { status: 409 });
      }
      contatti = contatti.slice(0, 3);
    }
    // Nessun avviso e' preparato per una data cosi' lontana: nessun segno resta
    const mantieniDa = togliSegni === true ? '9999-12-31' : oggiItalia();
    const esito = await sincronizzaRubrica(contatti, { mantieniDa });
    return NextResponse.json({ ...esito, nomi: prova === true ? contatti.map((c) => c.nome) : undefined });
  } catch (e) {
    return NextResponse.json({ error: messaggio(e) }, { status: 502 });
  }
}
