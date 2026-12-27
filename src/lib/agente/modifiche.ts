/* eslint-disable @typescript-eslint/no-explicit-any */
import { POST as rispondiRichiesta } from '@/app/api/richieste/[id]/route';
import { POST as prenotaMultipla } from '@/app/api/bookings/multipla/route';
import { DELETE as cancellaPrenotazione, PATCH as spostaAttesa } from '@/app/api/bookings/[id]/route';
import { POST as creaUscita } from '@/app/api/bookings/crea-uscita/route';
import { PATCH as modificaUscita } from '@/app/api/planning/uscita/[id]/route';
import { POST as aggiungiPartecipante } from '@/app/api/planning/uscita/[id]/partecipanti/route';
import { DELETE as togliPartecipante } from '@/app/api/planning/uscita/[id]/partecipanti/[pid]/route';
import { POST as chiudiUscita } from '@/app/api/planning/uscita/[id]/chiudi/route';
import { POST as annullaUscita } from '@/app/api/planning/uscita/[id]/annulla/route';
import { POST as segnaAssenza } from '@/app/api/planning/assenze/route';
import { POST as scriviNota } from '@/app/api/planning/note/route';
import { POST as notificaSocio } from '@/app/api/notifica-socio/route';
import { POST as notificaSessione } from '@/app/api/notifiche-sessione/route';
import { logActivity } from '@/lib/activityLog';
import { oggiItalia } from '@/lib/dataLocale';
import {
  chiama, data, dati, elencoId, ErroreAgente, giornoIt, hhmm, id, ora, scelta, testo,
  type Contesto, type Modifica,
} from './base';
import { nomeDi, postiDelGiorno, problemiSocio, statoPrenotazione, trovaUscita, vediUscita } from './letture';

// Strumenti che cambiano qualcosa. Ognuno prepara l'anteprima; la scrittura
// passa dalle API del gestionale, mai da qui (tranne i contatti del socio,
// perche' quella API riscrive tutta la scheda).
// Fuori di proposito: incassi, pacchetti, rinnovi, correzioni dei lift,
// riapertura delle uscite, utenti e impostazioni.

const TIPI = ['corso', 'lift_supervisionato', 'lift_semplice'] as const;
const NOLEGGI = [
  'nessuno', 'completo', 'solo_tavola', 'solo_kite', 'solo_barra',
  'solo_trapezio', 'solo_muta', 'solo_giubbotto', 'wing_completo', 'altro',
] as const;
const DISCIPLINE = ['kite', 'wingfoil', 'sit_kite', 'wingfoil_adattato', 'corso', 'altro'] as const;

const S = (description: string) => ({ type: 'string', description });
const ELENCO = (description: string) => ({ type: 'array', items: { type: 'string' }, minItems: 1, description });
const USCITA = S("L'uscita: uscita_id oppure codice, da planning");

async function uno(c: Contesto, tabella: string, campi: string, chiave: string, cosa: string): Promise<any> {
  const r = dati<any[]>(await c.supabase.from(tabella).select(campi).eq('id', chiave).limit(1));
  if (!r[0]) throw new ErroreAgente(`${cosa} non trovato`);
  return r[0];
}

const CAMPI_SOCIO =
  'id, first_name, last_name, membership_number, member_type, active, expires_at, medical_cert_received, medical_cert_expires_at, email, phone';

/** Soci che possono uscire in acqua: attivi e non sostenitori. */
async function sociInAcqua(c: Contesto, ids: string[]): Promise<any[]> {
  const r = dati<any[]>(await c.supabase.from('members').select(CAMPI_SOCIO).in('id', ids));
  if (r.length !== ids.length) throw new ErroreAgente('Uno dei soci non esiste: ricontrolla con cerca_socio');
  for (const m of r) {
    if (!m.active) throw new ErroreAgente(`${nomeDi(m)} non e' un socio attivo`);
    if (m.member_type === 'sostenitore') throw new ErroreAgente(`${nomeDi(m)} e' socio sostenitore: non puo' partecipare alle uscite`);
  }
  return r;
}

async function istruttori(c: Contesto, ids: string[]): Promise<any[]> {
  if (!ids.length) return [];
  const r = dati<any[]>(await c.supabase.from('instructors').select('id, first_name, last_name, active').in('id', ids));
  if (r.length !== ids.length) throw new ErroreAgente('Uno degli istruttori non esiste: guarda risorse');
  const fermo = r.find((i) => !i.active);
  if (fermo) throw new ErroreAgente(`${nomeDi(fermo)} non e' attivo`);
  return r;
}

async function istruttoriAssenti(c: Contesto, giorno: string, ids: string[], sessione: string | null): Promise<string[]> {
  if (!ids.length) return [];
  const r = dati<any[]>(await c.supabase.from('instructor_absences')
    .select('session_template_id, instructors(first_name, last_name)').eq('absence_date', giorno).in('instructor_id', ids));
  return r
    .filter((x) => !x.session_template_id || x.session_template_id === sessione)
    .map((x) => `${nomeDi(x.instructors)} risulta assente quel giorno`);
}

