import { Fragment, useEffect, useState } from 'react';
import { Check, Minus, RotateCcw } from 'lucide-react';
import {
  cleanSalesAccess, ROLE_LABELS, SALES_CONFIG_ROLES, SALES_PERMISSION_KEYS, SALES_PERMISSIONS, salesAccessMatrix,
  type SalesAccess, type SalesConfigRole, type SalesPermission,
} from '@msm/shared';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { PageHeader } from '@/components/ui/PageHeader';
import { api } from '@/lib/api-client';
import { useSales, useSalesSave } from './common';

const GROUPS = [['Pages', 'Pages in the menu'], ['Actions', 'What they may do'], ['Figures', 'Amounts they can see']] as const;
const needsOf = (k: SalesPermission) => SALES_PERMISSIONS[k].needs as SalesPermission | undefined;

/** Super Admin: which Sales pages, actions and figures each role has. The server applies the same choice. */
export function SalesAccessPage() {
  const { data: saved } = useSales<SalesAccess>('access/roles');
  const [draft, setDraft] = useState<SalesAccess | null>(null);
  useEffect(() => {
    if (saved && !draft) setDraft(saved);
  }, [saved, draft]);
  const { save, saving } = useSalesSave(() => api.put<SalesAccess>('/sales/access/roles', draft), { success: 'Role settings saved. They work from the next page each user opens', onDone: setDraft });
  if (!draft || !saved) return <p className="p-10 text-center text-sm text-slate-500">Loading…</p>;

  const toggle = (role: SalesConfigRole, k: SalesPermission) =>
    setDraft((d) => {
      const on = new Set(d![role]);
      if (on.has(k)) on.delete(k);
      // Switching something on also switches on the page it works on.
      else for (let x: SalesPermission | undefined = k; x; x = needsOf(x)) on.add(x);
      return { ...d!, [role]: cleanSalesAccess(role, on) };
    });
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);

  return (
    <div>
      <PageHeader title="Sales Role Settings" description="Tick what each role sees and can do in Sales & Trading, in all branches. The Super Admin always has everything." />
      <Card
        title="Role settings"
        subtitle="Service pages are not affected"
        actions={
          <div className="flex gap-2">
            <Button variant="secondary" size="sm" onClick={() => setDraft(salesAccessMatrix())}><RotateCcw className="size-4" /> Reset to defaults</Button>
            <Button size="sm" disabled={!dirty} loading={saving} onClick={() => save()}>Save changes</Button>
          </div>
        }
      >
        <div className="overflow-x-auto rounded-lg border border-slate-200">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50">
              <tr>
                <th className="sticky left-0 z-10 bg-slate-50 px-3 py-2.5 text-left font-semibold text-slate-700">Sales &amp; Trading</th>
                {SALES_CONFIG_ROLES.map((r) => <th key={r} className="px-3 py-2.5 text-center font-semibold text-slate-700">{ROLE_LABELS[r]}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {GROUPS.map(([group, title]) => (
                <Fragment key={group}>
                  <tr className="bg-slate-50/50"><th colSpan={SALES_CONFIG_ROLES.length + 1} scope="rowgroup" className="px-3 py-2 text-left text-xs font-semibold tracking-wide text-slate-500 uppercase">{title}</th></tr>
                  {SALES_PERMISSION_KEYS.filter((k) => SALES_PERMISSIONS[k].group === group).map((k) => {
                    const { label, hint, roles } = SALES_PERMISSIONS[k];
                    return (
                      <tr key={k} className="hover:bg-slate-50">
                        <td className="theme-panel sticky left-0 bg-white px-3 py-2">
                          <div className="font-medium text-slate-900">{label}</div>
                          {hint && <div className="max-w-64 text-xs text-slate-500">{hint}</div>}
                        </td>
                        {SALES_CONFIG_ROLES.map((role) => {
                          const on = draft[role].includes(k);
                          return (
                            <td key={role} className="px-3 py-2 text-center">
                              {!roles.includes(role) ? <Minus className="mx-auto size-4 text-slate-300" aria-label="Not for this role" /> : (
                                <button
                                  type="button"
                                  role="checkbox"
                                  aria-checked={on}
                                  aria-label={`${label} for ${ROLE_LABELS[role]}`}
                                  onClick={() => toggle(role, k)}
                                  className={`mx-auto grid size-8 place-items-center rounded-md border-2 transition ${on ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-300 bg-white text-transparent hover:border-brand-400'}`}
                                >
                                  <Check className="size-4" />
                                </button>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
        {dirty && <p className="mt-3 text-sm text-orange-700">You have unsaved changes.</p>}
        <p className="mt-3 text-xs text-slate-500">A dash means the role cannot have it: bills and cash belong to a branch, purchases to the Main Store. A role with nothing ticked does not see the Sales menu. Every change is recorded in Change History.</p>
      </Card>
    </div>
  );
}
