// Gioco di kite: extra dei soci e frasi per maggiorenni (migration 0050, 0051 e 0053).
// Gli extra sono gli stessi del vincolo nel database e di src/poteri.js nel gioco:
// se cambiano, cambiano in tutti e tre.
export const EXTRA: Record<string, string> = {
  maschera: 'Maschera da lottatore',
  cuori: 'Cuori dai kiter vicini',
  grida: 'Frasi sui salti oltre 3 metri',
  chioma: 'Chioma bionda',
  pirati: 'Barca nera intorno',
  birra: 'Boccale di birra',
};

export const MOMENTI: Record<string, { nome: string; quando: string }> = {
  over: { nome: 'Salto sopra il gommone', quando: 'Escono solo queste.' },
  tease: { nome: 'Dopo una caduta', quando: 'Alternate alle frasi pulite.' },
  chase: { nome: 'Quando insegue', quando: 'Alternate alle frasi pulite.' },
  cheer: { nome: 'Dopo un bel trick', quando: 'Alternate ai complimenti.' },
  salto: {
    nome: 'Grida sui salti',
    quando: 'Solo per chi ha l\u2019extra \u00abFrasi sui salti\u00bb. Escono solo queste.',
  },
};

export const FRASE_MAX = 160;
// punti che si possono dare o togliere in una volta: lo stesso limite della 0053
export const PUNTI_MAX = 100;

export type SocioGioco = {
  id: string;
  tessera: number | null;
  nome: string;
  senzaNascita: boolean;
  attivo: boolean;
  extra: string[];
  punti: number;
};
export type Frase = { id: number; momento: string; testo: string; attiva: boolean };
