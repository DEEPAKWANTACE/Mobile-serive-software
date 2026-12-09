import { AuthImage } from '@/features/jobs/AuthImage';
import { useShopSettings } from './useShopSettings';

/** The office contact number, boxed and bold so customers spot it on the printout. */
function OfficePhone({ phone, small = false }: { phone: string; small?: boolean }) {
  return (
    <div className="mt-0.5 leading-tight">
      <span className={`inline-block whitespace-nowrap rounded border-2 border-black bg-gray-200 px-1.5 font-mono font-extrabold tracking-wide ${small ? 'text-[15px] print:px-1 print:text-[12px]' : 'text-[15px]'}`}>
        ☎ {phone}
      </span>
    </div>
  );
}

/**
 * Shop identity block for printed documents: logo, name, legal name, contact, email, then the branch line.
 * `compact` (job sheet) drops the legal name and branch line.
 */
export function ShopHeader({ branch, compact = false }: { branch: { name: string; address: string | null; phone: string | null }; compact?: boolean }) {
  const { data: shop } = useShopSettings();
  if (compact) {
    return (
      <div className="flex items-start justify-center gap-2 text-center print:gap-1.5">
        {shop?.hasLogo && <AuthImage src={`/settings/shop/logo?v=${shop.logoVersion}`} alt="Logo" className="h-10 w-auto max-w-20 object-contain print:h-8 print:max-w-14" />}
        <div className="min-w-0">
          <div className="text-base leading-tight font-bold print:text-[12px]">{shop?.shopName ?? branch.name}</div>
          {shop?.address && <div className="text-xs leading-tight font-medium text-slate-900 print:text-[9px]">{shop.address}</div>}
          {shop?.phone && <OfficePhone phone={shop.phone} small />}
          {shop?.email && <div className="whitespace-nowrap text-xs leading-tight font-medium text-slate-900 print:text-[9px]">Email: {shop.email}</div>}
        </div>
      </div>
    );
  }
  return (
    <div className="flex items-start gap-3">
      {shop?.hasLogo && (
        <AuthImage src={`/settings/shop/logo?v=${shop.logoVersion}`} alt="Logo" className="h-12 w-auto max-w-24 object-contain" />
      )}
      <div>
        <div className="text-base font-bold">{shop?.shopName ?? branch.name}</div>
        {!compact && shop?.legalName && <div className="text-xs text-slate-600">{shop.legalName}</div>}
        {shop?.address && <div className="text-xs font-medium text-slate-900">{shop.address}</div>}
        {shop?.phone && <OfficePhone phone={shop.phone} />}
        {shop?.email && <div className="text-xs font-medium text-slate-900">Email: {shop.email}</div>}
        {!compact && <div className="text-xs text-slate-600">
          {branch.name}
          {branch.address && ` · ${branch.address}`}
          {branch.phone && ` · Ph: ${branch.phone}`}
        </div>}
      </div>
    </div>
  );
}
