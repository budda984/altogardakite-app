import { intestazioniPubbliche, metadatiRisorsa } from '@/lib/agente/oauth';

export const dynamic = 'force-dynamic';

export function GET(request: Request) {
  const origine = new URL(request.url).origin;
  return new Response(JSON.stringify(metadatiRisorsa(origine)), { headers: intestazioniPubbliche });
}
