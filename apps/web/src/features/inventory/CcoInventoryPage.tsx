import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import type { BrandDto, ModelDto, Paginated, PartLookupDto } from '@msm/shared';
import { Card } from '@/components/ui/Card';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { inputClass } from '@/components/ui/Field';
import { PageHeader } from '@/components/ui/PageHeader';
import { api } from '@/lib/api-client';
import { toQueryString, useOptions } from '@/lib/crud';
import { formatCurrency } from '@/lib/format';

export function CcoInventoryPage() {
  const [brandId, setBrandId] = useState('');
  const [deviceModelId, setDeviceModelId] = useState('');
  const [search, setSearch] = useState('');

  const brands = useOptions<BrandDto>('brands');
  const models = useOptions<ModelDto>('models', brandId ? { brandId } : {}, { enabled: !!brandId });

  const parts = useQuery({
    queryKey: ['parts', 'cco-stock', brandId, deviceModelId, search],
    queryFn: () =>
      api.get<Paginated<PartLookupDto>>(
        `/parts/cco-stock?${toQueryString({
          pageSize: 100,
          brandId: brandId || undefined,
          deviceModelId: deviceModelId || undefined,
          search: search.trim() || undefined,
        })}`,
      ),
  });

  const rows = parts.data?.items ?? [];

  const columns: Column<PartLookupDto>[] = [
    { header: 'Part Code', cell: (p) => <span className="font-mono text-xs font-semibold">{p.code}</span> },
    { header: 'Brand / Model', cell: (p) => [p.brand?.name, p.model?.name].filter(Boolean).join(' · ') || 'Universal' },
    { header: 'Part Name', cell: (p) => <span className="font-medium text-slate-900">{p.name}</span> },
    { header: 'Variety / Category', cell: (p) => [p.category, p.subcategory].filter(Boolean).join(' / ') || '–' },
    {
      header: 'Color',
      cell: (p) =>
        p.color ? (
          <span className="inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">{p.color}</span>
        ) : (
          <span className="text-slate-400">–</span>
        ),
    },
    {
      header: 'Available Stock',
      className: 'text-right',
      cell: (p) => {
        const qty = p.stock ?? 0;
        const tone = qty > p.reorderLevel ? 'bg-emerald-50 text-emerald-700' : qty > 0 ? 'bg-amber-50 text-amber-700' : 'bg-rose-50 text-rose-700';
        return <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${tone}`}>{qty > 0 ? `${qty} in stock` : 'Out of stock'}</span>;
      },
    },
    {
      header: 'Customer Rate',
      className: 'text-right',
      cell: (p) => <span className="font-semibold text-brand-700">{formatCurrency(p.sellingPrice)}</span>,
    },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Spare Parts & Rate Lookup"
        description="Check brand, model, part variety, color, branch stock availability, and customer rate (read-only)"
      />

      <Card>
        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">Brand</label>
            <select
              className={inputClass}
              value={brandId}
              onChange={(e) => {
                setBrandId(e.target.value);
                setDeviceModelId('');
              }}
            >
              <option value="">All Brands</option>
              {brands.items.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">Model</label>
            <select
              className={inputClass}
              value={deviceModelId}
              onChange={(e) => setDeviceModelId(e.target.value)}
              disabled={!brandId}
            >
              <option value="">{brandId ? 'All Models' : 'Select brand first'}</option>
              {models.items.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">Search Part / Variety / Color / Code</label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-slate-400" />
              <input
                className={`${inputClass} pl-8`}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="e.g. Front Combo, Black, 105"
              />
            </div>
          </div>
        </div>
      </Card>

      <DataTable
        columns={columns}
        rows={rows}
        rowKey={(p) => p.id}
        isLoading={parts.isLoading}
        emptyMessage="No spare parts match your search"
      />
    </div>
  );
}
