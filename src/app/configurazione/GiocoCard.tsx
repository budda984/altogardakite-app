import Link from 'next/link';
import { ChevronRight, Gamepad2 } from 'lucide-react';

// Unico ingresso alla pagina del gioco: di proposito non e' nel menu.
export default function GiocoCard() {
  return (
    <Link
      href="/gioco"
      className="flex items-center justify-between gap-4 bg-bg-surface border border-border rounded-lg p-5 mb-6 hover:border-accent transition-colors"
    >
      <div>
        <h2 className="font-display text-lg font-semibold tracking-tight flex items-center gap-2">
          <Gamepad2 className="h-4 w-4 text-accent" /> Gioco
        </h2>
        <p className="text-xs text-text-muted mt-1">
          Extra dei soci e frasi dell&apos;istruttore nel gioco di kite.
        </p>
      </div>
      <ChevronRight className="h-5 w-5 text-text-muted shrink-0" />
    </Link>
  );
}
