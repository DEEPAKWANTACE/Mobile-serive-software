/** Pieces shared by the Stock Ledger and Stock Transfers lists. */

const ZONE = 'Asia/Kolkata';
/** Business day of an instant, YYYY-MM-DD. */
export const dayOf = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: ZONE });
export const timeOf = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { timeZone: ZONE, hour: 'numeric', minute: '2-digit', hour12: true });

/** "Today", "Yesterday" or "Mon, 14 Dec 2026". */
export function dayLabel(day: string) {
  const now = Date.now();
  const date = new Date(`${day}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  if (day === dayOf(new Date(now).toISOString())) return `Today · ${date}`;
  if (day === dayOf(new Date(now - 86_400_000).toISOString())) return `Yesterday · ${date}`;
  return date;
}

/** Name, code, colour and phone of the part an entry is about; with `onClick` the name is a button. */
export function LogPart({ part, onClick, label }: {
  part: { code: string; name: string; color: string | null; brand: string | null; model: string | null };
  onClick?: () => void;
  label?: string;
}) {
  const name = <span className="line-clamp-2 font-medium break-words text-slate-900">{part.name}</span>;
  return (
    <div className="min-w-0 [grid-area:prod]">
      {onClick ? <button type="button" onClick={onClick} title={label} className="block max-w-full text-left underline-offset-4 hover:underline">{name}</button> : name}
      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
        <span className="max-w-full rounded bg-slate-100 px-1.5 py-0.5 font-mono font-semibold break-all text-slate-700">{part.code}</span>
        {part.color && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-slate-700">{part.color}</span>}
        {part.brand && <span className="text-slate-500">{part.brand} {part.model}</span>}
      </div>
    </div>
  );
}
