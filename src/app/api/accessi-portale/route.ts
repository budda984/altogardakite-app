import { NextResponse } from 'next/server';
import { getAuth } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { logActivity } from '@/lib/activityLog';
import { preparaAccesso } from '@/lib/accessoPortale';

export const maxDuration = 60;

// Pochi per volta: Vercel taglia le funzioni lunghe. La pagina richiama finche'
// non ne resta nessuno.
const PER_VOLTA = 10;

async function situazione() {
  const supabase = await createClient();
  const [soci, accessi] = await Promise.all([
    supabase
      .from('members')
      .select('id, membership_number, first_name, last_name')
      .eq('active', true)
      .order('membership_number'),
    supabase.schema('portale').from('accessi').select('member_id, completato_il'),
  ]);
  const errore = soci.error || accessi.error;
  if (errore) throw new Error(errore.message);

  const fatti = new Map((accessi.data || []).map((a) => [a.member_id, a.completato_il]));
  const attivi = soci.data || [];
  return {
    supabase,
    mancanti: attivi.filter((s) => !fatti.has(s.id)),
    totale: attivi.length,
    entrati: attivi.filter((s) => fatti.get(s.id)).length,
  };
}

function erroreServer(e: unknown) {
  return NextResponse.json(
    { error: e instanceof Error ? e.message : 'Errore server' },
    { status: 500 }
  );
}

export async function GET() {
  const auth = await getAuth();
  if (!auth?.isAdmin) {
    return NextResponse.json({ error: 'Non autorizzato' }, { status: 403 });
  }
  try {
    const { mancanti, totale, entrati } = await situazione();
    return NextResponse.json({ totale, entrati, mancanti: mancanti.length });
  } catch (e) {
    return erroreServer(e);
  }
}

export async function POST() {
  const auth = await getAuth();
  if (!auth?.isAdmin) {
    return NextResponse.json({ error: 'Non autorizzato' }, { status: 403 });
  }
  try {
    const { supabase, mancanti, totale, entrati } = await situazione();
    let creati = 0;
    for (const socio of mancanti.slice(0, PER_VOLTA)) {
      try {
        await preparaAccesso(socio);
        creati++;
      } catch (e) {
        // Ci si ferma al primo problema: di solito riguarda tutti.
        const motivo = e instanceof Error ? e.message : 'errore';
        return NextResponse.json(
          { error: `Tessera ${socio.membership_number}: ${motivo}` },
          { status: 500 }
        );
      }
    }
    if (creati > 0) {
      await logActivity(supabase, auth, 'member.portal_access',
        `Creati ${creati} accessi al portale`);
    }
    return NextResponse.json({ totale, entrati, mancanti: mancanti.length - creati });
  } catch (e) {
    return erroreServer(e);
  }
}