async function barcaAssente(c: Contesto, barca: any, giorno: string, vento: string | null): Promise<string[]> {
  const r = dati<any[]>(await c.supabase.from('boat_absences').select('wind_session').eq('boat_id', barca.id).eq('absence_date', giorno));
  return r.some((x) => !x.wind_session || x.wind_session === vento) ? [`${barca.name} risulta ferma quel giorno`] : [];
}

async function prenotazione(c: Contesto, v: unknown): Promise<any> {
  const chiave = id(v, 'prenotazione_id');
  const r = dati<any[]>(await c.supabase.from('bookings_with_member').select('*').eq('id', chiave).limit(1));
  if (!r[0]) throw new ErroreAgente('Prenotazione non trovata');
  return r[0];
}

const diChi = (b: any) => `${nomeDi(b)} (tessera ${b.membership_number}), ${b.template_name} di ${giornoIt(b.booking_date)}`;

async function uscitaInBozza(c: Contesto, v: unknown): Promise<any> {
  const o = await trovaUscita(c, v);
  if (o.status !== 'bozza') throw new ErroreAgente(`L'uscita e' ${o.status}: questa modifica si fa solo su un'uscita in bozza`);
  return o;
}
const nomeUscita = (o: any) => `${o.code ?? 'uscita'} (${o.boats?.name ?? 'barca'}, ${giornoIt(o.outing_date)}${o.departure_time ? ` ore ${hhmm(o.departure_time)}` : ''})`;

const annota = (c: Contesto, azione: string, frase: string, altro: Record<string, unknown>) =>
  logActivity(c.supabase, c.auth, azione, frase, altro);

// ---------------------------------------------------------------------------
const rispondi: Modifica = {
  nome: 'rispondi_richiesta',
  titolo: 'Accetta o rifiuta una richiesta',
  descrizione: 'Risponde a una richiesta di posto arrivata dal portale. Il socio riceve subito la notifica. Le trovi in richieste_da_rispondere.',
  versoFuori: true,
  campi: {
    prenotazione_id: S('Id della richiesta'),
    accetta: { type: 'boolean', description: 'true accetta, false rifiuta' },
    motivo: S('Motivo del rifiuto: lo legge il socio'),
  },
  obbligatori: ['prenotazione_id', 'accetta'],
  async prepara(c, a) {
    if (typeof a.accetta !== 'boolean') throw new ErroreAgente('accetta: serve true o false');
    const chiave = id(a.prenotazione_id, 'prenotazione_id');
    const b = dati<any[]>(await c.supabase.from('bookings_da_rispondere').select('*').eq('id', chiave).limit(1))[0];
    if (!b) throw new ErroreAgente("Richiesta inesistente o gia' risposta");
    const motivo = testo(a.motivo, 'motivo', 300);
    const avvisi: string[] = [];
    if (a.accetta) {
      if (b.tessera_scaduta) avvisi.push(`Tessera scaduta il ${b.tessera_scade_il}`);
      if (b.certificato_non_valido) avvisi.push('Certificato medico mancante o scaduto per quel giorno');
      if (b.is_waitlist) avvisi.push("La richiesta e' in lista d'attesa");
      if (Number(b.posti_liberi) < 1) avvisi.push('Nella fascia non risultano posti liberi');
      if (!b.ha_abbonamento && !b.lift_residui) avvisi.push('Non ha lift residui ne\' abbonamento: il lift verra\' addebitato');
    }
    return {
      azione: `${a.accetta ? 'ACCETTARE' : 'RIFIUTARE'} la richiesta di ${diChi(b)}. Il socio viene avvisato subito.`,
      dettagli: { fascia: b.fascia, posti_liberi: b.posti_liberi, lift_residui: b.lift_residui, abbonamento: b.ha_abbonamento, note: b.notes, ...(motivo ? { motivo } : {}) },
      avvisi,
      esegui: () => chiama(rispondiRichiesta, { accetta: a.accetta, motivo }, { id: chiave }),
    };
  },
};

