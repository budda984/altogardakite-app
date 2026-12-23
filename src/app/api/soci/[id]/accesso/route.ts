import { NextRequest, NextResponse } from 'next/server';
import { getAuth } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { logActivity } from '@/lib/activityLog';
import { preparaAccesso } from '@/lib/accessoPortale';

// Crea l'accesso al portale di un socio, o ne reimposta la password.
export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const auth = await getAuth();
  if (!auth?.isStaff) {
    return NextResponse.json({ error: 'Non autorizzato' }, { status: 403 });
  }

  const supabase = await createClient();
  const { data: socio } = await supabase
    .from('members')
    .select('id, membership_number, first_name, last_name')
    .eq('id', id)
    .single();
  if (!socio) {
    return NextResponse.json({ error: 'Socio non trovato' }, { status: 404 });
  }

  try {
    await preparaAccesso(socio);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Errore server' },
      { status: 500 }
    );
  }

  await logActivity(supabase, auth, 'member.portal_access',
    `Accesso al portale preparato per ${socio.first_name} ${socio.last_name}`,
    { member_id: socio.id });

  return NextResponse.json({
    ok: true,
    tessera: socio.membership_number,
    password: process.env.PORTALE_PASSWORD_INIZIALE,
  });
}
