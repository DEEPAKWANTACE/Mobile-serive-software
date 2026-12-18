import { useState } from 'react';
import { Outlet } from 'react-router';
import { ReceiptText } from 'lucide-react';
import { ROLES, SALES_GSTIN_ROLES } from '@msm/shared';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Field, inputClass } from '@/components/ui/Field';
import { useAuth } from '@/features/auth/auth-context';
import { api } from '@/lib/api-client';
import { useSalesSave, useSalesSettings } from './common';

/**
 * Keeps a branch out of Sales until its GSTIN is entered (the server refuses changes too). The Super Admin and the
 * Main Store work across branches, so they are not stopped here.
 */
export function SalesGstinGate() {
  const { user } = useAuth();
  const { data, isPending } = useSalesSettings();
  if (!user?.branch || user.role === ROLES.CENTRAL_STOREKEEPER) return <Outlet />;
  if (isPending) return <p className="p-6 text-center text-sm text-slate-500">Loading…</p>;
  if (!data?.branch?.needsGstin) return <Outlet />;
  const shop = data.branch.effective;
  return (
    <Card title="Enter the GSTIN to start Sales" subtitle={user.branch.name} icon={ReceiptText} className="mx-auto mt-6 max-w-lg">
      {SALES_GSTIN_ROLES.includes(user.role)
        ? <GstinForm initial={shop.gstin ?? ''} />
        : <p className="text-sm text-slate-600">The GSTIN of this branch is not entered yet. Ask your Branch Manager or CCO to enter it here; Sales opens after that.</p>}
    </Card>
  );
}

export function GstinForm({ initial, branchId, onDone }: { initial: string; branchId?: string; onDone?: () => void }) {
  const [gstin, setGstin] = useState(initial);
  const { save, saving, errors } = useSalesSave(() => api.put('/sales/settings/gstin', { gstin, branchId }), { success: 'GSTIN saved', onDone, fields: ['gstin'] });
  return (
    <form onSubmit={(e) => (e.preventDefault(), save())} className="space-y-4">
      <p className="text-sm text-slate-600">Billing, stock and cash stay locked until this is saved. It is printed on GST invoices, so check it against the GST certificate.</p>
      <Field label="GSTIN of this branch" required error={errors.gstin} hint={initial ? 'Filled from Shop Settings. Change it if this branch has its own' : '15 characters'}>
        <input value={gstin} onChange={(e) => setGstin(e.target.value.toUpperCase().trim())} maxLength={15} autoFocus autoComplete="off" spellCheck={false} aria-invalid={!!errors.gstin || undefined} className={`${inputClass} font-mono`} />
      </Field>
      <div className="flex justify-end"><Button type="submit" loading={saving} disabled={gstin.length !== 15}>Save GSTIN</Button></div>
    </form>
  );
}
