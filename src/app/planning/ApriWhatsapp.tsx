'use client';

import { useState } from 'react';
import { MessageCircle } from 'lucide-react';
import { Input } from '@/components/ui/Input';
import { linkAppWhatsapp, normalizePhone } from '@/lib/whatsapp';

const CHIAVE = 'agk.mio-whatsapp';
const leggi = () => { try { return localStorage.getItem(CHIAVE) ?? ''; } catch { return ''; } };

/**
 * Su Android WhatsApp non si lascia aprire e basta: serve una chat. Si usa quella
 * con se stessi, col numero chiesto una volta e tenuto solo su questo telefono.
 */
export default function ApriWhatsapp({ numero }: { numero: string }) {
  const [mio, setMio] = useState(leggi);
  const [chiedi, setChiedi] = useState(false);
  const android = /android/i.test(navigator.userAgent);
  const valido = normalizePhone(mio);
  const manca = android && !valido;

  function scrivi(v: string) {
    setMio(v);
    try { localStorage.setItem(CHIAVE, v); } catch { /* vale per questa volta */ }
  }

  return (
    <div className="space-y-2">
      <a
        href={manca ? undefined : linkAppWhatsapp(android ? valido : null)}
        role="button"
        tabIndex={0}
        onClick={() => { if (manca) setChiedi(true); }}
        className="flex w-full items-center justify-center gap-2 rounded-md border border-border bg-bg-elevated px-4 py-2 text-sm font-medium cursor-pointer hover:border-accent"
      >
        <MessageCircle className="h-4 w-4 mr-2" />
        {numero}Apri WhatsApp
      </a>
      {android && (chiedi ? (
        <>
          <Input
            label="Il tuo numero WhatsApp"
            type="tel"
            placeholder="347 1234567"
            value={mio}
            onChange={(e) => scrivi(e.target.value)}
          />
          <p className="text-xs text-text-muted">Resta solo su questo telefono. Poi premi di nuovo Apri WhatsApp.</p>
        </>
      ) : valido && (
        <p className="text-xs text-text-muted">
          Si apre la chat con te stesso: tocca la freccia in alto per andare alle chat.{' '}
          <button type="button" onClick={() => setChiedi(true)} className="underline">Cambia numero</button>
        </p>
      ))}
    </div>
  );
}
