/**
 * Rubrica dei soci — Circolo Altogarda Kite ASD
 *
 * Da incollare in script.google.com, con l'account Google del circolo.
 * Riceve dal gestionale l'elenco dei soci e tiene allineati i contatti del
 * gruppo "Soci AGK". Non tocca nessun contatto fuori da quel gruppo.
 *
 * Serve il servizio avanzato "People API" (Servizi > + > People API).
 * La prima volta eseguire inizia(): crea la parola segreta e la scrive nel log.
 */

var GRUPPO = 'Soci AGK';

function inizia() {
  var p = PropertiesService.getScriptProperties();
  if (!p.getProperty('SEGRETO')) {
    p.setProperty('SEGRETO', (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, ''));
  }
  trovaGruppo_();
  Logger.log('Parola segreta (va su Vercel, in CRON_SECRET): ' + p.getProperty('SEGRETO'));
}

function doPost(e) {
  var esito;
  var lucchetto = LockService.getScriptLock();
  try {
    var r = JSON.parse(e.postData.contents);
    var segreto = PropertiesService.getScriptProperties().getProperty('SEGRETO');
    if (!segreto || r.segreto !== segreto) throw new Error('Parola segreta sbagliata');
    if (!lucchetto.tryLock(20000)) throw new Error('Un altro aggiornamento è in corso: riprova tra un minuto');
    if (r.azione === 'stato') esito = stato_(r);
    else if (r.azione === 'sincronizza') esito = sincronizza_(r);
    else throw new Error('Azione sconosciuta');
    esito.ok = true;
  } catch (err) {
    esito = { ok: false, errore: String((err && err.message) || err) };
  } finally {
    lucchetto.releaseLock();
  }
  return ContentService.createTextOutput(JSON.stringify(esito)).setMimeType(ContentService.MimeType.JSON);
}

function stato_(r) {
  var nostri = leggiContatti_(trovaGruppo_()).nostri;
  return {
    totale: nostri.length,
    inBarca: nostri.filter(function (c) { return haPrefisso_(c.nome, r.prefisso); }).length,
    giorno: PropertiesService.getScriptProperties().getProperty('GIORNO') || null,
  };
}

/**
 * r.contatti:   [{ telefono: '39347...', nome: 'Marco Rossi', barca: true|false }]
 * r.prefisso:   parola davanti al nome di chi e' in barca
 * r.giorno:     se c'e', i segni si rifanno da capo secondo "barca"
 * r.mantieniDa: senza r.giorno, i segni restano solo se il giorno preparato
 *               e' uguale o successivo a questa data; altrimenti si tolgono
 */
