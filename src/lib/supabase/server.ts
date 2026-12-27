import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { agenteInCorso } from '@/lib/agente/contesto';

async function clientDaiCookie() {
  const cookieStore = await cookies();

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet: { name: string; value: string; options?: CookieOptions }[]) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            );
          } catch {
            // ignored: chiamato da Server Component, ok
          }
        },
      },
    }
  );
}

export async function createClient(): Promise<Awaited<ReturnType<typeof clientDaiCookie>>> {
  const agente = agenteInCorso.getStore();
  if (agente) return agente.supabase as Awaited<ReturnType<typeof clientDaiCookie>>;
  return clientDaiCookie();
}

// Service role client (SOLO server-side, bypassa RLS)
export function createAdminClient() {
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    {
      cookies: {
        getAll: () => [],
        setAll: () => {},
      },
    }
  );
}