const prenota: Modifica = {
  nome: 'prenota',
  titolo: 'Prenota soci',
  descrizione:
    "Inserisce prenotazioni dalla segreteria: ogni socio, in ogni giorno e in ogni sessione indicati. Quelle gia' esistenti vengono saltate. Massimo 60 per volta.",
  campi: {
    soci_id: ELENCO('Id dei soci, da cerca_socio'),
    giorni: ELENCO('Giorni AAAA-MM-GG'),
    sessioni_id: ELENCO('Id delle sessioni, da risorse'),
    tipo: { type: 'string', enum: TIPI, description: 'Predefinito lift_semplice' },
    disciplina: { type: 'string', enum: DISCIPLINE, description: 'Se diversa da quella della sessione' },
    note: S('Note'),
  },
  obbligatori: ['soci_id', 'giorni', 'sessioni_id'],
  async prepara(c, a) {
    const soci = elencoId(a.soci_id, 'soci_id'), sessioni = elencoId(a.sessioni_id, 'sessioni_id');
    if (!Array.isArray(a.giorni) || !a.giorni.length) throw new ErroreAgente('giorni: serve almeno un giorno');
    const giorni = [...new Set(a.giorni.map((g) => data(g, 'giorni')))].sort();
    const quante = soci.length * giorni.length * sessioni.length;
    if (quante > 60) throw new ErroreAgente(`Sarebbero ${quante} prenotazioni: al massimo 60 per volta`);
    if (giorni[0] < oggiItalia()) throw new ErroreAgente(`${giorni[0]} e' gia' passato`);
    const tipo = scelta(a.tipo, 'tipo', TIPI, 'lift_semplice');
    const disciplina = a.disciplina ? scelta(a.disciplina, 'disciplina', DISCIPLINE) : null;
    const note = testo(a.note, 'note', 500);

    const [persone, modelli, gia, posti] = await Promise.all([
      sociInAcqua(c, soci),
      c.supabase.from('session_templates').select('id, name, wind_session, is_active').in('id', sessioni),
      c.supabase.from('bookings').select('member_id, booking_date, session_template_id')
        .in('member_id', soci).in('booking_date', giorni).in('session_template_id', sessioni).in('status', ['pending', 'assigned']),
      Promise.all(giorni.map((g) => postiDelGiorno(c, g))),
    ]);
    const mod = dati<any[]>(modelli), esistenti = dati<any[]>(gia);
    if (mod.length !== sessioni.length || mod.some((s) => !s.is_active)) throw new ErroreAgente('Una delle sessioni non esiste o non e\' attiva: guarda risorse');

    const avvisi: string[] = [];
    for (const m of persone) {
      const p = problemiSocio(m, giorni[giorni.length - 1]);
      if (p.length) avvisi.push(`${nomeDi(m)}: ${p.join(', ')}`);
    }
    giorni.forEach((g, i) => {
      for (const fascia of ['mattina', 'pomeriggio'] as const) {
        const n = mod.filter((s) => (s.wind_session === 'peler' ? 'mattina' : 'pomeriggio') === fascia).length * soci.length;
        if (n > posti[i][fascia].liberi) avvisi.push(`${giornoIt(g)}, ${fascia}: ${posti[i][fascia].liberi} posti liberi per ${n} prenotazioni`);
      }
    });
    for (const e of esistenti) {
      const m = persone.find((x) => x.id === e.member_id), s = mod.find((x) => x.id === e.session_template_id);
      avvisi.push(`${nomeDi(m)} ha gia' ${s?.name} di ${giornoIt(e.booking_date)}`);
    }
    // Chi e' gia' in un'uscita non viene saltato dalla API: meglio fermarsi.
    if (esistenti.length === quante) throw new ErroreAgente("Sono gia' tutte prenotate: niente da fare");
    return {
      azione: `Inserire ${quante - esistenti.length} prenotazioni: ${persone.map(nomeDi).join(', ')} · ${mod.map((s) => s.name).join(', ')} · ${giorni.map(giornoIt).join('; ')}`,
      dettagli: { tipo, disciplina, note: note || null },
      avvisi,
      esegui: async () => {
        // Una chiamata per ogni combinazione mancante, cosi' non si creano doppioni.
        const mancano: [string, string, string][] = [];
        for (const m of soci) for (const g of giorni) for (const s of sessioni) {
          if (!esistenti.some((e) => e.member_id === m && e.booking_date === g && e.session_template_id === s)) mancano.push([m, g, s]);
        }
        const corpo = { participation_type: tipo, preferred_discipline: disciplina, notes: note };
        if (mancano.length === quante) {
          return chiama(prenotaMultipla, { member_ids: soci, dates: giorni, session_template_ids: sessioni, ...corpo });
        }
        let create = 0;
        for (const [m, g, s] of mancano) {
          const r = await chiama(prenotaMultipla, { member_ids: [m], dates: [g], session_template_ids: [s], ...corpo });
          create += Number(r.created ?? 0);
        }
        return { ok: true, created: create };
      },
    };
  },
};

const cancella: Modifica = {
  nome: 'cancella_prenotazione',
  titolo: 'Cancella una prenotazione',
  descrizione: "Cancella una prenotazione non ancora messa in un'uscita. Il socio NON viene avvisato da solo. Le richieste del portale si rifiutano con rispondi_richiesta.",
  toglie: true,
  campi: { prenotazione_id: S('Id della prenotazione, da planning') },
  obbligatori: ['prenotazione_id'],
  async prepara(c, a) {
    const b = await prenotazione(c, a.prenotazione_id);
    if (b.status !== 'pending') throw new ErroreAgente(`Non si puo' cancellare: e' ${statoPrenotazione(b)}`);
    if (statoPrenotazione(b) === 'richiesta da rispondere') throw new ErroreAgente("E' una richiesta del portale: rispondi con rispondi_richiesta, cosi' il socio viene avvisato");
    return {
      azione: `CANCELLARE la prenotazione di ${diChi(b)}. Non si recupera: andrebbe reinserita.`,
      avvisi: ["Il socio non viene avvisato: se serve, usa messaggio_socio"],
      stato: b.status,
      esegui: () => chiama(cancellaPrenotazione, null, { id: b.id }),
    };
  },
};

