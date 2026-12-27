/* eslint-disable @typescript-eslint/no-explicit-any */
import { oggiItalia } from '@/lib/dataLocale';
import {
  data, dati, ErroreAgente, giornoIt, hhmm, id, piuGiorni, testo, type Contesto, type Lettura,
} from './base';

// Strumenti che leggono soltanto. Fuori dalla portata degli agenti: codici
// fiscali, indirizzi, firme e documenti. Del certificato solo la scadenza.

const DATA = (d: string) => ({ type: 'string', description: `${d} (AAAA-MM-GG)` });

export const nomeDi = (m: any) => `${m.first_name} ${m.last_name}`;

export function statoPrenotazione(b: any): string {
  if (b.refused_at) return 'rifiutata';
  if (b.status === 'assigned') return "in un'uscita";
  if (b.status !== 'pending') return b.status;
  if (b.source === 'portale' && !b.accepted_at) return 'richiesta da rispondere';
  return b.is_waitlist ? "lista d'attesa" : 'confermata, senza uscita';
}

/** Tessera e certificato: cosa non va per quel giorno. */
export function problemiSocio(m: any, giorno: string): string[] {
  const p: string[] = [];
  if (!m.expires_at) p.push('tessera senza scadenza');
  else if (m.expires_at < giorno) p.push(`tessera scaduta il ${m.expires_at}`);
  if (!m.medical_cert_received) p.push('certificato medico mancante');
  else if (m.medical_cert_expires_at && m.medical_cert_expires_at < giorno) {
    p.push(`certificato medico scaduto il ${m.medical_cert_expires_at}`);
  }
  return p;
}

const CAMPI_USCITA =
  'id, code, outing_date, status, discipline, wind_session, departure_time, return_time, weather_notes, notes, cancellation_reason, ' +
  'boats(id, name, capacity), outing_instructors(instructor_id, instructors(id, first_name, last_name)), ' +
  'outing_participants(id, participation_type, rental_type, notes, member_id, members(id, first_name, last_name, membership_number, expires_at, medical_cert_received, medical_cert_expires_at))';

export function vediUscita(o: any) {
  return {
    uscita_id: o.id, codice: o.code, giorno: o.outing_date, stato: o.status, disciplina: o.discipline,
    partenza: hhmm(o.departure_time), rientro: hhmm(o.return_time),
    barca: o.boats?.name ?? null, capienza: o.boats?.capacity ?? null,
    istruttori: (o.outing_instructors ?? []).map((x: any) => nomeDi(x.instructors)),
    partecipanti: (o.outing_participants ?? []).map((p: any) => ({
      partecipante_id: p.id, socio_id: p.member_id, nome: nomeDi(p.members), tessera: p.members.membership_number,
      tipo: p.participation_type, noleggio: p.rental_type, note: p.notes,
      problemi: problemiSocio(p.members, o.outing_date),
    })),
    meteo: o.weather_notes, note: o.notes,
    ...(o.cancellation_reason ? { motivo_annullamento: o.cancellation_reason } : {}),
  };
}

/** Un'uscita dal suo id o dal codice (es. 20260712-LOM-AB-1). */
export async function trovaUscita(c: Contesto, v: unknown): Promise<any> {
  const chiave = testo(v, 'uscita', 60, true);
  const q = c.supabase.from('outings').select(CAMPI_USCITA);
  const perId = /^[0-9a-f-]{36}$/i.test(chiave);
  const trovate = dati<any[]>(await (perId ? q.eq('id', id(chiave, 'uscita')) : q.eq('code', chiave.toUpperCase())).limit(2));
  if (!trovate.length) throw new ErroreAgente('Uscita non trovata: guarda id e codice in planning');
  if (trovate.length > 1) throw new ErroreAgente("Piu' uscite con questo codice: usa l'id");
  return trovate[0];
}

export async function postiDelGiorno(c: Contesto, giorno: string) {
  const uno = async (f: string, fascia: string) => {
    const { data: n, error } = await c.supabase.rpc(f, { p_giorno: giorno, p_fascia: fascia });
    if (error) throw new Error(error.message);
    return Number(n);
  };
  const fasce = await Promise.all(
    ['mattina', 'pomeriggio'].map(async (fascia) => {
      const [capienza, impegnati] = await Promise.all([uno('capienza_fascia', fascia), uno('posti_impegnati', fascia)]);
      return [fascia, { capienza, impegnati, liberi: Math.max(capienza - impegnati, 0) }] as const;
    })
  );
  return Object.fromEntries(fasce) as Record<'mattina' | 'pomeriggio', { capienza: number; impegnati: number; liberi: number }>;
}

