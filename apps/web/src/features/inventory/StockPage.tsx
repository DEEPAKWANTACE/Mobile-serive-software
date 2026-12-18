import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { History, PackagePlus, ScrollText, ShoppingCart, SlidersHorizontal, Truck, Undo2 } from 'lucide-react';
import { ROLES, linkLabel, type PartCatalogueView, type PartLookupDto, type StockListDto, type StockRowDto } from '@msm/shared';
import { Button } from '@/components/ui/Button';
import { PdfExportButton } from '@/components/ui/ExportButtons';
import { IconAction } from '@/components/ui/IconAction';
import { Modal } from '@/components/ui/Modal';
import { useAuth } from '@/features/auth/auth-context';
import { ColourGroup, range } from '@/features/catalog/parts/ColourGroup';
import { PageNumbers } from '@/features/catalog/parts/filters';
import { PartCells, partName, phonesOf } from '@/features/catalog/parts/PartRow';
import { ListBar, ListBarRow } from '@/features/catalog/parts/PartsBulkBar';
import { groupColours, ListMessage, num, PAGE_SIZE, plural, StatusTabs, useOpenGroups, usePartFilters, VIEW_LABELS } from '@/features/catalog/parts/usePartFilters';
import { api } from '@/lib/api-client';
import { toQueryString } from '@/lib/crud';
import { formatCurrency } from '@/lib/format';
import { fetchAllPages } from '@/lib/print-table';
import { AdjustmentRequests } from './AdjustmentRequests';
import { DirectSupply, OrderSelectedForm, StockForm, TransferForm } from './StockForms';
import { useStoreBranch } from './useStoreBranch';

type Dialog = { kind: 'receive' } | { kind: 'receive' | 'adjust' | 'transfer' | 'recall' | 'supply'; part: PartLookupDto } | { kind: 'order'; parts: PartLookupDto[]; fromTicks?: boolean } | null;

const VIEWS: [PartCatalogueView, ...PartCatalogueView[]] = ['all', 'in', 'need', 'low', 'out'];
/** The forms take the part with its brand and model as plain names. */
const toStockPart = (p: PartLookupDto): StockRowDto['part'] => ({ ...p, brand: p.brand?.name ?? null, model: p.model?.name ?? null });
const toStockRow = (p: PartLookupDto): StockRowDto => ({ part: toStockPart(p), quantity: p.stock ?? 0, low: (p.stock ?? 0) <= p.reorderLevel });

/**
 * Stock of one branch, laid out like the Parts Catalogue: status tabs with counts, one row of search and filters, then
 * the parts with their quantity and action icons (stock in, adjust, send, order, history). Ticked parts stay ticked
 * across pages and filters, so one order to the Central Store can take parts from everywhere.
 */