const attesa: Modifica = {
  nome: 'lista_attesa',
  titolo: "Lista d'attesa",
  descrizione: "Mette una prenotazione in lista d'attesa, o la conferma togliendola dalla lista.",
  campi: {
    prenotazione_id: S('Id della prenotazione, da planning'),
    in_attesa: { type: 'boolean', description: "true mette in lista d'attesa, false conferma il posto" },
  },
  obbligatori: ['prenotazione_id', 'in_attesa'],
  async prepara(c, a) {
    if (typeof a.in_attesa !== 'boolean') throw new ErroreAgente('in_attesa: serve true o false');
    const b = await prenotazione(c, a.prenotazione_id);
    if (b.status !== 'pending') throw new ErroreAgente(`Non si puo' spostare: e' ${statoPrenotazione(b)}`);
    if (b.is_waitlist === a.in_attesa) throw new ErroreAgente(a.in_attesa ? "E' gia' in lista d'attesa" : "Non e' in lista d'attesa");
    const avvisi = ['Il socio non viene avvisato da solo'];
    if (!a.in_attesa) {
      const posti = await postiDelGiorno(c, b.booking_date);
      const fascia = b.template_wind_session === 'peler' ? 'mattina' : 'pomeriggio';
      if (posti[fascia].liberi < 1) avvisi.push('Nella fascia non risultano posti liberi');
    }
    return {
      azione: `${a.in_attesa ? "Mettere in lista d'attesa" : "Togliere dalla lista d'attesa e confermare"}: ${diChi(b)}`,
      avvisi,
      esegui: () => chiama(spostaAttesa, { is_waitlist: a.in_attesa }, { id: b.id }),
    };
  },
};

const nuovaUscita: Modifica = {
  nome: 'crea_uscita',
  titolo: "Crea un'uscita dalle prenotazioni",
  descrizione: "Crea un'uscita in bozza con le prenotazioni confermate di un giorno e di una sessione, su una barca, con gli istruttori. Orari predefiniti: quelli della sessione.",
  campi: {
    prenotazioni_id: ELENCO('Id delle prenotazioni, tutte dello stesso giorno e della stessa sessione'),
    barca_id: S('Id della barca, da risorse'),
    istruttori_id: { type: 'array', items: { type: 'string' }, description: 'Id degli istruttori, da risorse' },
    partenza: S('HH:MM'), rientro: S('HH:MM'), meteo: S('Note sul meteo'), note: S('Note'),
  },
  obbligatori: ['prenotazioni_id', 'barca_id'],
  async prepara(c, a) {
    const ids = elencoId(a.prenotazioni_id, 'prenotazioni_id');
    const chi = Array.isArray(a.istruttori_id) && a.istruttori_id.length ? elencoId(a.istruttori_id, 'istruttori_id') : [];
    const pren = dati<any[]>(await c.supabase.from('bookings_with_member').select('*').in('id', ids).order('first_name'));
    if (pren.length !== ids.length) throw new ErroreAgente('Una delle prenotazioni non esiste');
    const [{ booking_date: giorno, session_template_id: sessione }] = pren;
    if (pren.some((b) => b.booking_date !== giorno || b.session_template_id !== sessione)) {
      throw new ErroreAgente('Le prenotazioni devono essere tutte dello stesso giorno e della stessa sessione');
    }
    const no = pren.find((b) => statoPrenotazione(b) !== 'confermata, senza uscita');
    if (no) throw new ErroreAgente(`${nomeDi(no)}: la prenotazione e' «${statoPrenotazione(no)}», prima va confermata`);

    const [barca, mod, squadra, assenti] = await Promise.all([
      uno(c, 'boats', 'id, name, capacity, active', id(a.barca_id, 'barca_id'), 'Barca'),
      uno(c, 'session_templates', 'id, name, discipline, wind_session, default_departure_time, default_return_time', sessione, 'Sessione'),
      istruttori(c, chi),
      istruttoriAssenti(c, giorno, chi, sessione),
    ]);
    if (!barca.active) throw new ErroreAgente(`${barca.name} non e' attiva`);
    const avvisi = [...assenti, ...(await barcaAssente(c, barca, giorno, mod.wind_session))];
    if (barca.capacity && pren.length > barca.capacity) avvisi.push(`${pren.length} partecipanti su ${barca.capacity} posti della ${barca.name}`);
    if (!squadra.length) avvisi.push('Nessun istruttore indicato');
    for (const b of pren) {
      const p = problemiSocio(b, giorno);
      if (p.length) avvisi.push(`${nomeDi(b)}: ${p.join(', ')}`);
    }
    const partenza = ora(a.partenza, 'partenza') ?? hhmm(mod.default_departure_time) ?? '';
    const rientro = ora(a.rientro, 'rientro') ?? hhmm(mod.default_return_time) ?? '';
    const meteo = testo(a.meteo, 'meteo', 500), note = testo(a.note, 'note', 500);
    return {
      azione: `Creare un'uscita in bozza: ${barca.name}, ${mod.name} di ${giornoIt(giorno)}, partenza ${partenza || 'da decidere'}, con ${pren.length} partecipanti`,
      dettagli: { partecipanti: pren.map(nomeDi), istruttori: squadra.map(nomeDi), partenza, rientro, meteo: meteo || null, note: note || null },
      avvisi,
      esegui: () => chiama(creaUscita, {
        booking_ids: ids, outing_date: giorno, session_template_id: sessione, boat_id: barca.id, discipline: mod.discipline,
        departure_time: partenza, return_time: rientro, wind_session: mod.wind_session, weather_notes: meteo, notes: note, instructor_ids: chi,
      }),
    };
  },
};

