import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/server';
import { oggiItalia } from '@/lib/dataLocale';
import { contattiDaSoci, rubricaConfigurata, sincronizzaRubrica, sociAttivi } from '@/lib/rubrica';

export const maxDuration = 60;

// Ogni sera (vercel.json): soci nuovi e numeri cambiati, e via il segno a chi
// e' uscito oggi. Se l'avviso di domani e' gia' preparato, resta com'e'.
export async function GET(request: NextRequest) {
  const segreto = process.env.CRON_SECRET;
  if (!segreto || request.headers.get('authorization') !== `Bearer ${segreto}`) {
    return NextResponse.json({ error: 'Non autorizzato' }, { status: 401 });
  }
  if (!rubricaConfigurata()) return NextResponse.json({ saltato: 'rubrica non collegata' });
  try {
    const { contatti } = contattiDaSoci(await sociAttivi(createAdminClient()));
    const domani = new Date(Date.parse(oggiItalia()) + 864e5).toISOString().slice(0, 10);
    const { doppi, ...esito } = await sincronizzaRubrica(contatti, { mantieniDa: domani });
    return NextResponse.json({ ...esito, doppi: doppi.length });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Errore server' }, { status: 502 });
  }
}
