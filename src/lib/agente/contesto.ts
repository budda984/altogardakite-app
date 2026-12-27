import { AsyncLocalStorage } from 'node:async_hooks';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AuthState } from '@/lib/auth';

// Quando a chiamare e' un agente AI (/mcp) non ci sono cookie: chi e' lo dice
// il token. Per la durata della richiesta createClient() e getAuth() prendono
// da qui il client e l'utente, cosi' gli agenti passano dalle STESSE API dei
// tasti del gestionale, con gli stessi controlli. Fuori da /mcp e' vuoto.
export interface AgenteInCorso {
  supabase: SupabaseClient;
  auth: AuthState;
}

export const agenteInCorso = new AsyncLocalStorage<AgenteInCorso>();