const cambiaUscita: Modifica = {
  nome: 'modifica_uscita',
  titolo: "Modifica un'uscita",
  descrizione: "Cambia barca, orari, istruttori o note di un'uscita in bozza. Indica solo cio' che cambia; istruttori_id sostituisce tutto l'elenco.",
  campi: {
    uscita: USCITA, barca_id: S('Nuova barca'), partenza: S('HH:MM'), rientro: S('HH:MM'),
    istruttori_id: { type: 'array', items: { type: 'string' }, description: "Elenco completo degli istruttori dell'uscita" },
    meteo: S('Note sul meteo'), note: S('Note'),
  },
  obbligatori: ['uscita'],
  async prepara(c, a) {
    const o = await uscitaInBozza(c, a.uscita);
    const corpo: Record<string, unknown> = {}, cambia: Record<string, { da: unknown; a: unknown }> = {};
    const avvisi: string[] = [];
    if (a.barca_id !== undefined) {
      const b = await uno(c, 'boats', 'id, name, capacity, active', id(a.barca_id, 'barca_id'), 'Barca');
      if (!b.active) throw new ErroreAgente(`${b.name} non e' attiva`);
      corpo.boat_id = b.id; cambia.barca = { da: o.boats?.name, a: b.name };
      if (b.capacity && o.outing_participants.length > b.capacity) avvisi.push(`${o.outing_participants.length} partecipanti su ${b.capacity} posti della ${b.name}`);
      avvisi.push(...(await barcaAssente(c, b, o.outing_date, o.wind_session)));
    }
    const p = ora(a.partenza, 'partenza'), r = ora(a.rientro, 'rientro');
    if (p) { corpo.departure_time = p; cambia.partenza = { da: hhmm(o.departure_time), a: p }; }
    if (r) { corpo.return_time = r; cambia.rientro = { da: hhmm(o.return_time), a: r }; }
    if (a.istruttori_id !== undefined) {
      const ids = Array.isArray(a.istruttori_id) && a.istruttori_id.length ? elencoId(a.istruttori_id, 'istruttori_id') : [];
      const nuovi = await istruttori(c, ids);
      avvisi.push(...(await istruttoriAssenti(c, o.outing_date, ids, null)));
      corpo.instructor_ids = ids;
      cambia.istruttori = { da: o.outing_instructors.map((x: any) => nomeDi(x.instructors)), a: nuovi.map(nomeDi) };
    }
    if (a.meteo !== undefined) { corpo.weather_notes = testo(a.meteo, 'meteo', 500); cambia.meteo = { da: o.weather_notes, a: corpo.weather_notes }; }
    if (a.note !== undefined) { corpo.notes = testo(a.note, 'note', 500); cambia.note = { da: o.notes, a: corpo.notes }; }
    if (!Object.keys(corpo).length) throw new ErroreAgente('Indica almeno una cosa da cambiare');
    if (p || r) avvisi.push('I partecipanti non vengono avvisati da soli: se serve, usa messaggio_sessione');
    return {
      azione: `Modificare l'uscita ${nomeUscita(o)}`, dettagli: cambia, avvisi,
      esegui: async () => {
        const esito = await chiama(modificaUscita, corpo, { id: o.id });
        await annota(c, 'outing.update', `Uscita modificata [${o.code ?? o.id}]: ${Object.keys(cambia).join(', ')}`, { outing_id: o.id });
        return esito;
      },
    };
  },
};

const aggiungi: Modifica = {
  nome: 'aggiungi_partecipante',
  titolo: "Aggiungi un partecipante a un'uscita",
  descrizione: "Aggiunge un socio a un'uscita in bozza, anche senza prenotazione. Se ha gia' una prenotazione per quel giorno te lo dice.",
  campi: {
    uscita: USCITA, socio_id: S('Id del socio, da cerca_socio'),
    tipo: { type: 'string', enum: TIPI, description: 'Predefinito lift_semplice' },
    noleggio: { type: 'string', enum: NOLEGGI, description: 'Predefinito nessuno' },
    note: S('Note'),
  },
  obbligatori: ['uscita', 'socio_id'],
  async prepara(c, a) {
    const o = await uscitaInBozza(c, a.uscita);
    const [m] = await sociInAcqua(c, [id(a.socio_id, 'socio_id')]);
    if (o.outing_participants.some((p: any) => p.member_id === m.id)) throw new ErroreAgente(`${nomeDi(m)} e' gia' in questa uscita`);
    const tipo = scelta(a.tipo, 'tipo', TIPI, 'lift_semplice'), noleggio = scelta(a.noleggio, 'noleggio', NOLEGGI, 'nessuno');
    const note = testo(a.note, 'note', 500);
    const avvisi = problemiSocio(m, o.outing_date);
    const dopo = o.outing_participants.length + 1;
    if (o.boats?.capacity && dopo > o.boats.capacity) avvisi.push(`Sarebbero ${dopo} partecipanti su ${o.boats.capacity} posti`);
    const pren = dati<any[]>(await c.supabase.from('bookings_with_member').select('*').eq('member_id', m.id).eq('booking_date', o.outing_date).eq('status', 'pending'));
    for (const b of pren) avvisi.push(`Ha gia' una prenotazione (${b.template_name}, ${statoPrenotazione(b)}): aggiunto cosi', resterebbe aperta anche quella`);
    return {
      azione: `Aggiungere ${nomeDi(m)} (tessera ${m.membership_number}) all'uscita ${nomeUscita(o)}`,
      dettagli: { tipo, noleggio, note: note || null }, avvisi, stato: o.outing_participants.map((p: any) => p.id).sort(),
      esegui: async () => {
        const esito = await chiama(aggiungiPartecipante, { member_id: m.id, participation_type: tipo, rental_type: noleggio, notes: note }, { id: o.id });
        await annota(c, 'outing.participant_add', `${nomeDi(m)} aggiunto all'uscita [${o.code ?? o.id}]`, { outing_id: o.id, member_id: m.id });
        return { ok: true, partecipante_id: esito.id };
      },
    };
  },
};

