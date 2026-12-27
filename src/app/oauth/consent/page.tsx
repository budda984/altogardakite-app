import { redirect } from 'next/navigation';
import { Bot } from 'lucide-react';
import { getAuth } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { Button } from '@/components/ui/Button';

export const dynamic = 'force-dynamic';

const ID = /^[A-Za-z0-9._~-]{1,200}$/;

// Ultimo passo prima che un'app AI si colleghi al gestionale: la persona
// dello staff vede chi chiede e decide.
async function decidi(form: FormData) {
  'use server';
  const id = String(form.get('authorization_id') ?? '');
  if (!ID.test(id)) redirect('/oauth/consent');
  const consenti = form.get('decisione') === 'consenti';
  const auth = await getAuth();
  if (consenti && !auth?.isStaff) redirect(`/oauth/consent?authorization_id=${id}`);

  const supabase = await createClient();
  const { data, error } = consenti
    ? await supabase.auth.oauth.approveAuthorization(id, { skipBrowserRedirect: true })
    : await supabase.auth.oauth.denyAuthorization(id, { skipBrowserRedirect: true });
  if (error || !data?.redirect_url) redirect(`/oauth/consent?authorization_id=${id}&errore=1`);
  redirect(data.redirect_url);
}

function Riquadro({ children }: { children: React.ReactNode }) {
  return (
    <div className="max-w-md mx-4 sm:mx-auto mt-16 bg-bg-surface border border-border rounded-lg p-6 space-y-4">
      {children}
    </div>
  );
}

export default async function Consenso({
  searchParams,
}: {
  searchParams: Promise<{ authorization_id?: string; errore?: string }>;
}) {
  const { authorization_id: id, errore } = await searchParams;
  if (!id || !ID.test(id)) {
    return <Riquadro><p className="text-sm text-text-muted">Richiesta non valida: riparti dall&apos;app AI.</p></Riquadro>;
  }
  const auth = await getAuth();
  if (!auth) redirect(`/login?next=${encodeURIComponent(`/oauth/consent?authorization_id=${id}`)}`);
  if (!auth.isStaff) {
    return <Riquadro><p className="text-sm text-text-muted">Solo lo staff del circolo può collegare un agente AI.</p></Riquadro>;
  }

  const supabase = await createClient();
  const { data: dettagli, error } = await supabase.auth.oauth.getAuthorizationDetails(id);
  if (error || !dettagli) {
    return (
      <Riquadro>
        <p className="text-sm text-text-muted">
          Richiesta scaduta o non valida: riparti dall&apos;app AI.
        </p>
      </Riquadro>
    );
  }
  // Gia' consentito in passato: si torna subito all'app.
  if (!('authorization_id' in dettagli)) redirect(dettagli.redirect_url);

  const app = dettagli.client.name || "Un'app";
  let dove = '';
  try {
    const u = new URL(dettagli.redirect_uri);
    dove = u.host || u.protocol;
  } catch {
    // resta vuoto
  }

  return (
    <Riquadro>
      <h1 className="font-display text-xl font-semibold tracking-tight flex items-center gap-2">
        <Bot className="h-5 w-5 text-accent shrink-0" />
        {app} vuole collegarsi al gestionale
      </h1>
      {dove && (
        <p className="text-xs text-text-muted">
          Dopo il consenso torna a: <strong className="text-text">{dove}</strong>
        </p>
      )}
      <p className="text-sm">
        Agirà con il tuo account (<strong>{auth.email}</strong>). Potrà leggere planning, soci,
        lift e debiti, e fare il lavoro di segreteria: richieste, prenotazioni, uscite e messaggi
        ai soci. Prima di ogni modifica riceve un&apos;anteprima da farti confermare, e nel Log
        risulterà a tuo nome «via agente AI».
      </p>
      <p className="text-xs text-text-muted">
        Nomi, telefoni ed email dei soci passeranno da questa app. Consenti solo se il collegamento
        l&apos;hai avviato tu adesso. Si scollega da Configurazione → Agenti AI.
      </p>
      {errore && (
        <p className="p-3 rounded bg-red-500/10 border border-red-500/30 text-sm text-red-400">
          Non è andata: riprova o riparti dall&apos;app AI.
        </p>
      )}
      <form action={decidi} className="flex gap-2">
        <input type="hidden" name="authorization_id" value={id} />
        <Button type="submit" name="decisione" value="consenti">Consenti</Button>
        <Button type="submit" name="decisione" value="rifiuta" variant="secondary">Rifiuta</Button>
      </form>
    </Riquadro>
  );
}