function sincronizza_(r) {
  if (!r.contatti || !r.contatti.length) throw new Error('Elenco vuoto: non tocco niente');
  if (!r.prefisso) throw new Error('Manca il prefisso');
  var p = PropertiesService.getScriptProperties();
  var gruppo = trovaGruppo_();
  var letti = leggiContatti_(gruppo);
  var preparato = p.getProperty('GIORNO') || '';
  var tieniSegni = !r.giorno && preparato !== '' && preparato >= r.mantieniDa;

  var perNumero = {};
  var daEliminare = [];
  letti.nostri.forEach(function (c) {
    // stesso numero due volte nel gruppo: ne resta uno
    if (!c.telefono || perNumero[c.telefono]) daEliminare.push(c.id);
    else perNumero[c.telefono] = c;
  });

  var daCreare = [];
  var daCambiare = [];
  var voluti = {};
  var codeNumeri = {};
  var inBarca = 0;
  r.contatti.forEach(function (v) {
    if (voluti[v.telefono]) return;
    voluti[v.telefono] = true;
    codeNumeri[v.telefono.slice(-9)] = true;
    var c = perNumero[v.telefono];
    var segnato = r.giorno ? v.barca === true : tieniSegni && !!c && haPrefisso_(c.nome, r.prefisso);
    if (segnato) inBarca++;
    var nome = segnato ? r.prefisso + ' ' + v.nome : v.nome;
    if (!c) daCreare.push({ telefono: v.telefono, nome: nome });
    else if (c.nome !== nome) daCambiare.push({ id: c.id, etag: c.etag, nome: nome });
  });
  Object.keys(perNumero).forEach(function (n) {
    if (!voluti[n]) daEliminare.push(perNumero[n].id);
  });

  // Freno: un elenco monco non deve svuotare la rubrica.
  if (letti.nostri.length >= 20 && daEliminare.length > letti.nostri.length / 2) {
    throw new Error('Verrebbero eliminati ' + daEliminare.length + ' contatti su ' + letti.nostri.length + ': mi fermo');
  }

  if (r.giorno) p.setProperty('GIORNO', r.giorno);

  aBlocchi_(daCreare, 200, function (blocco) {
    People.People.batchCreateContacts({
      readMask: 'names',
      contacts: blocco.map(function (c) {
        return {
          contactPerson: {
            names: [{ givenName: c.nome }],
            phoneNumbers: [{ value: '+' + c.telefono, type: 'mobile' }],
            memberships: [
              { contactGroupMembership: { contactGroupResourceName: gruppo } },
              // senza questo il telefono non li scarica
              { contactGroupMembership: { contactGroupResourceName: 'contactGroups/myContacts' } },
            ],
          },
        };
      }),
    });
  });
  aBlocchi_(daCambiare, 200, function (blocco) {
    var contacts = {};
    blocco.forEach(function (c) { contacts[c.id] = { etag: c.etag, names: [{ givenName: c.nome }] }; });
    People.People.batchUpdateContacts({ contacts: contacts, updateMask: 'names', readMask: 'names' });
  });
  aBlocchi_(daEliminare, 500, function (blocco) {
    People.People.batchDeleteContacts({ resourceNames: blocco });
  });

  return {
    totale: Object.keys(voluti).length,
    creati: daCreare.length,
    aggiornati: daCambiare.length,
    eliminati: daEliminare.length,
    inBarca: inBarca,
    // stesso numero salvato a mano fuori dal gruppo: WhatsApp potrebbe mostrare quel nome
    // (si confrontano le ultime 9 cifre: a mano spesso si scrive senza prefisso)
    doppi: letti.altri.filter(function (c) {
      return c.telefono.length >= 9 && codeNumeri[c.telefono.slice(-9)];
    }).map(function (c) { return c.nome; }),
  };
}

function haPrefisso_(nome, prefisso) {
  return !!prefisso && nome.indexOf(prefisso + ' ') === 0;
}

function aBlocchi_(elenco, quanti, fai) {
  for (var i = 0; i < elenco.length; i += quanti) fai(elenco.slice(i, i + quanti));
}

function trovaGruppo_() {
  var pagina;
  do {
    var r = People.ContactGroups.list({ pageSize: 200, pageToken: pagina });
    var g = (r.contactGroups || []).filter(function (x) {
      return x.name === GRUPPO && x.groupType === 'USER_CONTACT_GROUP';
    })[0];
    if (g) return g.resourceName;
    pagina = r.nextPageToken;
  } while (pagina);
  return People.ContactGroups.create({ contactGroup: { name: GRUPPO } }).resourceName;
}

function leggiContatti_(gruppo) {
  var nostri = [];
  var altri = [];
  var pagina;
  do {
    var r = People.People.Connections.list('people/me', {
      personFields: 'names,phoneNumbers,memberships',
      pageSize: 1000,
      pageToken: pagina,
    });
    (r.connections || []).forEach(function (c) {
      var dentro = (c.memberships || []).some(function (m) {
        return m.contactGroupMembership && m.contactGroupMembership.contactGroupResourceName === gruppo;
      });
      var tel = c.phoneNumbers && c.phoneNumbers[0] ? c.phoneNumbers[0].value : '';
      (dentro ? nostri : altri).push({
        id: c.resourceName,
        etag: c.etag,
        nome: c.names && c.names[0] ? c.names[0].displayName || '' : '',
        telefono: String(tel || '').replace(/\D/g, ''),
      });
    });
    pagina = r.nextPageToken;
  } while (pagina);
  return { nostri: nostri, altri: altri };
}