async function leggiRichieste(c: Contesto) {
  const r = dati<any[]>(await c.supabase.from('bookings_da_rispondere').select('*').order('booking_date').limit(100));
  return r.map((b) => ({
    prenotazione_id: b.id, giorno: b.booking_date, fascia: b.fascia, sessione: b.template_name,
    socio_id: b.member_id, socio: nomeDi(b), tessera: b.membership_number, tipo_socio: b.member_type,
    disciplina: b.preferred_discipline, note: b.notes, in_lista_attesa: b.is_waitlist,
    tessera_scaduta: b.tessera_scaduta, certificato_non_valido: b.certificato_non_valido,
    lift_residui: b.lift_residui, abbonamento: b.ha_abbonamento,
    posti_liberi: b.posti_liberi, capienza: b.capienza, altre_richieste_stessa_fascia: b.altre_richieste_sulla_fascia,
    arrivata_il: b.created_at,
  }));
}

const situazione: Lettura = {
  nome: 'situazione',
  titolo: "Cosa c'e' da fare",
  descrizione:
    "Il punto della giornata: richieste dei soci senza risposta, uscite di oggi, uscite passate ancora da chiudere, note del planning, " +
    "conteggio di tessere e certificati in scadenza. Parti da qui per «cosa c'e' da fare?».",
  campi: {},
  async leggi(c) {
    const oggi = oggiItalia();
    const [richieste, uscite, aperte, note, allarmi] = await Promise.all([
      leggiRichieste(c),
      c.supabase.from('outings').select(CAMPI_USCITA).eq('outing_date', oggi).order('departure_time'),
      c.supabase.from('outings').select('id, code, outing_date, boats(name), outing_participants(id)')
        .eq('status', 'bozza').lt('outing_date', oggi).order('outing_date').limit(50),
      c.supabase.from('planning_note').select('id, testo, data_da, data_a, created_by_name').lte('data_da', oggi).gte('data_a', oggi),
      c.supabase.from('dashboard_alerts').select('*').limit(1),
    ]);
    const a = dati<any[]>(allarmi)[0] ?? {};
    return {
      oggi, giorno: giornoIt(oggi),
      richieste_da_rispondere: richieste,
      uscite_di_oggi: dati<any[]>(uscite).map(vediUscita),
      uscite_passate_da_chiudere: dati<any[]>(aperte).map((o) => ({
        uscita_id: o.id, codice: o.code, giorno: o.outing_date, barca: o.boats?.name ?? null, partecipanti: o.outing_participants.length,
      })),
      note_del_giorno: dati<any[]>(note),
      scadenze: {
        tessere_entro_30_giorni: a.memberships_expiring_soon, tessere_scadute: a.memberships_expired,
        certificati_entro_30_giorni: a.medical_certs_expiring_soon, certificati_scaduti: a.medical_certs_expired,
        soci_senza_certificato: a.members_missing_medical,
      },
      link: `${c.base}/planning`,
    };
  },
};

