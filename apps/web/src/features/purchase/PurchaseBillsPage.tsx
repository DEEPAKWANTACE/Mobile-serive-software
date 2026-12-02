import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Receipt, Trash2, Users } from 'lucide-react';
import { toast } from 'sonner';
import type { Paginated, PartDto, PurchaseBillDto, SupplierDto } from '@msm/shared';
import { Button } from '@/components/ui/Button';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Field, inputClass } from '@/components/ui/Field';
import { Modal } from '@/components/ui/Modal';
import { PageHeader } from '@/components/ui/PageHeader';
import { api, ApiError } from '@/lib/api-client';
import { formatCurrency, todayIso } from '@/lib/format';

type BillLineDraft = {
  code: string;
  partId: string;
  quantity: string;
  purchaseRate: string;
  branchSaleRate: string;
  customerRate: string;
};

export function PurchaseBillsPage() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<'bills' | 'suppliers'>('bills');
  const [billOpen, setBillOpen] = useState(false);
  const [supplierOpen, setSupplierOpen] = useState(false);

  const suppliers = useQuery({
    queryKey: ['central', 'suppliers'],
    queryFn: () => api.get<SupplierDto[]>('/central/suppliers'),
  });
  const bills = useQuery({
    queryKey: ['central', 'purchase-bills'],
    queryFn: () => api.get<PurchaseBillDto[]>('/central/purchase-bills'),
  });
  const parts = useQuery({
    queryKey: ['parts', 'all-active'],
    queryFn: () => api.get<Paginated<PartDto>>('/parts?pageSize=500&isActive=true'),
  });

  const [supName, setSupName] = useState('');
  const [supPhone, setSupPhone] = useState('');
  const [supGstin, setSupGstin] = useState('');
  const [supAddress, setSupAddress] = useState('');
  const createSupplier = useMutation({
    mutationFn: () =>
      api.post('/central/suppliers', {
        name: supName.trim(),
        phone: supPhone.trim() || undefined,
        gstin: supGstin.trim() || undefined,
        address: supAddress.trim() || undefined,
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['central', 'suppliers'] });
      setSupplierOpen(false);
      setSupName('');
      setSupPhone('');
      setSupGstin('');
      setSupAddress('');
      toast.success('Supplier added');
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Failed to add supplier'),
  });

  // Quick "create part" for a code that is not in the catalogue yet.
  const [newPart, setNewPart] = useState<{ idx: number; code: string; name: string; color: string; costPrice: string; branchSalePrice: string; sellingPrice: string } | null>(null);
  const createPart = useMutation({
    mutationFn: (np: NonNullable<typeof newPart>) =>
      api.post<PartDto>('/parts', {
        code: np.code.trim(),
        name: np.name.trim(),
        color: np.color.trim() || undefined,
        costPrice: np.costPrice,
        branchSalePrice: np.branchSalePrice,
        sellingPrice: np.sellingPrice || '0',
      }),
    onSuccess: async (part, np) => {
      await qc.invalidateQueries({ queryKey: ['parts'] });
      setLines((prev) =>
        prev.map((l, i) =>
          i === np.idx ? { ...l, code: part.code, partId: part.id, purchaseRate: l.purchaseRate || String(part.costPrice ?? ''), branchSaleRate: l.branchSaleRate || String(part.branchSalePrice ?? ''), customerRate: l.customerRate || String(part.sellingPrice) } : l,
        ),
      );
      setNewPart(null);
      toast.success(`Part ${part.code} created`);
    },
    onError: (e) => toast.error(e instanceof ApiError ? (Object.values((e.details as Record<string, string[]>) ?? {})[0]?.[0] ?? e.message) : 'Failed to create part'),
  });

  const [partyName, setPartyName] = useState('');
  const [discountPercent, setDiscountPercent] = useState('');
  const [entryDate, setEntryDate] = useState(todayIso());
  const [billNumber, setBillNumber] = useState('');
  const [purchaseDate, setPurchaseDate] = useState(todayIso());
  const [billNote, setBillNote] = useState('');
  const [lines, setLines] = useState<BillLineDraft[]>([{ code: '', partId: '', quantity: '1', purchaseRate: '', branchSaleRate: '', customerRate: '' }]);

  const partList = parts.data?.items ?? [];
  const updateLine = (idx: number, patch: Partial<BillLineDraft>) => {
    setLines((prev) =>
      prev.map((l, i) => {
        if (i !== idx) return l;
        const next = { ...l, ...patch };
        if (patch.code !== undefined) {
          const p = partList.find((x) => x.code.toLowerCase() === patch.code!.trim().toLowerCase());
          next.partId = p?.id ?? '';
          if (p) {
            if (!next.purchaseRate && p.costPrice != null) next.purchaseRate = String(p.costPrice);
            if (!next.branchSaleRate && p.branchSalePrice != null) next.branchSaleRate = String(p.branchSalePrice);
            if (!next.customerRate) next.customerRate = String(p.sellingPrice);
          }
        }
        return next;
      }),
    );
  };

  const existingParty = (suppliers.data ?? []).find((s) => s.isActive && s.name.toLowerCase() === partyName.trim().toLowerCase());

  const createBill = useMutation({
    mutationFn: () =>
      api.post('/central/purchase-bills', {
        // An existing party is matched by name; a new name creates the party.
        ...(existingParty ? { supplierId: existingParty.id } : { partyName: partyName.trim() }),
        billNumber: billNumber.trim(),
        purchaseDate,
        entryDate,
        discountPercent: Number(discountPercent) || 0,
        note: billNote.trim() || undefined,
        items: lines
          .filter((l) => l.partId && Number(l.quantity) > 0)
          .map((l) => ({
            partId: l.partId,
            quantity: Number(l.quantity),
            purchaseRate: Number(l.purchaseRate),
            branchSaleRate: l.branchSaleRate ? Number(l.branchSaleRate) : null,
            customerRate: l.customerRate ? Number(l.customerRate) : null,
          })),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['central'] });
      void qc.invalidateQueries({ queryKey: ['inventory'] });
      void qc.invalidateQueries({ queryKey: ['parts'] });
      setBillOpen(false);
      setBillNumber('');
      setPartyName('');
      setDiscountPercent('');
      setBillNote('');
      setLines([{ code: '', partId: '', quantity: '1', purchaseRate: '', branchSaleRate: '', customerRate: '' }]);
      toast.success('Purchase bill recorded and Central stock updated');
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Failed to save purchase bill'),
  });

  const billSubtotal = lines.reduce((sum, l) => sum + (Number(l.quantity) || 0) * (Number(l.purchaseRate) || 0), 0);
  const billDiscount = (billSubtotal * Math.min(Math.max(Number(discountPercent) || 0, 0), 100)) / 100;
  const billTotal = billSubtotal - billDiscount;

  const billColumns: Column<PurchaseBillDto>[] = [
    { header: 'Invoice Date', cell: (b) => b.purchaseDate },
    { header: 'Entry Date', cell: (b) => b.entryDate },
    { header: 'Invoice No.', cell: (b) => <span className="font-semibold text-slate-900">{b.billNumber}</span> },
    { header: 'Party', cell: (b) => b.supplier.name },
    {
      header: 'Items',
      cell: (b) => (
        <div className="space-y-0.5 text-xs">
          {b.items.map((i) => (
            <div key={i.id}>
              <span className="font-mono">{i.partCode}</span> · {i.partName}
              {i.color ? ` (${i.color})` : ''} × {i.quantity} @ {formatCurrency(i.purchaseRate)}
            </div>
          ))}
        </div>
      ),
    },
    {
      header: 'Discount',
      className: 'text-right',
      cell: (b) => (b.discountPercent > 0 ? `${b.discountPercent}% (${formatCurrency(b.discountAmount)})` : '–'),
    },
    { header: 'Total Amount', className: 'text-right', cell: (b) => <span className="font-semibold">{formatCurrency(b.totalAmount)}</span> },
    { header: 'Entered By', cell: (b) => b.createdBy },
  ];

  const supplierColumns: Column<SupplierDto>[] = [
    { header: 'Supplier Name', cell: (s) => <span className="font-semibold">{s.name}</span> },
    { header: 'Phone', cell: (s) => s.phone ?? '–' },
    { header: 'GSTIN', cell: (s) => s.gstin ?? '–' },
    { header: 'Address', cell: (s) => s.address ?? '–' },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Purchase Management"
        description="Enter Main Store purchase bills with Purchase Rate, Branch Sale Rate, and Customer Rate"
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => setSupplierOpen(true)}>
              <Users className="size-4" /> Add Supplier
            </Button>
            <Button onClick={() => setBillOpen(true)}>
              <Plus className="size-4" /> New Purchase Bill
            </Button>
          </div>
        }
      />

      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => setTab('bills')}
          className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${tab === 'bills' ? 'bg-brand-600 text-white' : 'bg-white text-slate-700 ring-1 ring-slate-200'}`}
        >
          Purchase Bills ({bills.data?.length ?? 0})
        </button>
        <button
          type="button"
          onClick={() => setTab('suppliers')}
          className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${tab === 'suppliers' ? 'bg-brand-600 text-white' : 'bg-white text-slate-700 ring-1 ring-slate-200'}`}
        >
          Suppliers ({suppliers.data?.length ?? 0})
        </button>
      </div>

      {tab === 'bills' ? (
        <DataTable columns={billColumns} rows={bills.data ?? []} rowKey={(b) => b.id} isLoading={bills.isLoading} emptyMessage="No purchase bills recorded yet" />
      ) : (
        <DataTable columns={supplierColumns} rows={suppliers.data ?? []} rowKey={(s) => s.id} isLoading={suppliers.isLoading} emptyMessage="No suppliers yet" />
      )}

      <Modal open={supplierOpen} onClose={() => setSupplierOpen(false)} title="Add Supplier">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createSupplier.mutate();
          }}
          className="space-y-3"
        >
          <Field label="Supplier Name" required>
            <input className={inputClass} value={supName} onChange={(e) => setSupName(e.target.value)} required />
          </Field>
          <Field label="Phone">
            <input className={inputClass} value={supPhone} onChange={(e) => setSupPhone(e.target.value)} />
          </Field>
          <Field label="GSTIN">
            <input className={inputClass} value={supGstin} onChange={(e) => setSupGstin(e.target.value)} />
          </Field>
          <Field label="Address">
            <input className={inputClass} value={supAddress} onChange={(e) => setSupAddress(e.target.value)} />
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setSupplierOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={createSupplier.isPending} disabled={!supName.trim()}>
              Save Supplier
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={!!newPart} onClose={() => setNewPart(null)} title="Create part" size="sm">
        {newPart && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              e.stopPropagation();
              createPart.mutate(newPart);
            }}
            className="space-y-3"
          >
            <Field label="Part code" required>
              <input className={`${inputClass} font-mono uppercase`} value={newPart.code} onChange={(e) => setNewPart({ ...newPart, code: e.target.value })} required />
            </Field>
            <Field label="Product name" required>
              <input className={inputClass} value={newPart.name} onChange={(e) => setNewPart({ ...newPart, name: e.target.value })} required data-autofocus />
            </Field>
            <Field label="Colour" hint="Compulsory for Combo, Panel and Full Housing">
              <input className={inputClass} value={newPart.color} onChange={(e) => setNewPart({ ...newPart, color: e.target.value })} />
            </Field>
            <div className="grid grid-cols-3 gap-2">
              <Field label="Purchase ₹">
                <input type="number" step="0.01" min={0} className={inputClass} value={newPart.costPrice} onChange={(e) => setNewPart({ ...newPart, costPrice: e.target.value })} />
              </Field>
              <Field label="Branch ₹">
                <input type="number" step="0.01" min={0} className={inputClass} value={newPart.branchSalePrice} onChange={(e) => setNewPart({ ...newPart, branchSalePrice: e.target.value })} />
              </Field>
              <Field label="Sale ₹" required>
                <input type="number" step="0.01" min={0} className={inputClass} value={newPart.sellingPrice} onChange={(e) => setNewPart({ ...newPart, sellingPrice: e.target.value })} required />
              </Field>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="secondary" onClick={() => setNewPart(null)}>Cancel</Button>
              <Button type="submit" loading={createPart.isPending} disabled={!newPart.code.trim() || !newPart.name.trim()}>Create &amp; use</Button>
            </div>
          </form>
        )}
      </Modal>

      <Modal open={billOpen} onClose={() => setBillOpen(false)} title="New Purchase Order (Purchase Bill)" size="xl">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createBill.mutate();
          }}
          className="space-y-3"
        >
          <div className="grid gap-3 sm:grid-cols-4">
            <Field label="Party" required hint={partyName.trim() && !existingParty ? 'New party — will be added' : undefined}>
              <input
                className={inputClass}
                list="bill-parties"
                value={partyName}
                onChange={(e) => setPartyName(e.target.value)}
                placeholder="Select or type party name"
                required
              />
              <datalist id="bill-parties">
                {(suppliers.data ?? []).filter((s) => s.isActive).map((s) => (
                  <option key={s.id} value={s.name} />
                ))}
              </datalist>
            </Field>
            <Field label="Invoice No." required>
              <input className={inputClass} value={billNumber} onChange={(e) => setBillNumber(e.target.value)} required placeholder="e.g. INV-2026-01" />
            </Field>
            <Field label="Invoice Date" required>
              <input type="date" className={inputClass} value={purchaseDate} onChange={(e) => setPurchaseDate(e.target.value)} required />
            </Field>
            <Field label="Entry Date" required>
              <input type="date" className={inputClass} value={entryDate} onChange={(e) => setEntryDate(e.target.value)} required />
            </Field>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700">Spare Parts & Rates</span>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => setLines((p) => [...p, { code: '', partId: '', quantity: '1', purchaseRate: '', branchSaleRate: '', customerRate: '' }])}
              >
                <Plus className="size-3.5" /> Add Line
              </Button>
            </div>
            <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
              {lines.map((line, idx) => (
                <div key={idx} className="grid items-end gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2 sm:grid-cols-12">
                  <div className="sm:col-span-2">
                    <label className="text-[11px] font-medium text-slate-600">Code</label>
                    <input className={`${inputClass} font-mono uppercase`} value={line.code} onChange={(e) => updateLine(idx, { code: e.target.value })} placeholder="e.g. 5060" required />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="text-[11px] font-medium text-slate-600">Product</label>
                    <div className={`${inputClass} flex items-center bg-slate-100 text-xs ${line.partId ? 'text-slate-900' : 'text-slate-400'}`}>
                      {(() => {
                        const p = partList.find((x) => x.id === line.partId);
                        if (p) return `${p.brand?.name ? `${p.brand.name} ` : ''}${p.model?.name ? `${p.model.name} ` : ''}${p.name}${p.color ? ` (${p.color})` : ''}`;
                        return line.code.trim() ? 'Code not found' : 'Enter part code';
                      })()}
                      {!line.partId && line.code.trim() && (
                        <button
                          type="button"
                          className="ml-2 shrink-0 font-semibold text-brand-600 hover:underline"
                          onClick={() => setNewPart({ idx, code: line.code.trim().toUpperCase(), name: '', color: '', costPrice: line.purchaseRate, branchSalePrice: line.branchSaleRate, sellingPrice: line.customerRate })}
                        >
                          + Create part
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="sm:col-span-1">
                    <label className="text-[11px] font-medium text-slate-600">Qty</label>
                    <input type="number" min={1} className={inputClass} value={line.quantity} onChange={(e) => updateLine(idx, { quantity: e.target.value })} required />
                  </div>
                  <div className="sm:col-span-1">
                    <label className="text-[11px] font-medium text-slate-600">Purchase ₹</label>
                    <input type="number" step="0.01" min={0} className={inputClass} value={line.purchaseRate} onChange={(e) => updateLine(idx, { purchaseRate: e.target.value })} required />
                  </div>
                  <div className="sm:col-span-1">
                    <label className="text-[11px] font-medium text-slate-600">Branch ₹</label>
                    <input type="number" step="0.01" min={0} className={inputClass} value={line.branchSaleRate} onChange={(e) => updateLine(idx, { branchSaleRate: e.target.value })} />
                  </div>
                  <div className="sm:col-span-1">
                    <label className="text-[11px] font-medium text-slate-600">Sale ₹</label>
                    <input type="number" step="0.01" min={0} className={inputClass} value={line.customerRate} onChange={(e) => updateLine(idx, { customerRate: e.target.value })} />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="text-[11px] font-medium text-slate-600">Amount</label>
                    <div className={`${inputClass} flex items-center bg-slate-100 text-right font-semibold`}>
                      {formatCurrency((Number(line.quantity) || 0) * (Number(line.purchaseRate) || 0))}
                    </div>
                  </div>
                  <div className="flex justify-end sm:col-span-1">
                    {lines.length > 1 && (
                      <button type="button" onClick={() => setLines((p) => p.filter((_, i) => i !== idx))} className="rounded p-1.5 text-rose-600 hover:bg-rose-50">
                        <Trash2 className="size-4" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <Field label="Note">
            <input className={inputClass} value={billNote} onChange={(e) => setBillNote(e.target.value)} placeholder="Optional remarks" />
          </Field>

          <div className="flex items-center justify-between border-t border-slate-200 pt-3">
            <div className="flex flex-wrap items-center gap-4 text-sm text-slate-700">
              <label className="flex items-center gap-2 text-xs font-medium">
                Discount %
                <input type="number" step="0.01" min={0} max={100} className={`${inputClass} w-24`} value={discountPercent} onChange={(e) => setDiscountPercent(e.target.value)} />
              </label>
              <span>Subtotal: {formatCurrency(billSubtotal)}</span>
              {billDiscount > 0 && <span>Discount: −{formatCurrency(billDiscount)}</span>}
              <span className="font-semibold text-slate-900">
                <Receipt className="mr-1.5 inline size-4 text-brand-600" />
                Total: {formatCurrency(billTotal)}
              </span>
            </div>
            <div className="flex gap-2">
              <Button type="button" variant="secondary" onClick={() => setBillOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" loading={createBill.isPending} disabled={!partyName.trim() || !billNumber.trim() || lines.some((l) => !l.partId)}>
                Save Purchase Bill
              </Button>
            </div>
          </div>
        </form>
      </Modal>
    </div>
  );
}
