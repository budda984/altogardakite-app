import { createAdminClient } from '@/lib/supabase/server';

// Gli account dei soci vivono in Supabase Auth, che vuole un'email. Usiamo un
// indirizzo di comodo costruito dalla tessera: non riceve posta e il socio non
// lo vede mai. La stessa regola e' nel portale (src/lib/accesso.ts): se cambia
// qui deve cambiare anche li', altrimenti non entra piu' nessuno.
export function emailAccesso(tessera: number) {
  return `tessera-${tessera}@accesso.altogardakite.it`;
}

type Socio = {
  id: string;
  membership_number: number;
  first_name: string;
  last_name: string;
};

/**
 * Crea l'accesso al portale di un socio, o lo riporta alla password iniziale
 * se esiste gia'. In tutti e due i casi il socio dovra' rifare il primo
 * accesso. Lancia un errore leggibile se qualcosa non va.
 */
export async function preparaAccesso(socio: Socio): Promise<void> {
  const password = process.env.PORTALE_PASSWORD_INIZIALE;
  if (!password) {
    throw new Error('Manca PORTALE_PASSWORD_INIZIALE nelle variabili di Vercel.');
  }

  const admin = createAdminClient();
  const portale = admin.schema('portale');
  const email = emailAccesso(socio.membership_number);

  const { data: esistente, error: errCerca } = await portale.rpc('account_del_socio', {
    p_member_id: socio.id,
    p_email_accesso: email,
  });
  if (errCerca) throw new Error(errCerca.message);

  let userId = esistente as string | null;

  if (userId) {
    // Prima si chiude, poi si mette la password comune: se il secondo passo
    // fallisse, l'account non resta aperto con una password che sanno tutti.
    const { error: errChiudi } = await portale.rpc('registra_accesso', {
      p_user_id: userId,
      p_member_id: socio.id,
    });
    if (errChiudi) throw new Error(errChiudi.message);

    const { error } = await admin.auth.admin.updateUserById(userId, {
      email,
      email_confirm: true,
      password,
    });
    if (error) throw new Error(error.message);
  } else {
    const { data, error } = await admin.auth.admin.createUser({
      email,
      email_confirm: true,
      password,
      user_metadata: { display_name: `${socio.first_name} ${socio.last_name}` },
    });
    if (error || !data.user) throw new Error(error?.message || 'Account non creato.');
    userId = data.user.id;
  }

  // Adesso la password e' quella iniziale: se ne registra l'impronta.
  const { error } = await portale.rpc('registra_accesso', {
    p_user_id: userId,
    p_member_id: socio.id,
  });
  if (error) throw new Error(error.message);
}
