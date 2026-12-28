// L'avviso del mattino: chi e' in barca e il testo da incollare nel broadcast.
// Niente accesso ai dati qui: lo usano sia il server sia la finestra.

/** Parola davanti al nome di chi esce, da cercare in WhatsApp. */
export const PREFISSO_BARCA = 'BARCAAGK';

export interface PersonaAvviso {
  member_id: string;
  nome: string;
  /** Numero internazionale senza '+', null se manca o non e' valido */
  telefono: string | null;
}

export interface SessioneAvviso {
  /** id del template; 'altro' per le uscite senza sessione */
  id: string;
  nome: string;
  partenza: string | null;
  persone: PersonaAvviso[];
}

/** Ritrovo proposto: un quarto d'ora prima della partenza, come nel promemoria del portale. */
export function oraRitrovo(partenza: string | null): string {
  const m = partenza?.match(/^(\d{1,2}):(\d{2})/);
  if (!m) return '';
  const min = (Number(m[1]) * 60 + Number(m[2]) - 15 + 1440) % 1440;
  return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
}

/** "Marco Rossi" -> "Marco R." */
export function nomeCorto(nome: string): string {
  const [primo, ...resto] = nome.trim().split(/\s+/);
  const ultimo = resto[resto.length - 1];
  return ultimo ? `${primo} ${ultimo[0].toUpperCase()}.` : primo;
}

export function testoAvviso(a: {
  giorno: string;
  sessioni: { nome: string; ritrovo: string; persone: PersonaAvviso[] }[];
  luogo: string;
  note: string;
  conNomi: boolean;
}): string {
  const giorno = new Date(`${a.giorno}T12:00:00`).toLocaleDateString('it-IT', {
    weekday: 'long', day: 'numeric', month: 'long',
  });
  const righe = [`*Uscita di ${giorno}*`, ''];
  for (const s of a.sessioni) {
    righe.push(`*${s.nome}*${s.ritrovo ? `: ritrovo ore ${s.ritrovo}` : ''}`);
    if (a.conNomi) righe.push(s.persone.map((p) => nomeCorto(p.nome)).join(', '));
  }
  if (a.luogo.trim()) righe.push('', `Dove: ${a.luogo.trim()}`);
  if (a.note.trim()) righe.push('', a.note.trim());
  righe.push('', 'Rispondi OK per conferma.', 'Circolo Altogarda Kite');
  return righe.join('\n');
}
