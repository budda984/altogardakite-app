// Accesso degli agenti AI (Claude, ChatGPT, Gemini): il server delle
// autorizzazioni e' Supabase Auth, da accendere in Authentication → OAuth
// Server. Il gestionale e' la "risorsa protetta" /mcp.
export const SERVER_AUTORIZZAZIONI = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1`;

/** Metadati RFC 9728: dicono all'app AI dove fare l'accesso. */
export function metadatiRisorsa(origine: string) {
  return {
    resource: `${origine}/mcp`,
    authorization_servers: [SERVER_AUTORIZZAZIONI],
    bearer_methods_supported: ['header'],
    scopes_supported: ['email', 'profile'],
    resource_name: 'Circolo Altogarda Kite · gestionale',
  };
}

export const indirizzoMetadati = (origine: string) =>
  `${origine}/.well-known/oauth-protected-resource/mcp`;

export const intestazioniPubbliche = {
  'content-type': 'application/json',
  'cache-control': 'public, max-age=300',
  'access-control-allow-origin': '*',
};