const togli: Modifica = {
  nome: 'togli_partecipante',
  titolo: "Togli un partecipante da un'uscita",
  descrizione: "Toglie un partecipante da un'uscita in bozza. Il socio NON viene avvisato da solo.",
  toglie: true,
  campi: { uscita: USCITA, partecipante_id: S('partecipante_id, da planning') },
  obbligatori: ['uscita', 'partecipante_id'],
  async prepara(c, a) {
    const o = await uscitaInBozza(c, a.uscita);
    const pid = id(a.partecipante_id, 'partecipante_id');
    const p = o.outing_participants.find((x: any) => x.id === pid);
    if (!p) throw new ErroreAgente("Partecipante non trovato in questa uscita");
    return {
      azione: `TOGLIERE ${nomeDi(p.members)} dall'uscita ${nomeUscita(o)}`,
      avvisi: ['Il socio non viene avvisato da solo'],
      esegui: async () => {
        const esito = await chiama(togliPartecipante, null, { id: o.id, pid });
        await annota(c, 'outing.participant_remove', `${nomeDi(p.members)} tolto dall'uscita [${o.code ?? o.id}]`, { outing_id: o.id, member_id: p.member_id });
        return esito;
      },
    };
  },
};

const chiudi: Modifica = {
  nome: 'chiudi_uscita',
  titolo: "Chiudi un'uscita",
  descrizione:
    "Chiude un'uscita fatta: scala un lift (o una lezione) a chi ha pacchetti o abbonamento e addebita lift, lezioni e noleggi agli altri. " +
    "Tocca i conti dei soci: per tornare indietro serve un amministratore dal gestionale.",
  campi: { uscita: USCITA },
  obbligatori: ['uscita'],
  async prepara(c, a) {
    const o = await uscitaInBozza(c, a.uscita);
    if (o.outing_date > oggiItalia()) throw new ErroreAgente(`L'uscita e' di ${giornoIt(o.outing_date)}: non si chiude prima`);
    if (!o.outing_participants.length) throw new ErroreAgente("L'uscita non ha partecipanti: se non e' stata fatta va annullata");
    const soci = [...new Set<string>(o.outing_participants.map((p: any) => p.member_id))];
    const disc = o.discipline ?? 'kite';
    const [lift, abb] = await Promise.all([
      c.supabase.from('member_lift_balances').select('member_id, discipline, lifts_remaining').in('member_id', soci),
      c.supabase.from('member_active_subscriptions').select('member_id, discipline, service_name_snapshot').in('member_id', soci),
    ]);
    const saldi = dati<any[]>(lift), abbonati = dati<any[]>(abb);
    const righe = o.outing_participants.map((p: any) => {
      const d = p.participation_type === 'corso' ? 'corso' : disc;
      const residui = saldi.find((x) => x.member_id === p.member_id && x.discipline === d)?.lifts_remaining ?? 0;
      return {
        nome: nomeDi(p.members), tipo: p.participation_type, noleggio: p.rental_type,
        [`residui_${d}`]: residui, abbonamenti: abbonati.filter((x) => x.member_id === p.member_id).map((x) => x.service_name_snapshot),
      };
    });
    return {
      azione: `CHIUDERE l'uscita ${nomeUscita(o)} con ${righe.length} partecipanti: scala i lift dai pacchetti e addebita il resto`,
      dettagli: { partecipanti: righe },
      avvisi: ["Controlla che siano presenti tutti e solo quelli usciti davvero, con il noleggio giusto", 'Per riaprirla serve un amministratore'],
      esegui: async () => {
        const r = await chiama(chiudiUscita, null, { id: o.id });
        return {
          lift_scalati: r.lifts_consumed, lezioni_scalate: r.lessons_consumed, coperti_da_abbonamento: r.subscriptions_used,
          addebiti_creati: r.charges_created, totale_addebitato_euro: Number(r.total_charged ?? 0),
        };
      },
    };
  },
};