const planning: Lettura = {
  nome: 'planning',
  titolo: 'Planning',
  descrizione:
    'Il planning di un giorno o di un periodo (massimo 7 giorni): posti liberi per fascia, prenotazioni per sessione con lo stato, ' +
    'uscite con barca, istruttori e partecipanti, istruttori e barche assenti, note. Senza date: oggi.',
  campi: { dal: DATA('Primo giorno, predefinito oggi'), al: DATA('Ultimo giorno, predefinito uguale a dal') },
  async leggi(c, a) {
    const dal = data(a.dal, 'dal', oggiItalia());
    const al = data(a.al, 'al', dal);
    if (al < dal) throw new ErroreAgente("'al' viene prima di 'dal'");
    if (al > piuGiorni(dal, 6)) throw new ErroreAgente('Al massimo 7 giorni per volta');
    const giorni: string[] = [];
    for (let g = dal; g <= al; g = piuGiorni(g, 1)) giorni.push(g);

    const [pren, usc, note, ass, barche, posti] = await Promise.all([
      c.supabase.from('bookings_with_member').select('*').gte('booking_date', dal).lte('booking_date', al)
        .in('status', ['pending', 'assigned']).order('first_name'),
      c.supabase.from('outings').select(CAMPI_USCITA).gte('outing_date', dal).lte('outing_date', al).order('departure_time'),
      c.supabase.from('planning_note').select('id, testo, data_da, data_a, created_by_name').lte('data_da', al).gte('data_a', dal),
      c.supabase.from('instructor_absences').select('absence_date, session_template_id, notes, instructors(first_name, last_name), session_templates(name)')
        .gte('absence_date', dal).lte('absence_date', al),
      c.supabase.from('boat_absences').select('absence_date, wind_session, notes, boats(name)').gte('absence_date', dal).lte('absence_date', al),
      Promise.all(giorni.map((g) => postiDelGiorno(c, g))),
    ]);
    const prenotazioni = dati<any[]>(pren), uscite = dati<any[]>(usc), appunti = dati<any[]>(note);
    const assenti = dati<any[]>(ass), ferme = dati<any[]>(barche);

    return {
      giorni: giorni.map((g, i) => ({
        giorno: g, nome: giornoIt(g), posti: posti[i],
        prenotazioni: prenotazioni.filter((b) => b.booking_date === g).map((b) => ({
          prenotazione_id: b.id, sessione: b.template_name, sessione_id: b.session_template_id,
          socio_id: b.member_id, socio: nomeDi(b), tessera: b.membership_number,
          stato: statoPrenotazione(b), tipo: b.participation_type, disciplina: b.preferred_discipline, note: b.notes,
          uscita_id: b.outing_id, problemi: problemiSocio(b, g),
        })),
        uscite: uscite.filter((o) => o.outing_date === g).map(vediUscita),
        istruttori_assenti: assenti.filter((x) => x.absence_date === g).map((x) => ({
          nome: nomeDi(x.instructors), quando: x.session_templates?.name ?? 'tutto il giorno', note: x.notes,
        })),
        barche_assenti: ferme.filter((x) => x.absence_date === g).map((x) => ({
          barca: x.boats.name, quando: x.wind_session ?? 'tutto il giorno', note: x.notes,
        })),
        note: appunti.filter((n) => n.data_da <= g && n.data_a >= g).map((n) => ({ testo: n.testo, di: n.created_by_name })),
      })),
      link: `${c.base}/planning`,
    };
  },
};

const richieste: Lettura = {
  nome: 'richieste_da_rispondere',
  titolo: 'Richieste da rispondere',
  descrizione:
    'Le richieste di posto arrivate dal portale soci e ancora senza risposta, con posti liberi, lift residui, tessera e certificato. Per rispondere: rispondi_richiesta.',
  campi: {},
  async leggi(c) {
    return { richieste: await leggiRichieste(c), link: `${c.base}/richieste` };
  },
};