export function StockPage() {
  const { user } = useAuth();
  const isBranchStorekeeper = user?.role === ROLES.STOREKEEPER;
  const canApproveAdjustments = user?.role === ROLES.SUPER_ADMIN || user?.role === ROLES.BRANCH_MANAGER || user?.role === ROLES.CENTRAL_STOREKEEPER;
  const { branchId, picker, needsBranch, isCentral, viewingOther, ownBranchId, branchName } = useStoreBranch();
  const canOrder = !viewingOther && !isCentral;

  const filters = usePartFilters({ branchId, views: VIEWS });
  const { view, update } = filters;
  const [dialog, setDialog] = useState<Dialog>(null);
  const [picked, setPicked] = useState<Map<string, PartLookupDto>>(new Map());
  // Quantities belong to one branch: another branch starts with nothing ticked.
  useEffect(() => setPicked(new Map()), [branchId]);
  const listTop = useRef<HTMLDivElement>(null);
  const goTo = (p: number) => {
    update({ page: p > 1 ? String(p) : '' });
    listTop.current?.scrollIntoView({ block: 'start' });
  };

  const stock = useQuery({
    queryKey: ['inventory', 'stock', 'list', filters.query],
    queryFn: () => api.get<StockListDto>(`/inventory/stock-list?${toQueryString(filters.query)}`),
    placeholderData: keepPreviousData,
    enabled: !needsBranch,
  });
  const rows = stock.data?.items ?? [];
  const total = stock.data?.total ?? 0;
  const totalGroups = stock.data?.totalGroups ?? 0;
  const shownPage = stock.data?.page ?? filters.page;
  const openGroups = useOpenGroups();

  /** Ticks these parts, or unticks them when all are ticked already. */
  const tick = (parts: PartLookupDto[]) => {
    const all = parts.every((p) => picked.has(p.id));
    const next = new Map(picked);
    for (const p of parts) {
      if (all) next.delete(p.id);
      else next.set(p.id, p);
    }
    setPicked(next);
  };

  const ledgerLink = (p: PartLookupDto) => `/store/ledger?${toQueryString({ partId: p.id, part: partName(p), branchId })}`;
  const actions = (p: PartLookupDto) => {
    const held = (p.stock ?? 0) > 0;
    return (
      <>
        {viewingOther ? (
          held && <IconAction icon={Undo2} label="Recall to Central Store" onClick={() => setDialog({ kind: 'recall', part: p })} />
        ) : (
          <>
            {!isBranchStorekeeper && <IconAction icon={PackagePlus} label="Stock in" onClick={() => setDialog({ kind: 'receive', part: p })} />}
            <IconAction icon={SlidersHorizontal} label={isBranchStorekeeper ? 'Request adjustment' : 'Adjust stock'} onClick={() => setDialog({ kind: 'adjust', part: p })} />
            <IconAction
              icon={Truck}
              label={!held ? 'Nothing in stock to send' : isCentral ? 'Supply to a branch' : 'Send to another branch'}
              disabled={!held}
              onClick={() => setDialog({ kind: isCentral ? 'supply' : 'transfer', part: p })}
            />
            {canOrder && <IconAction icon={ShoppingCart} label="Order from Central Store" onClick={() => setDialog({ kind: 'order', parts: [p] })} />}
          </>
        )}
        <Link to={ledgerLink(p)} title="Stock history" aria-label={`Stock history of ${partName(p)}`} className="inline-grid size-8 shrink-0 place-items-center rounded-full text-slate-500 transition-all duration-150 hover:bg-brand-50 hover:text-brand-700 active:scale-90">
          <History className="size-4" aria-hidden />
        </Link>
      </>
    );
  };
  const stockRow = (p: PartLookupDto, inGroup = false) => (
    <div key={p.id} className="pl-row pl-stock" data-checked={picked.has(p.id) || undefined}>
      <div className="self-center [grid-area:chk]">
        {canOrder && <input type="checkbox" checked={picked.has(p.id)} onChange={() => tick([p])} aria-label={`Select ${partName(p)}`} className="block size-5 cursor-pointer accent-brand-600" />}
      </div>
      <PartCells part={p} inGroup={inGroup} />
      <Quantity part={p} />
      <Worth customer={formatCurrency(p.sellingPrice)} purchase={p.costPrice === null ? '—' : formatCurrency(p.costPrice)} value={(p.costPrice ?? 0) * Math.max(0, p.stock ?? 0)} />
      <div className="pl-act">{actions(p)}</div>
    </div>
  );

  const tickStyle = canOrder ? undefined : ({ '--chk': '0px' } as React.CSSProperties);
  const pageNumbers = <PageNumbers page={shownPage} pages={Math.max(1, Math.ceil(totalGroups / PAGE_SIZE))} onChange={goTo} />;

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold">Stock</h1>
          <p className="mt-0.5 text-sm text-slate-500">
            {stock.data && !needsBranch ? (
              <>{plural(total, 'part')} · {plural(stock.data.pieces, 'piece')} · worth <b className="font-semibold">{formatCurrency(stock.data.value)}</b> at purchase rate</>
            ) : (
              'Spare parts in a branch'
            )}
          </p>
          {viewingOther && <p className="mt-0.5 text-sm text-slate-500">Viewing {branchName}: the branch manages its own stock, you can recall parts.</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2 max-sm:w-full">
          {picker}
          {!needsBranch && (
            <>
              <PdfExportButton
                label="Download PDF"
                size="md"
                className="h-10 max-sm:flex-1"
                load={async () => {
                  const all = await fetchAllPages((page) =>
                    api.get<StockListDto>(`/inventory/stock-list?${toQueryString({ ...filters.query, page, pageSize: 200 })}`),
                  );
                  const place = branchName || user?.branch?.name || (isCentral ? 'Central Store' : 'Branch');
                  const totalPieces = all.reduce((s, p) => s + Math.max(0, p.stock ?? 0), 0);
                  const totalValue = all.reduce((s, p) => s + (p.costPrice ?? 0) * Math.max(0, p.stock ?? 0), 0);
                  return {
                    title: 'Stock Parts List',
                    subtitle: `${place} · ${VIEW_LABELS[view]} · ${all.length} part${all.length === 1 ? '' : 's'} · ${totalPieces} pcs · Value ${formatCurrency(totalValue)}`,
                    headers: ['#', 'Code', 'Part name', 'Colour', 'Compatible phones', 'Categories', 'In stock', 'Alert at', 'Purchase', 'Customer', 'Stock value', 'Warranty'],
                    landscape: true,
                    rows: all.map((p, i) => {
                      const qty = p.stock ?? 0;
                      const worth = (p.costPrice ?? 0) * Math.max(0, qty);
                      return [
                        i + 1,
                        p.code,
                        p.name,
                        p.color ?? '—',
                        phonesOf(p),
                        p.categories.map(linkLabel).join(', ') || '—',
                        qty,
                        p.reorderLevel,
                        p.costPrice === null ? '—' : formatCurrency(p.costPrice),
                        formatCurrency(p.sellingPrice),
                        formatCurrency(worth),
                        p.warranty ?? '—',
                      ];
                    }),
                  };
                }}
              />
              <AdjustmentRequests branchId={branchId} canApprove={canApproveAdjustments} />
              <Link to={`/store/ledger?${toQueryString({ branchId })}`} className="inline-flex h-10 items-center justify-center gap-2 rounded-md border border-slate-300 bg-white px-3 text-sm font-medium whitespace-nowrap text-slate-700 transition-all duration-150 hover:bg-slate-50 active:scale-[0.97] max-sm:flex-1">
                <ScrollText className="size-4" aria-hidden /> Ledger
              </Link>
              {!viewingOther && !isBranchStorekeeper && <Button onClick={() => setDialog({ kind: 'receive' })} className="h-10 whitespace-nowrap max-sm:flex-1"><PackagePlus className="size-4" aria-hidden /> Stock in</Button>}
            </>
          )}
        </div>
      </div>

      {needsBranch ? (
        <div className="theme-panel rounded-xl bg-white px-6 py-16 text-center ring-1 ring-slate-200/80">
          <p className="text-lg font-medium">Select a branch</p>
          <p className="mt-1 text-sm text-slate-500">Pick one at the top to see its stock.</p>
        </div>
      ) : (
        <>
          <StatusTabs views={VIEWS} labels={VIEW_LABELS} counts={stock.data?.counts ?? {}} view={view} onChange={(v) => update({ view: v })} />
          <div ref={listTop} className="theme-panel scroll-mt-3 rounded-xl bg-white ring-1 ring-slate-200/80">
            {filters.toolbar}
            <ListMessage
              error={stock.error}
              loading={!stock.data}
              empty={!rows.length}
              emptyText={filters.filtered ? 'No parts match' : view === 'all' ? 'No parts yet' : `Nothing under “${VIEW_LABELS[view]}”`}
              onRetry={() => void stock.refetch()}
              onShowAll={filters.filtered || view !== 'all' ? filters.showAll : undefined}
            />
            {!stock.error && rows.length > 0 && (
              <div style={tickStyle} className={`pl transition-opacity duration-150 ${stock.isPlaceholderData ? 'pointer-events-none opacity-60' : ''}`}>
                <div className={`pl-head pl-stock ${canOrder ? '' : 'pl-view'}`}>
                  {canOrder ? (
                    <input type="checkbox" checked={rows.every((p) => picked.has(p.id))} onChange={() => tick(rows)} aria-label="Select all on this page" className="block size-5 cursor-pointer accent-brand-600" />
                  ) : (
                    <span />
                  )}
                  {canOrder && <span className="pl-narrow">Select all on this page</span>}
                  <span className="pl-wide">Part</span>
                  <span className="pl-wide">Phones &amp; category</span>
                  <span className="pl-wide">In stock</span>
                  <span className="pl-wide">Rates &amp; worth</span>
                  <span className="pl-wide text-right">Actions</span>
                </div>
                {groupColours(rows).map((g) => {
                  if (g.parts.length === 1) return stockRow(g.parts[0]!);
                  return (
                    <ColourGroup
                      key={g.key}
                      parts={g.parts}
                      manages
                      className="pl-stock pl-stock-group"
                      open={openGroups.isOpen(g.key)}
                      onToggle={() => openGroups.toggle(g.key)}
                      tickable={canOrder ? g.parts.length : 0}
                      ticked={g.parts.filter((p) => picked.has(p.id)).length}
                      onTick={() => tick(g.parts)}
                      cells={
                        <>
                          <Worth customer={range(g.parts, 'sellingPrice')} purchase={range(g.parts, 'costPrice')} value={g.parts.reduce((s, p) => s + (p.costPrice ?? 0) * Math.max(0, p.stock ?? 0), 0)} />
                          <div className="pl-act">
                            {canOrder && <IconAction icon={ShoppingCart} label="Order every colour from Central Store" onClick={() => setDialog({ kind: 'order', parts: g.parts })} />}
                          </div>
                        </>
                      }
                    >
                      {g.parts.map((p) => stockRow(p, true))}
                    </ColourGroup>
                  );
                })}
              </div>
            )}

            <ListBar dark={picked.size > 0}>
              {picked.size > 0 ? (
                <div className="flex flex-col gap-2.5 p-3 md:min-h-14 md:flex-row md:items-center md:px-4 md:py-2">
                  <p className="flex items-center justify-between gap-3 text-sm" aria-live="polite">
                    <span className="font-semibold">{picked.size} selected</span>
                    <button type="button" onClick={() => setPicked(new Map())} className="py-1 underline-offset-4 opacity-80 hover:underline hover:opacity-100">Clear</button>
                  </p>
                  <Button onClick={() => setDialog({ kind: 'order', parts: [...picked.values()], fromTicks: true })} className="h-11 md:h-10"><ShoppingCart className="size-4" aria-hidden /> Order from Central Store</Button>
                  <div className="max-md:mx-auto md:ml-auto">{pageNumbers}</div>
                </div>
              ) : (
                <ListBarRow>
                  {filters.filtersButton('md:hidden')}
                  <p className="hidden text-sm text-slate-500 md:block">
                    {total ? `${num((shownPage - 1) * PAGE_SIZE + 1)}–${num(Math.min(totalGroups, shownPage * PAGE_SIZE))} of ${num(totalGroups)}${totalGroups < total ? ` (${plural(total, 'part')} with colours)` : ''}` : 'No parts'}
                    {canOrder && total > 0 && <span className="hidden xl:inline"> · Tick parts to order them together</span>}
                  </p>
                  {pageNumbers}
                </ListBarRow>
              )}
            </ListBar>
          </div>
          {filters.drawer(total, stock.isPlaceholderData)}
        </>
      )}

      <Modal open={dialog?.kind === 'receive' || dialog?.kind === 'adjust'} onClose={() => setDialog(null)} title={dialog?.kind === 'adjust' ? (isBranchStorekeeper ? 'Request stock adjustment' : 'Adjust stock') : 'Stock in'} size="sm">
        {(dialog?.kind === 'receive' || dialog?.kind === 'adjust') && (
          <StockForm kind={dialog.kind} part={'part' in dialog ? toStockPart(dialog.part) : undefined} branchId={branchId} requestOnly={isBranchStorekeeper} onDone={() => setDialog(null)} />
        )}
      </Modal>
      <Modal open={dialog?.kind === 'order'} onClose={() => setDialog(null)} title="Order from the Central Store" size="lg">
        {dialog?.kind === 'order' && (
          <OrderSelectedForm
            rows={dialog.parts.map(toStockRow)}
            branchId={branchId}
            onDone={(sent) => {
              setDialog(null);
              if (sent && dialog.fromTicks) setPicked(new Map());
            }}
          />
        )}
      </Modal>
      <Modal open={dialog?.kind === 'recall'} onClose={() => setDialog(null)} title={`Recall from ${branchName}`} size="sm">
        {dialog?.kind === 'recall' && <TransferForm part={toStockPart(dialog.part)} branchId={branchId} recallTo={ownBranchId} onDone={() => setDialog(null)} />}
      </Modal>
      <Modal open={dialog?.kind === 'supply'} onClose={() => setDialog(null)} title="Supply to a branch" size="lg">
        {dialog?.kind === 'supply' && <DirectSupply part={toStockPart(dialog.part)} onDone={() => setDialog(null)} />}
      </Modal>
      <Modal open={dialog?.kind === 'transfer'} onClose={() => setDialog(null)} title="Send parts to another branch" size="sm">
        {dialog?.kind === 'transfer' && <TransferForm part={toStockPart(dialog.part)} branchId={branchId} onDone={() => setDialog(null)} />}
      </Modal>
    </div>
  );
}

