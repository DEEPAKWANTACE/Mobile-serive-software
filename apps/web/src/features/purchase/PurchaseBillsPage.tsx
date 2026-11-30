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

  const [supplierId, setSupplierId] = useState('');
  const [billNumber, setBillNumber] = useState('');
  const [purchaseDate, setPurchaseDate] = useState(todayIso());
  const [billNote, setBillNote] = useState('');
  const [lines, setLines] = useState<BillLineDraft[]>([{ partId: '', quantity: '1', purchaseRate: '', branchSaleRate: '', customerRate: '' }]);

  const partList = parts.data?.items ?? [];
  const updateLine = (idx: number, patch: Partial<BillLineDraft>) => {
    setLines((prev) =>
      prev.map((l, i) => {
        if (i !== idx) return l;
        const next = { ...l, ...patch };
        if (patch.partId) {
          const p = partList.find((x) => x.id === patch.partId);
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

  const createBill = useMutation({
    mutationFn: () =>
      api.post('/central/purchase-bills', {
        supplierId,
        billNumber: billNumber.trim(),
        purchaseDate,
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
      setBillNote('');
      setLines([{ partId: '', quantity: '1', purchaseRate: '', branchSaleRate: '', customerRate: '' }]);
      toast.success('Purchase bill recorded and Central stock updated');
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Failed to save purchase bill'),
  });

  const billTotal = lines.reduce((sum, l) => sum + (Number(l.quantity) || 0) * (Number(l.purchaseRate) || 0), 0);

  const billColumns: Column<PurchaseBillDto>[] = [
    { header: 'Date', cell: (b) => b.purchaseDate },
    { header: 'Bill No.', cell: (b) => <span className="font-semibold text-slate-900">{b.billNumber}</span> },
    { header: 'Supplier', cell: (b) => b.supplier.name },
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

      <Modal open={billOpen} onClose={() => setBillOpen(false)} title="Enter Purchase Bill" size="lg">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createBill.mutate();
          }}
          className="space-y-3"
        >
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Supplier" required>
              <select className={inputClass} value={supplierId} onChange={(e) => setSupplierId(e.target.value)} required>
                <option value="">Select supplier</option>
                {(suppliers.data ?? []).filter((s) => s.isActive).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Bill Number" required>
              <input className={inputClass} value={billNumber} onChange={(e) => setBillNumber(e.target.value)} required placeholder="e.g. INV-2026-01" />
            </Field>
            <Field label="Purchase Date" required>
              <input type="date" className={inputClass} value={purchaseDate} onChange={(e) => setPurchaseDate(e.target.value)} required />
            </Field>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700">Spare Parts & Rates</span>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => setLines((p) => [...p, { partId: '', quantity: '1', purchaseRate: '', branchSaleRate: '', customerRate: '' }])}
              >
                <Plus className="size-3.5" /> Add Line
              </Button>
            </div>
            <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
              {lines.map((line, idx) => (
                <div key={idx} className="grid gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2 sm:grid-cols-12 items-end">
                  <div className="sm:col-span-4">
                    <label className="text-[11px] font-medium text-slate-600">Part</label>
                    <select className={inputClass} value={line.partId} onChange={(e) => updateLine(idx, { partId: e.target.value })} required>
                      <option value="">Select part</option>
                      {partList.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.code} · {p.brand?.name ? `${p.brand.name} ` : ''}
                          {p.model?.name ? `${p.model.name} ` : ''}
                          {p.name}
                          {p.color ? ` (${p.color})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-1">
                    <label className="text-[11px] font-medium text-slate-600">Qty</label>
                    <input type="number" min={1} className={inputClass} value={line.quantity} onChange={(e) => updateLine(idx, { quantity: e.target.value })} required />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="text-[11px] font-medium text-slate-600">Purchase ₹</label>
                    <input type="number" step="0.01" min={0} className={inputClass} value={line.purchaseRate} onChange={(e) => updateLine(idx, { purchaseRate: e.target.value })} required />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="text-[11px] font-medium text-slate-600">Branch Sale ₹</label>
                    <input type="number" step="0.01" min={0} className={inputClass} value={line.branchSaleRate} onChange={(e) => updateLine(idx, { branchSaleRate: e.target.value })} />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="text-[11px] font-medium text-slate-600">Customer ₹</label>
                    <input type="number" step="0.01" min={0} className={inputClass} value={line.customerRate} onChange={(e) => updateLine(idx, { customerRate: e.target.value })} />
                  </div>
                  <div className="sm:col-span-1 flex justify-end">
                    {lines.length > 1 && (
                      <button type="button" onClick={() => setLines((p) => p.filter((_, i) => i !== idx))} className="p-1.5 text-rose-600 hover:bg-rose-50 rounded">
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
            <div className="text-sm font-semibold text-slate-900">
              <Receipt className="mr-1.5 inline size-4 text-brand-600" />
              Bill Total: {formatCurrency(billTotal)}
            </div>
            <div className="flex gap-2">
              <Button type="button" variant="secondary" onClick={() => setBillOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" loading={createBill.isPending} disabled={!supplierId || !billNumber.trim()}>
                Save Purchase Bill
              </Button>
            </div>
          </div>
        </form>
      </Modal>
    </div>
  );
}
