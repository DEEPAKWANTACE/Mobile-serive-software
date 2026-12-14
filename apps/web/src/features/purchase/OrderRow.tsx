import { Link } from 'react-router';
import { Ban, ChevronRight, CircleSlash, Download, FileText, MessageSquare, Pencil, SearchCheck, PackageCheck, Send, Truck } from 'lucide-react';
import { PO_STATUS_LABELS, PO_TYPED_CODE, type PurchaseOrderDto } from '@msm/shared';
import { Button } from '@/components/ui/Button';
import { IconAction } from '@/components/ui/IconAction';
import { formatCurrency, formatDate, formatDateTime, timeAgo } from '@/lib/format';
import { exportChallan, printChallan, SUPPLY_LINE_STATUS } from './challan';
import { PoStageBadge } from './PoStageBadge';

export type OrderAction = 'send' | 'accept' | 'supply' | 'reject' | 'close' | 'remark';
export type Line = PurchaseOrderDto['lines'][number];

const SOURCE = { AUTO_JOB: 'From a job', MANUAL: 'Picked parts', CONSUMPTION: 'From parts used' } as const;
const partText = (l: Line) => `${l.product}${l.color ? ` (${l.color})` : ''}`;

/** One purchase order as a row: what was ordered and how far it is, opening to its parts, challans and history. */
export function OrderRow({ order: po, isSupplier, isBranch, open, onToggle, tick, busy, onAction, onChoosePart }: {
  order: PurchaseOrderDto;
  isSupplier: boolean;
  isBranch: boolean;
  open: boolean;
  onToggle: () => void;
  tick?: { checked: boolean; onChange: () => void };
  /** The action being saved on this order, or "other" while another order is saving. */
  busy?: 'send' | 'accept' | 'other';
  onAction: (action: OrderAction) => void;
  /** Put a catalogue part in place of a typed line. */
  onChoosePart: (line: Line) => void;
}) {
  const ordered = po.progress.reduce((s, p) => s + p.ordered, 0);
  const supplied = po.progress.reduce((s, p) => s + Math.min(p.supplied, p.ordered), 0);
  const received = po.progress.reduce((s, p) => s + Math.min(p.received, p.ordered), 0);
  const typedIds = po.lines.filter((l) => l.partCode === PO_TYPED_CODE).map((l) => l.partId);
  const pending = po.progress.some((p) => p.pending > 0);
  const suppliable = po.progress.some((p) => p.pending > 0 && !typedIds.includes(p.partId));
  /** Typed on a job as free text: nothing can be dispatched until a catalogue part is chosen. */
  const typedLine = po.lines.find((l) => l.partCode === PO_TYPED_CODE);
  const onTheWay = po.supplies.some((s) => s.lines.some((l) => l.status === 'SENT'));
  const waiting = po.status === 'FORWARDED' || po.status === 'ACCEPTED' || po.status === 'UNAVAILABLE';
  const started = po.status === 'DISPATCHED' || po.status === 'PARTIALLY_RECEIVED';
  const canSupply = isSupplier && suppliable && (waiting || started);

  return (
    <>
      <div className="pl-row pl-log pl-acts" data-checked={tick?.checked || undefined}>
        <div className="[grid-area:chk]">{tick && <input type="checkbox" checked={tick.checked} onChange={tick.onChange} aria-label={`Select ${po.poNumber}`} className="block size-5 cursor-pointer accent-brand-600" />}</div>
        <button type="button" onClick={onToggle} aria-expanded={open} title={open ? 'Hide the details' : 'Show parts, challans and history'} className="min-w-0 text-left [grid-area:prod]">
          <span className="flex items-start gap-1.5">
            <ChevronRight className={`mt-0.5 size-5 shrink-0 text-brand-600 transition-transform duration-150 ${open ? 'rotate-90' : ''}`} aria-hidden />
            <span className="min-w-0">
              <span className="block font-mono text-sm font-semibold break-all text-slate-900">{po.poNumber}</span>
              <span className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
                <PoStageBadge stage={po.stage} />
                {po.job && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-amber-800">Job {po.job.jobNumber}</span>}
              </span>
              {isSupplier && <span className="mt-1 block text-xs text-slate-500">{po.branchName} ({po.branchCode})</span>}
            </span>
          </span>
        </button>
        <div className="min-w-0 text-sm [grid-area:cat]">
          {po.lines.slice(0, 2).map((l) => (
            <p key={l.partId} className="line-clamp-2 break-words">
              {l.partCode !== PO_TYPED_CODE && <span className="mr-1 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs font-semibold">{l.partCode}</span>}
              {partText(l)} <span className="text-slate-500">× {l.quantity}</span>
            </p>
          ))}
          {po.lines.length > 2 && <p className="text-xs text-slate-500">+ {po.lines.length - 2} more part{po.lines.length === 3 ? '' : 's'}</p>}
          {typedLine && <p className="text-xs text-amber-700">Typed request{po.job?.device ? ` for ${po.job.device}` : ''}: choose the catalogue part</p>}
          {po.lines.slice(0, 2).some((l) => l.typed) && <p className="text-xs break-words text-slate-500">Asked as “{po.lines.find((l) => l.typed)!.typed}”</p>}
          {po.note && po.source !== 'AUTO_JOB' && <p className="text-xs break-words text-slate-500">“{po.note}”</p>}
          {po.centralNote && <p className="text-xs font-medium break-words text-rose-700">Central Store: {po.centralNote}</p>}
        </div>
        <div className="max-sm:text-right [grid-area:stock]">
          <p className="text-xl leading-none font-semibold tabular-nums">{po.totalQuantity}</p>
          {po.totalAmount > 0 && <p className="mt-1 text-xs whitespace-nowrap text-slate-500">{formatCurrency(po.totalAmount)}</p>}
        </div>
        <div className="min-w-0 text-xs text-slate-500 [grid-area:price]">
          {supplied > 0 && (
            <div className="mb-1 max-w-56">
              <div className="h-1.5 overflow-hidden rounded-full bg-slate-200" role="img" aria-label={`${supplied} of ${ordered} sent, ${received} received`}>
                <div className="relative h-full bg-amber-500" style={{ width: `${(supplied / ordered) * 100}%` }}>
                  <div className="absolute inset-y-0 left-0 bg-emerald-600" style={{ width: `${(received / supplied) * 100}%` }} />
                </div>
              </div>
              <p className="mt-1">{supplied} of {ordered} sent · {received} received</p>
            </div>
          )}
          <p title={formatDateTime(po.forwardedAt ?? po.createdAt)}>{po.status === 'DRAFT' ? 'Saved' : 'Ordered'} {timeAgo(po.forwardedAt ?? po.createdAt)} ago · by {po.createdBy}</p>
        </div>
        <div className="pl-act">
          {isBranch && po.stage === 'DRAFT' && <Button className="h-9 px-3!" loading={busy === 'send'} disabled={!!busy} onClick={() => onAction('send')}><Send className="size-4" aria-hidden /> Send</Button>}
          {isBranch && onTheWay && (
            <Link to={`/store/transfers${isSupplier ? `?branchId=${po.branchId}` : ''}`} className="inline-flex h-9 items-center gap-2 rounded-md bg-brand-600 px-3 text-sm font-medium text-white transition-all duration-150 hover:bg-brand-700 active:scale-[0.97]">
              <PackageCheck className="size-4" aria-hidden /> Receive
            </Link>
          )}
          {isSupplier && (po.status === 'FORWARDED' || po.status === 'UNAVAILABLE') && <Button variant="secondary" className="h-9 px-3!" loading={busy === 'accept'} disabled={!!busy} onClick={() => onAction('accept')}>Accept</Button>}
          {typedLine && (waiting || started) && <Button variant={canSupply ? 'secondary' : 'primary'} className="h-9 px-3! whitespace-nowrap" onClick={() => onChoosePart(typedLine)}><SearchCheck className="size-4" aria-hidden /> Choose part</Button>}
          {canSupply && <Button className="h-9 px-3!" onClick={() => onAction('supply')}><Truck className="size-4" aria-hidden /> Supply</Button>}
          {isSupplier && (waiting || started) && (
            <span className="flex items-center">
              <IconAction icon={MessageSquare} label={waiting ? 'Reply or mark unavailable' : 'Message to the branch'} onClick={() => onAction('remark')} />
              {(po.status === 'FORWARDED' || po.status === 'ACCEPTED') && <IconAction icon={Ban} tone="danger" label="Reject order" onClick={() => onAction('reject')} />}
              {started && pending && <IconAction icon={CircleSlash} tone="danger" label="Close short: do not supply the rest" onClick={() => onAction('close')} />}
            </span>
          )}
        </div>
      </div>
      {open && <Details order={po} onChoosePart={waiting || started ? onChoosePart : undefined} />}
    </>
  );
}

function Details({ order: po, onChoosePart }: { order: PurchaseOrderDto; onChoosePart?: (line: Line) => void }) {
  const progress = new Map(po.progress.map((p) => [p.partId, p]));
  const number = (label: string, value: number, tone = '') => (
    <span className="text-xs whitespace-nowrap text-slate-500">{label} <b className={`tabular-nums ${tone || 'text-slate-900'}`}>{value}</b></span>
  );
  return (
    <div className="pl-detail space-y-4 text-sm">
      <section>
        <h3 className="mb-1.5 text-xs font-semibold tracking-wide text-slate-500 uppercase">Parts</h3>
        <ul className="divide-y divide-slate-200">
          {po.lines.map((l) => {
            const p = progress.get(l.partId);
            return (
              <li key={l.partId} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2">
                <span className="min-w-0 flex-1 basis-60 break-words">
                  {l.partCode !== PO_TYPED_CODE && <span className="mr-1.5 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs font-semibold">{l.partCode}</span>}
                  <span className="font-medium">{partText(l)}</span>
                  <span className="text-xs text-slate-500">{[`${l.brand ?? ''} ${l.model ?? ''}`.trim(), [l.category, l.subcategory].filter(Boolean).join(' › ')].filter(Boolean).map((v) => ` · ${v}`).join('')}</span>
                  {l.typed && <span className="block text-xs text-slate-500">Asked as “{l.typed}”</span>}
                </span>
                <span className="flex flex-wrap gap-x-4 gap-y-1">
                  {number('Ordered', l.quantity)}
                  {number('Sent', p?.supplied ?? 0)}
                  {number('Received', p?.received ?? 0, p?.received ? 'text-emerald-700' : '')}
                  {number('Pending', p?.pending ?? l.quantity, p?.pending ? 'text-amber-700' : '')}
                  {onChoosePart && (l.typed !== undefined || l.partCode === PO_TYPED_CODE) && !p?.supplied && (
                    <button type="button" onClick={() => onChoosePart(l)} className="inline-flex items-center gap-1 text-xs font-medium text-brand-600 hover:underline"><Pencil className="size-3" aria-hidden /> {l.typed === undefined ? 'Choose part' : 'Change part'}</button>
                  )}
                  {l.amount > 0 && <span className="text-xs whitespace-nowrap text-slate-500">{formatCurrency(l.unitCost)} each</span>}
                </span>
              </li>
            );
          })}
        </ul>
      </section>

      {po.supplies.length > 0 && (
        <section>
          <h3 className="mb-1.5 text-xs font-semibold tracking-wide text-slate-500 uppercase">Sent on challan</h3>
          <div className="space-y-2">
            {po.supplies.map((s) => (
              <div key={s.id} className="rounded-lg border border-slate-200 p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <p className="min-w-0">
                    <span className="font-mono font-semibold">{s.challanNumber}</span> · {s.totalQuantity} pcs · {formatCurrency(s.totalAmount)}
                    <span className="block text-xs text-slate-500">{formatDateTime(s.createdAt)} by {s.createdBy}{s.note && ` · “${s.note}”`}</span>
                  </p>
                  <span className="flex">
                    <IconAction icon={Download} label={`${s.challanNumber} as Excel`} onClick={() => exportChallan(s)} />
                    <IconAction icon={FileText} label={`Print ${s.challanNumber} (PDF)`} onClick={() => printChallan(s)} />
                  </span>
                </div>
                <ul className="mt-1.5 space-y-0.5 text-xs text-slate-600">
                  {s.lines.map((l) => (
                    <li key={l.transferId}>
                      <span className="font-mono font-semibold">{l.partCode}</span> {l.product} × {l.quantity} at {formatCurrency(l.rate)}: {SUPPLY_LINE_STATUS[l.status]}
                      {l.receivedQuantity !== null && l.receivedQuantity !== l.quantity && <span className="font-medium text-rose-700"> ({l.receivedQuantity} arrived{l.discrepancyNote && `: ${l.discrepancyNote}`})</span>}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>
      )}

      <section>
        <h3 className="mb-1.5 text-xs font-semibold tracking-wide text-slate-500 uppercase">History</h3>
        <ol className="space-y-1.5 border-l border-slate-300 pl-3 text-xs text-slate-600">
          <li>{formatDateTime(po.createdAt)}: created by <b>{po.createdBy}</b> ({SOURCE[po.source]}{po.source === 'CONSUMPTION' && `, ${formatDate(po.from)} to ${formatDate(po.to)}`})</li>
          {[
            ...po.statusHistory.filter((h) => h.fromStatus).map((h) => ({ id: h.id, at: h.changedAt, what: PO_STATUS_LABELS[h.toStatus], by: h.changedBy, note: h.note })),
            // A remark that also changed the status is already in the list above.
            ...po.remarks.filter((r) => !po.statusHistory.some((h) => h.note === r.remark)).map((r) => ({ id: r.id, at: r.createdAt, what: 'Message', by: r.createdBy, note: r.remark })),
          ]
            .sort((a, b) => a.at.localeCompare(b.at))
            .map((h) => <li key={h.id}>{formatDateTime(h.at)}: <b>{h.what}</b> by {h.by}{h.note && `: “${h.note}”`}</li>)}
        </ol>
      </section>
    </div>
  );
}