/** The quantity in big figures, coloured by how it compares with the part's alert level. */
function Quantity({ part }: { part: PartLookupDto }) {
  const qty = part.stock ?? 0;
  const [tone, badge, label] =
    qty <= 0 ? ['text-rose-700', 'bg-rose-50 text-rose-700', 'Out of stock'] : qty <= part.reorderLevel ? ['text-amber-700', 'bg-amber-50 text-amber-700', 'Low'] : ['text-emerald-700', 'bg-emerald-50 text-emerald-700', 'OK'];
  return (
    <div className="text-right [grid-area:stock] sm:text-left">
      <p className="flex items-center gap-2 max-sm:justify-end">
        <span className={`text-xl leading-none font-semibold tabular-nums ${tone}`}>{num(qty)}</span>
        <span className={`rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap ${badge}`}>{label}</span>
      </p>
      <p className="mt-1 text-xs whitespace-nowrap text-slate-500">Alert at {part.reorderLevel}</p>
    </div>
  );
}

function Worth({ customer, purchase, value }: { customer: ReactNode; purchase: ReactNode; value: number }) {
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-slate-500 [grid-area:price]">
      <span>Customer <b className="font-semibold text-brand-700">{customer}</b></span>
      <span>Purchase <b className="font-medium text-slate-700">{purchase}</b></span>
      {value > 0 && <span>Worth <b className="font-medium text-slate-700">{formatCurrency(value)}</b></span>}
    </div>
  );
}