const annulla: Modifica = {
  nome: 'annulla_uscita',
  titolo: "Annulla un'uscita",
  descrizione: "Annulla un'uscita, con il motivo. Se era gia' chiusa, lift e addebiti vengono restituiti. I partecipanti NON vengono avvisati da soli.",
  toglie: true,
  campi: { uscita: USCITA, motivo: S('Perche\' viene annullata, es. niente vento') },
  obbligatori: ['uscita', 'motivo'],
  async prepara(c, a) {
    const o = await trovaUscita(c, a.uscita);
    if (o.status === 'annullata') throw new ErroreAgente("E' gia' annullata");
    const motivo = testo(a.motivo, 'motivo', 300, true);
    return {
      azione: `ANNULLARE l'uscita ${nomeUscita(o)}. Un'uscita annullata non si riattiva.`,
      dettagli: { motivo, partecipanti: vediUscita(o).partecipanti.map((p: any) => p.nome), stato_attuale: o.status },
      avvisi: [
        ...(o.status === 'chiusa' ? ["Era gia' chiusa: lift e addebiti verranno stornati"] : []),
        'I partecipanti non vengono avvisati da soli: se serve, usa messaggio_sessione',
      ],
      esegui: () => chiama(annullaUscita, { reason: motivo }, { id: o.id }),
    };
  },
};

const assenza: Modifica = {
  nome: 'assenza_istruttore',
  titolo: "Segna l'assenza di un istruttore",
  descrizione: "Segna che un istruttore non c'e', tutto il giorno o per una sola sessione.",
  campi: {
    istruttore_id: S('Id, da risorse'), giorno: S('AAAA-MM-GG'),
    sessione_id: S('Solo per questa sessione; senza, tutto il giorno'), note: S('Note'),
  },
  obbligatori: ['istruttore_id', 'giorno'],
  async prepara(c, a) {
    const [i] = await istruttori(c, [id(a.istruttore_id, 'istruttore_id')]);
    const giorno = data(a.giorno, 'giorno');
    const s = a.sessione_id ? await uno(c, 'session_templates', 'id, name', id(a.sessione_id, 'sessione_id'), 'Sessione') : null;
    const uscite = dati<any[]>(await c.supabase.from('outing_instructors').select('outings(code, outing_date, status)').eq('instructor_id', i.id).order('outing_id', { ascending: false }).limit(1000));
    const note = testo(a.note, 'note', 300);
    return {
      azione: `Segnare assente ${nomeDi(i)} ${giornoIt(giorno)}, ${s ? s.name : 'tutto il giorno'}`,
      dettagli: { note: note || null },
      avvisi: uscite.map((x) => x.outings).filter((o) => o && o.outing_date === giorno && o.status === 'bozza')
        .map((o) => `E' gia' assegnato all'uscita ${o.code}: va sostituito a parte`),
      esegui: () => chiama(segnaAssenza, { instructor_id: i.id, absence_date: giorno, session_template_id: s?.id ?? null, notes: note }),
    };
  },
};

const nota: Modifica = {
  nome: 'nota_planning',
  titolo: 'Scrivi una nota nel planning',
  descrizione: 'Aggiunge un promemoria per lo staff, visibile nel planning nei giorni indicati. I soci non lo vedono.',
  campi: { testo: S('Il promemoria'), dal: S('AAAA-MM-GG'), al: S('AAAA-MM-GG, predefinito uguale a dal') },
  obbligatori: ['testo', 'dal'],
  async prepara(c, a) {
    const t = testo(a.testo, 'testo', 1000, true), dal = data(a.dal, 'dal'), al = data(a.al, 'al', dal);
    if (al < dal) throw new ErroreAgente("'al' viene prima di 'dal'");
    const uguali = dati<any[]>(await c.supabase.from('planning_note').select('id').eq('testo', t).eq('data_da', dal).eq('data_a', al));
    if (uguali.length) throw new ErroreAgente("Questa nota c'e' gia'");
    return {
      azione: `Scrivere nel planning, ${dal === al ? giornoIt(dal) : `dal ${giornoIt(dal)} al ${giornoIt(al)}`}: «${t}»`,
      esegui: () => chiama(scriviNota, { testo: t, data_da: dal, data_a: al }),
    };
  },
};

/** L'ultimo avviso di chi scrive: dopo un invio cambia, e lo stesso codice non manda due volte. */
async function ultimoAvviso(c: Contesto) {
  const r = dati<any[]>(await c.supabase.schema('portale').from('avvisi').select('id')
    .eq('created_by', c.auth.userId).order('created_at', { ascending: false }).limit(1));
  return r[0]?.id ?? null;
}

const messaggioSocio: Modifica = {
  nome: 'messaggio_socio',
  titolo: 'Manda un messaggio a un socio',
  descrizione: "Manda un messaggio nel portale a un socio, firmato dalla segreteria. Arriva anche sul telefono se ha le notifiche attive. Una volta mandato non si ritira.",
  versoFuori: true,
  campi: { socio_id: S('Id del socio, da cerca_socio'), testo: S('Il messaggio, massimo 500 caratteri') },
  obbligatori: ['socio_id', 'testo'],
  async prepara(c, a) {
    const m = await uno(c, 'members', CAMPI_SOCIO, id(a.socio_id, 'socio_id'), 'Socio');
    const t = testo(a.testo, 'testo', 500, true);
    return {
      azione: `MANDARE a ${nomeDi(m)} (tessera ${m.membership_number}) questo messaggio: «${t}»`,
      avvisi: ['Lo vede solo chi usa il portale soci'],
      stato: await ultimoAvviso(c),
      esegui: async () => {
        const r = await chiama(notificaSocio, { member_id: m.id, testo: t });
        await annota(c, 'member.notify', `Messaggio nel portale a ${nomeDi(m)}`, { member_id: m.id });
        return { ok: true, notifiche_sul_telefono: r.ha_push };
      },
    };
  },
};