const cercaSocio: Lettura = {
  nome: 'cerca_socio',
  titolo: 'Cerca socio',
  descrizione: "Cerca soci per nome, cognome o numero di tessera (massimo 25). Da' il socio_id che serve agli altri strumenti.",
  campi: { testo: { type: 'string', description: 'Nome e/o cognome, anche solo una parte, oppure il numero di tessera' } },
  obbligatori: ['testo'],
  async leggi(c, a) {
    const cerca = testo(a.testo, 'testo', 80, true);
    let q = c.supabase.from('members')
      .select('id, membership_number, first_name, last_name, member_type, active, phone, email, expires_at, medical_cert_received, medical_cert_expires_at');
    if (/^#?\d{1,6}$/.test(cerca)) {
      q = q.eq('membership_number', Number(cerca.replace('#', '')));
    } else {
      // Solo lettere, numeri, spazi, apostrofi e trattini: il resto e' sintassi dei filtri.
      const parole = cerca.replace(/[^\p{L}\p{N}\s'’-]/gu, ' ').split(/\s+/).filter(Boolean).slice(0, 5);
      if (!parole.join('').length || parole.join('').length < 2) throw new ErroreAgente('Scrivi almeno 2 lettere');
      for (const p of parole) q = q.or(`first_name.ilike.%${p}%,last_name.ilike.%${p}%`);
    }
    const oggi = oggiItalia();
    const soci = dati<any[]>(await q.order('last_name').limit(25));
    return {
      trovati: soci.length,
      soci: soci.map((m) => ({
        socio_id: m.id, tessera: m.membership_number, nome: nomeDi(m), tipo: m.member_type, attivo: m.active,
        telefono: m.phone, email: m.email, problemi: problemiSocio(m, oggi),
      })),
    };
  },
};

const schedaSocio: Lettura = {
  nome: 'scheda_socio',
  titolo: 'Scheda socio',
  descrizione:
    'Tutto quello che serve su un socio: contatti, tessera e certificato, lift residui per disciplina, abbonamenti, debiti aperti, prossime prenotazioni, ultime uscite.',
  campi: { socio_id: { type: 'string', description: 'Id del socio, da cerca_socio' } },
  obbligatori: ['socio_id'],
  async leggi(c, a) {
    const socio = id(a.socio_id, 'socio_id');
    const oggi = oggiItalia();
    const [m, lift, abb, debiti, pren, usc] = await Promise.all([
      c.supabase.from('members').select(
        'id, membership_number, first_name, last_name, member_type, active, phone, email, birth_date, is_minor, parent_first_name, parent_last_name, parent_phone, parent_email, expires_at, medical_cert_received, medical_cert_expires_at, notes'
      ).eq('id', socio).limit(1),
      c.supabase.from('member_lift_balances').select('discipline, lifts_remaining, lifts_total').eq('member_id', socio),
      c.supabase.from('member_active_subscriptions').select('service_name_snapshot, discipline, valid_until').eq('member_id', socio),
      c.supabase.from('member_open_debts').select('movement_date, description, amount_due').eq('member_id', socio).order('movement_date').limit(100),
      c.supabase.from('bookings_with_member').select('*').eq('member_id', socio).gte('booking_date', oggi)
        .in('status', ['pending', 'assigned']).order('booking_date').limit(50),
      c.supabase.from('outing_participants').select('participation_type, rental_type, created_at, outings(code, outing_date, status, discipline)')
        .eq('member_id', socio).order('created_at', { ascending: false }).limit(10),
    ]);
    const s = dati<any[]>(m)[0];
    if (!s) throw new ErroreAgente('Socio non trovato');
    const aperti = dati<any[]>(debiti);
    return {
      socio_id: s.id, tessera: s.membership_number, nome: nomeDi(s), tipo: s.member_type, attivo: s.active,
      telefono: s.phone, email: s.email, data_nascita: s.birth_date,
      ...(s.is_minor ? { genitore: { nome: `${s.parent_first_name ?? ''} ${s.parent_last_name ?? ''}`.trim(), telefono: s.parent_phone, email: s.parent_email } } : {}),
      tessera_scade_il: s.expires_at, certificato_consegnato: s.medical_cert_received, certificato_scade_il: s.medical_cert_expires_at,
      problemi: problemiSocio(s, oggi), note: s.notes,
      lift_residui: dati<any[]>(lift).map((l) => ({ disciplina: l.discipline, residui: l.lifts_remaining, comprati: l.lifts_total })),
      abbonamenti: dati<any[]>(abb).map((x) => ({ nome: x.service_name_snapshot, disciplina: x.discipline, fino_al: x.valid_until })),
      debiti_aperti: aperti.map((d) => ({ del: d.movement_date, per: d.description, euro: Number(d.amount_due) })),
      totale_da_pagare_euro: Number(aperti.reduce((t, d) => t + Number(d.amount_due), 0).toFixed(2)),
      prossime_prenotazioni: dati<any[]>(pren).map((b) => ({ prenotazione_id: b.id, giorno: b.booking_date, sessione: b.template_name, stato: statoPrenotazione(b) })),
      ultime_uscite: dati<any[]>(usc).map((p) => ({
        codice: p.outings?.code, giorno: p.outings?.outing_date, stato: p.outings?.status, disciplina: p.outings?.discipline, tipo: p.participation_type, noleggio: p.rental_type,
      })),
      link: `${c.base}/soci/${s.id}`,
    };
  },
};

const daIncassare: Lettura = {
  nome: 'da_incassare',
  titolo: 'Da incassare',
  descrizione: 'I soci con debiti aperti, dal piu\' alto. Gli incassi si registrano dal gestionale, nella scheda del socio.',
  campi: {},
  async leggi(c) {
    const r = dati<any[]>(await c.supabase.from('member_wallets')
      .select('member_id, first_name, last_name, membership_number, total_outstanding, open_debts_count')
      .gt('total_outstanding', 0).order('total_outstanding', { ascending: false }).limit(200));
    return {
      soci: r.map((m) => ({
        socio_id: m.member_id, nome: nomeDi(m), tessera: m.membership_number, euro: Number(m.total_outstanding),
        voci: m.open_debts_count, link: `${c.base}/soci/${m.member_id}`,
      })),
      totale_euro: Number(r.reduce((t, m) => t + Number(m.total_outstanding), 0).toFixed(2)),
    };
  },
};

const scadenze: Lettura = {
  nome: 'scadenze',
  titolo: 'Tessere e certificati in scadenza',
  descrizione: 'I soci attivi con tessera o certificato medico scaduti o in scadenza entro un numero di giorni (predefinito 30), con i contatti.',
  campi: { giorni: { type: 'integer', minimum: 0, maximum: 180, description: 'Entro quanti giorni, predefinito 30' } },
  async leggi(c, a) {
    const n = a.giorni === undefined ? 30 : Number(a.giorni);
    if (!Number.isInteger(n) || n < 0 || n > 180) throw new ErroreAgente('giorni: un numero da 0 a 180');
    const oggi = oggiItalia(), fino = piuGiorni(oggi, n);
    const campi = 'id, membership_number, first_name, last_name, phone, email, expires_at, medical_cert_expires_at';
    const [t, m] = await Promise.all([
      c.supabase.from('members').select(campi).eq('active', true).lte('expires_at', fino).order('expires_at').limit(300),
      c.supabase.from('members').select(campi).eq('active', true).eq('medical_cert_received', true)
        .lte('medical_cert_expires_at', fino).order('medical_cert_expires_at').limit(300),
    ]);
    const vedi = (k: string) => (s: any) => ({
      socio_id: s.id, nome: nomeDi(s), tessera: s.membership_number, telefono: s.phone, email: s.email,
      scade_il: s[k], gia_scaduto: s[k] < oggi,
    });
    return {
      oggi, fino_al: fino,
      tessere: dati<any[]>(t).map(vedi('expires_at')),
      certificati: dati<any[]>(m).map(vedi('medical_cert_expires_at')),
    };
  },
};

const risorse: Lettura = {
  nome: 'risorse',
  titolo: 'Sessioni, barche, istruttori e listino',
  descrizione: 'Gli id di sessioni, barche e istruttori attivi, da usare negli altri strumenti, e il listino.',
  campi: {},
  async leggi(c) {
    const [s, b, i, l] = await Promise.all([
      c.supabase.from('session_templates').select('id, name, discipline, wind_session, default_departure_time, default_return_time').eq('is_active', true).order('sort_order'),
      c.supabase.from('boats').select('id, name, capacity').eq('active', true).order('name'),
      c.supabase.from('instructors').select('id, first_name, last_name, role').eq('active', true).order('last_name'),
      c.supabase.from('services').select('name, unit_price, discipline').eq('is_active', true).order('name'),
    ]);
    return {
      sessioni: dati<any[]>(s).map((x) => ({
        sessione_id: x.id, nome: x.name, disciplina: x.discipline, vento: x.wind_session,
        partenza: hhmm(x.default_departure_time), rientro: hhmm(x.default_return_time),
      })),
      barche: dati<any[]>(b).map((x) => ({ barca_id: x.id, nome: x.name, capienza: x.capacity })),
      istruttori: dati<any[]>(i).map((x) => ({ istruttore_id: x.id, nome: nomeDi(x), ruolo: x.role })),
      listino: dati<any[]>(l).map((x) => ({ nome: x.name, euro: Number(x.unit_price), disciplina: x.discipline })),
    };
  },
};

export const LETTURE: Lettura[] = [
  situazione, planning, richieste, cercaSocio, schedaSocio, daIncassare, scadenze, risorse,
];
