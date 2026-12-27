import { intestazioniPubbliche } from '@/lib/agente/oauth';

export const dynamic = 'force-dynamic';

// Alcune app cercano il server delle autorizzazioni sull'indirizzo del
// gestionale: si ripete quello che pubblica Supabase.
export async function GET() {
  try {
    const r = await fetch(
      `${process.env.NEXT_PUBLIC_SUPABASE_URL}/.well-known/oauth-authorization-server/auth/v1`,
      { signal: AbortSignal.timeout(8000) }
    );
    if (r.ok) return new Response(await r.text(), { headers: intestazioniPubbliche });
  } catch {
    // sotto: non attivo
  }
  return new Response(JSON.stringify({ error: 'OAuth non attivo' }), {
    status: 404,
    headers: { ...intestazioniPubbliche, 'cache-control': 'no-store' },
  });
}
