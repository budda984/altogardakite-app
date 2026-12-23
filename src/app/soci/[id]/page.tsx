import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, Mail, Phone, MapPin, Calendar, CheckCircle2, AlertTriangle, Heart, User as UserIcon, Wind, MessageCircle, CalendarClock, Clock } from 'lucide-react';
import { createClient } from '@/lib/supabase/server';
import { getAuth } from '@/lib/auth';
import { formatDate, calcAge } from '@/lib/utils';
import { normalizePhone } from '@/lib/whatsapp';
import NotificaSocio from './NotificaSocio';
import AccessoPortale from './AccessoPortale';
import { Card } from '@/components/ui/Card';
import MemberWalletPanel from '@/components/MemberWalletPanel';
import MemberActions from '@/components/MemberActions';
import { MEMBER_TYPE_LABELS, PARTICIPATION_LABELS } from '@/lib/types';
import { oggiItalia } from '@/lib/dataLocale';

export default async function MemberDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ registered?: string }>;
}) {
  const { id } = await params;
  const { registered } = await searchParams;

  const supabase = await createClient();
  const { data: member } = await supabase
    .from('members')
    .select('*')
    .eq('id', id)
    .single();

  if (!member) notFound();

  const auth = await getAuth();

  // Prenotazioni da oggi in avanti: quelle "in corso" che interessano allo staff.
  const oggi = oggiItalia();

  // Corsi e uscite del socio
  const [
    { data: courses },
    { data: outings },
    { data: prenotazioni },
    { data: tutteUscite },
    { data: accesso },
  ] = await Promise.all([
    supabase
      .from('courses')
      .select('*')
      .eq('member_id', id)
      .order('start_date', { ascending: false }),
    supabase
      .from('outing_participants')
      .select('id, participation_type, rental_type, outings(id, outing_date, boats(name))')
      .eq('member_id', id)
      .order('outings(outing_date)', { ascending: false })
      .limit(10),
    supabase
      .from('bookings_with_member')
      .select('id, booking_date, status, is_waitlist, source, template_name, template_wind_session')
      .eq('member_id', id)
      .gte('booking_date', oggi)
      .order('booking_date', { ascending: true }),
    // Tutte le partecipazioni, campi minimi: servono solo per i conteggi.
    supabase
      .from('outing_participants')
      .select('participation_type, outings(outing_date, status)')
      .eq('member_id', id),
    supabase
      .schema('portale')
      .from('accessi')
      .select('completato_il')
      .eq('member_id', id)
      .maybeSingle(),
  ]);

  // ── Riepilogo attivita' ───────────────────────────────────────────────────
  // Contiamo solo le uscite chiuse: bozze e annullate non sono attivita' svolta.
  type Part = { participation_type: string; outings: { outing_date: string; status: string } | null };
  const svolte = ((tutteUscite || []) as unknown as Part[]).filter(
    (p) => p.outings?.status === 'chiusa'
  );
  const annoCorrente = new Date().getFullYear();
  const usciteAnno = svolte.filter(
    (p) => new Date(p.outings!.outing_date).getFullYear() === annoCorrente
  ).length;
  const perTipo: Record<string, number> = {};
  svolte.forEach((p) => {
    perTipo[p.participation_type] = (perTipo[p.participation_type] || 0) + 1;
  });
  const dateSvolte = svolte
    .map((p) => p.outings!.outing_date)
    .sort();
  const primaUscita = dateSvolte[0];
  const ultimaUscita = dateSvolte[dateSvolte.length - 1];

  return (
    <div className="p-4 lg:p-10 max-w-5xl">
      <Link
        href="/soci"
        className="inline-flex items-center gap-2 text-sm text-text-muted hover:text-accent mb-4"
      >
        <ArrowLeft className="h-4 w-4" /> Tutti i soci
      </Link>

      {registered && (
        <div className="bg-success/10 border border-success/30 text-success p-4 rounded-md mb-6 flex gap-3 items-center">
          <CheckCircle2 className="h-5 w-5 flex-shrink-0" />
          <div>
            <div className="font-medium">Socio registrato con successo</div>
            <div className="text-xs text-success/80">Tessera #{member.membership_number}</div>
          </div>
        </div>
      )}

      <header className="mb-8">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <div className="text-xs uppercase tracking-widest text-text-dim mb-1">
              Socio #{member.membership_number}
            </div>
            <h1 className="font-display text-3xl lg:text-4xl font-bold tracking-tightest">
              {member.first_name} {member.last_name}
            </h1>
          </div>
          <MemberActions member={member} isAdmin={auth?.isAdmin || false} />
        </div>
        <div className="flex flex-wrap gap-4 mt-3 text-sm text-text-muted">
          {calcAge(member.birth_date) !== null && (
            <span className="flex items-center gap-1.5">
              <Calendar className="h-4 w-4" />
              {calcAge(member.birth_date)} anni
              {member.is_minor && <span className="text-warning text-xs">(minore)</span>}
            </span>
          )}
          {member.email && (
            <a href={`mailto:${member.email}`} className="flex items-center gap-1.5 hover:text-accent">
              <Mail className="h-4 w-4" /> {member.email}
            </a>
          )}
          {member.phone && (
            <a href={`tel:${member.phone}`} className="flex items-center gap-1.5 hover:text-accent">
              <Phone className="h-4 w-4" /> {member.phone}
            </a>
          )}
          {member.phone && normalizePhone(member.phone) && (
            <a
              href={`https://wa.me/${normalizePhone(member.phone)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/25 hover:bg-emerald-500/20 transition-colors"
            >
              <MessageCircle className="h-4 w-4" /> WhatsApp
            </a>
          )}
          <NotificaSocio memberId={member.id} />
        </div>

        {/* Riga tessera + certificato medico */}
        <div className="flex flex-wrap gap-2 mt-4">
          {/* Tipo socio + scadenza tessera */}
          {(() => {
            const today = new Date().toISOString().slice(0, 10);
            const in30 = new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString().slice(0, 10);
            const expired = member.expires_at && member.expires_at < today;
            const expiringSoon = member.expires_at && member.expires_at >= today && member.expires_at <= in30;
            return (
              <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs ${
                expired ? 'bg-red-500/10 text-red-400 border border-red-500/30' :
                expiringSoon ? 'bg-amber-500/10 text-amber-400 border border-amber-500/30' :
                'bg-accent/10 text-accent border border-accent/30'
              }`}>
                {member.member_type === 'sostenitore' && <Heart className="h-3 w-3" />}
                {member.member_type === 'normale' && <UserIcon className="h-3 w-3" />}
                {member.member_type === 'con_lift' && <Wind className="h-3 w-3" />}
                <span className="font-medium">{MEMBER_TYPE_LABELS[member.member_type as keyof typeof MEMBER_TYPE_LABELS]}</span>
                {member.expires_at ? (
                  <span className="text-text-dim">
                    · {expired ? 'scaduta' : 'scade'} {formatDate(member.expires_at)}
                  </span>
                ) : (
                  <span className="text-text-dim">· tessera non attivata</span>
                )}
              </span>
            );
          })()}

          {/* Certificato medico (solo per non-sostenitori) */}
          {member.member_type !== 'sostenitore' && (() => {
            const today = new Date().toISOString().slice(0, 10);
            const in30 = new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString().slice(0, 10);
            if (!member.medical_cert_received) {
              return (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs bg-amber-500/10 text-amber-400 border border-amber-500/30">
                  <AlertTriangle className="h-3 w-3" />
                  Certificato medico mancante
                </span>
              );
            }
            const expDate = member.medical_cert_expires_at;
            const expired = expDate && expDate < today;
            const expiringSoon = expDate && expDate >= today && expDate <= in30;
            return (
              <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs ${
                expired ? 'bg-red-500/10 text-red-400 border border-red-500/30' :
                expiringSoon ? 'bg-amber-500/10 text-amber-400 border border-amber-500/30' :
                'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30'
              }`}>
                <CheckCircle2 className="h-3 w-3" />
                Certificato medico
                {expDate && (
                  <span className="text-text-dim">
                    · {expired ? 'scaduto' : 'scade'} {formatDate(expDate)}
                  </span>
                )}
              </span>
            );
          })()}
        </div>
      </header>

      {/* Servizi e pagamenti */}
      <div className="mb-6">
        <MemberWalletPanel memberId={id} />
      </div>

      <div className="grid lg:grid-cols-2 gap-6">
        {/* Anagrafica */}
        <Card title="Anagrafica">
          <dl className="space-y-3 text-sm">
            <Row label="Nato/a">
              {formatDate(member.birth_date)}
              {member.birth_place && ` a ${member.birth_place}`}
              {member.birth_province && ` (${member.birth_province})`}
            </Row>
            <Row label="Codice fiscale" mono>{member.fiscal_code}</Row>
            <Row label="Residenza">
              <div className="flex items-start gap-1.5">
                <MapPin className="h-4 w-4 text-text-dim flex-shrink-0 mt-0.5" />
                <div>
                  {member.address_street} {member.address_number}<br />
                  {member.cap} {member.city}
                </div>
              </div>
            </Row>
          </dl>

          {member.is_minor && (
            <div className="mt-6 pt-6 border-t border-border">
              <div className="text-xs uppercase tracking-widest text-text-dim mb-3">
                Genitore esercente la potesta
              </div>
              <dl className="space-y-3 text-sm">
                <Row label="Nome">{member.parent_first_name} {member.parent_last_name}</Row>
                <Row label="Codice fiscale" mono>{member.parent_fiscal_code}</Row>
                <Row label="Cellulare">{member.parent_phone}</Row>
                {member.parent_email && <Row label="Email">{member.parent_email}</Row>}
              </dl>
            </div>
          )}
        </Card>

        <Card title="Accesso al portale">
          <AccessoPortale
            memberId={member.id}
            stato={!accesso ? 'assente' : accesso.completato_il ? 'attivo' : 'da_completare'}
            haEmail={Boolean(member.email || (member.is_minor && member.parent_email))}
          />
        </Card>

        {/* Corsi */}
        <Card title={`Prenotazioni in corso ${prenotazioni?.length ? `(${prenotazioni.length})` : ''}`}>
          {prenotazioni && prenotazioni.length > 0 ? (
            <ul className="space-y-3 text-sm">
              {prenotazioni.map((p) => {
                const inAttesa = p.status === 'da_approvare';
                const rifiutata = p.status === 'rifiutata';
                return (
                  <li key={p.id} className="flex items-center justify-between gap-3">
                    <div>
                      <div className="font-medium flex items-center gap-1.5">
                        <CalendarClock className="h-3.5 w-3.5 text-text-dim" />
                        {formatDate(p.booking_date)}
                      </div>
                      <div className="text-xs text-text-muted">
                        {p.template_name || p.template_wind_session || 'Sessione'}
                        {p.source === 'portale' && ' • dal portale'}
                      </div>
                    </div>
                    {p.is_waitlist ? (
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-bg-elevated text-text-muted border border-border inline-flex items-center gap-1">
                        <Clock className="h-3 w-3" /> Lista d&apos;attesa
                      </span>
                    ) : inAttesa ? (
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-500 border border-amber-500/25">
                        Da approvare
                      </span>
                    ) : rifiutata ? (
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-bg-elevated text-text-dim border border-border">
                        Rifiutata
                      </span>
                    ) : (
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-success/15 text-success border border-success/25">
                        Confermata
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="text-sm text-text-muted">Nessuna prenotazione futura.</div>
          )}
        </Card>

        <Card title={`Corsi ${courses?.length ? `(${courses.length})` : ''}`}>
          {courses && courses.length > 0 ? (
            <ul className="space-y-3 text-sm">
              {courses.map((c) => (
                <li key={c.id} className="flex items-center justify-between">
                  <div>
                    <div className="font-medium capitalize">{c.course_type.replace('_', ' ')}</div>
                    <div className="text-xs text-text-muted">
                      Dal {formatDate(c.start_date)} • {c.hours_completed}/{c.hours_total}h
                    </div>
                  </div>
                  <span className="text-xs text-text-muted capitalize">{c.status}</span>
                </li>
              ))}
            </ul>
          ) : (
            <div className="text-sm text-text-muted">Nessun corso registrato.</div>
          )}
        </Card>

        {/* Uscite */}
        <Card title="Riepilogo attività">
          {svolte.length > 0 ? (
            <>
              <div className="grid grid-cols-2 gap-3 mb-4">
                <div className="bg-bg-elevated border border-border rounded-md p-3">
                  <div className="text-2xl font-bold text-text">{svolte.length}</div>
                  <div className="text-xs text-text-muted mt-0.5">
                    uscite in totale
                  </div>
                </div>
                <div className="bg-bg-elevated border border-border rounded-md p-3">
                  <div className="text-2xl font-bold text-text">{usciteAnno}</div>
                  <div className="text-xs text-text-muted mt-0.5">
                    nel {annoCorrente}
                  </div>
                </div>
              </div>

              <dl className="space-y-2 text-sm">
                {Object.entries(perTipo)
                  .sort((a, b) => b[1] - a[1])
                  .map(([tipo, n]) => (
                    <div key={tipo} className="flex items-center justify-between">
                      <dt className="text-text-muted">
                        {PARTICIPATION_LABELS[tipo as keyof typeof PARTICIPATION_LABELS] || tipo}
                      </dt>
                      <dd className="font-mono text-text">{n}</dd>
                    </div>
                  ))}
                {primaUscita && (
                  <div className="flex items-center justify-between pt-2 border-t border-border">
                    <dt className="text-text-muted text-xs">Prima uscita</dt>
                    <dd className="text-xs text-text">{formatDate(primaUscita)}</dd>
                  </div>
                )}
                {ultimaUscita && (
                  <div className="flex items-center justify-between">
                    <dt className="text-text-muted text-xs">Ultima uscita</dt>
                    <dd className="text-xs text-text">{formatDate(ultimaUscita)}</dd>
                  </div>
                )}
              </dl>
            </>
          ) : (
            <div className="text-sm text-text-muted">
              Nessuna uscita conclusa finora.
            </div>
          )}
        </Card>

        <Card title="Ultime uscite">
          {outings && outings.length > 0 ? (
            <ul className="space-y-2 text-sm">
              {outings.map((p: any) => (
                <li key={p.id} className="flex items-center justify-between text-text-muted">
                  <span>
                    {formatDate(p.outings.outing_date)} —{' '}
                    <span className="text-text">{p.outings.boats.name}</span>
                  </span>
                  <span className="text-xs capitalize">{p.participation_type.replace('_', ' ')}</span>
                </li>
              ))}
            </ul>
          ) : (
            <div className="text-sm text-text-muted">Nessuna uscita registrata.</div>
          )}
        </Card>
      </div>
    </div>
  );
}

function Row({ label, children, mono }: { label: string; children: React.ReactNode; mono?: boolean }) {
  return (
    <div className="grid grid-cols-[110px_1fr] gap-3">
      <dt className="text-text-dim text-xs uppercase tracking-wider pt-0.5">{label}</dt>
      <dd className={mono ? 'font-mono text-sm' : ''}>{children}</dd>
    </div>
  );
}