const messaggioSessione: Modifica = {
  nome: 'messaggio_sessione',
  titolo: 'Manda un messaggio a chi e\' prenotato',
  descrizione: "Manda un messaggio nel portale a tutti i prenotati confermati di una sessione in un giorno (non a chi e' in lista d'attesa). Una volta mandato non si ritira.",
  versoFuori: true,
  campi: {
    giorno: S('AAAA-MM-GG'), sessione_id: S('Id della sessione, da risorse'),
    titolo: S('Titolo breve'), testo: S('Il messaggio, massimo 500 caratteri'),
    tipo: { type: 'string', enum: ['messaggio', 'annullamento', 'conferma', 'promemoria'], description: 'Predefinito messaggio' },
  },
  obbligatori: ['giorno', 'sessione_id', 'titolo', 'testo'],
  async prepara(c, a) {
    const giorno = data(a.giorno, 'giorno');
    const s = await uno(c, 'session_templates', 'id, name', id(a.sessione_id, 'sessione_id'), 'Sessione');
    const titolo = testo(a.titolo, 'titolo', 80, true), t = testo(a.testo, 'testo', 500, true);
    const tipo = scelta(a.tipo, 'tipo', ['messaggio', 'annullamento', 'conferma', 'promemoria'] as const, 'messaggio');
    const pren = dati<any[]>(await c.supabase.from('bookings_with_member').select('*').eq('booking_date', giorno)
      .eq('session_template_id', s.id).in('status', ['pending', 'assigned']).order('first_name'));
    // Stessa regola di avvisa_sessione() (0036).
    const chi = pren.filter((b) => !b.refused_at && !b.is_waitlist && (b.source === 'staff' || b.accepted_at));
    if (!chi.length) throw new ErroreAgente('Nessun prenotato confermato in quella sessione');
    return {
      azione: `MANDARE a ${chi.length} soci (${s.name} di ${giornoIt(giorno)}) il messaggio «${titolo}»: «${t}»`,
      dettagli: { destinatari: chi.map(nomeDi), tipo },
      avvisi: ['Lo vede solo chi usa il portale soci'],
      stato: await ultimoAvviso(c),
      esegui: async () => {
        const r = await chiama(notificaSessione, { date: giorno, template_id: s.id, titolo, corpo: t, tipo });
        return { ok: true, avvisati: r.nomi, con_notifiche_sul_telefono: r.con_push, solo_nel_portale: r.senza_push };
      },
    };
  },
};

const contatti: Modifica = {
  nome: 'aggiorna_contatti',
  titolo: "Aggiorna email o telefono di un socio",
  descrizione: "Inserisce o cambia l'email e/o il telefono nella scheda di un socio. L'email serve al socio per il primo accesso al portale.",
  campi: { socio_id: S('Id del socio, da cerca_socio'), email: S('Nuova email'), telefono: S('Nuovo telefono') },
  obbligatori: ['socio_id'],
  async prepara(c, a) {
    const m = await uno(c, 'members', CAMPI_SOCIO, id(a.socio_id, 'socio_id'), 'Socio');
    const email = testo(a.email, 'email', 200).toLowerCase(), tel = testo(a.telefono, 'telefono', 30);
    if (!email && !tel) throw new ErroreAgente("Indica l'email o il telefono");
    if (email && !/^[^\s@,]+@[^\s@,]+\.[^\s@,]{2,}$/.test(email)) throw new ErroreAgente("L'email non sembra giusta");
    if (tel && !/^\+?[\d\s./()-]{6,}$/.test(tel)) throw new ErroreAgente('Il telefono non sembra giusto');
    const avvisi: string[] = [];
    if (email) {
      const altri = dati<any[]>(await c.supabase.from('members').select('id, first_name, last_name').eq('email', email).neq('id', m.id).limit(5));
      if (altri.length) avvisi.push(`Stessa email di ${altri.map(nomeDi).join(', ')}`);
    }
    const nuovi = { ...(email ? { email } : {}), ...(tel ? { phone: tel } : {}) };
    return {
      azione: `Aggiornare i contatti di ${nomeDi(m)} (tessera ${m.membership_number})`,
      dettagli: { ...(email ? { email: { da: m.email, a: email } } : {}), ...(tel ? { telefono: { da: m.phone, a: tel } } : {}) },
      avvisi,
      esegui: async () => {
        const r = dati<any[]>(await c.supabase.from('members').update(nuovi).eq('id', m.id).select('id'));
        if (!r.length) throw new ErroreAgente('Il gestionale non ha salvato la modifica');
        await annota(c, 'member.update', `Contatti aggiornati: ${nomeDi(m)} (${Object.keys(nuovi).map((k) => (k === 'phone' ? 'telefono' : k)).join(', ')})`, { member_id: m.id });
        return { ok: true };
      },
    };
  },
};

export const MODIFICHE: Modifica[] = [
  rispondi, prenota, cancella, attesa, nuovaUscita, cambiaUscita, aggiungi, togli, chiudi, annulla,
  assenza, nota, messaggioSocio, messaggioSessione, contatti,
];
