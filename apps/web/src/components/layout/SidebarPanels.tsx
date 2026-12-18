import { useEffect, useRef, useState, type TouchEvent } from 'react';
import { NavLink, useLocation } from 'react-router';
import { ShoppingBag, Wrench } from 'lucide-react';
import type { Role } from '@msm/shared';
import { useSalesAccess } from '@/features/sales/access';
import { departmentOf, navForRole, navIcon, salesNavFor, type Department, type NavSection } from './navigation';

const SWIPE_PX = 50;

/**
 * The sidebar holds two separate panels side by side: Service and Sales & Trading. The tabs on top, or a swipe left /
 * right, slide between them; the panel of the page on screen is shown first. A role with only one department sees
 * just that panel.
 */
export function SidebarPanels({ role, newOrders }: { role: Role; newOrders: number }) {
  const { pathname } = useLocation();
  const current = departmentOf(pathname);
  const service = navForRole(role);
  const { can, isSuperAdmin } = useSalesAccess();
  const sales = salesNavFor(can, isSuperAdmin);
  const both = service.length > 0 && sales.length > 0;
  const [shown, setShown] = useState<Department>(current);
  useEffect(() => setShown(current), [current, pathname]);
  const panel: Department = both ? shown : sales.length ? 'sales' : 'service';

  const start = useRef<{ x: number; y: number } | null>(null);
  const onTouchStart = (e: TouchEvent) => { start.current = { x: e.touches[0]!.clientX, y: e.touches[0]!.clientY }; };
  const onTouchEnd = (e: TouchEvent) => {
    if (!start.current) return;
    const dx = e.changedTouches[0]!.clientX - start.current.x;
    const dy = e.changedTouches[0]!.clientY - start.current.y;
    start.current = null;
    // Sideways, not a scroll of the list.
    if (Math.abs(dx) > SWIPE_PX && Math.abs(dx) > Math.abs(dy) * 1.5) setShown(dx < 0 ? 'sales' : 'service');
  };

  if (!both) return <Menu sections={panel === 'sales' ? sales : service} newOrders={newOrders} label={panel === 'sales' ? 'Sales & Trading' : 'Main'} />;
  return (
    // pan-y: the browser keeps vertical scrolling only, so a swipe here is never its own "back" gesture.
    <div className="flex min-h-0 flex-1 touch-pan-y flex-col overscroll-x-none" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
      <div role="tablist" aria-label="Department" className="relative m-3 mb-0 grid shrink-0 grid-cols-2 rounded-lg bg-slate-100 p-1">
        <span aria-hidden className={`absolute inset-y-1 left-1 w-[calc(50%-0.25rem)] rounded-md bg-brand-600 shadow-sm transition-transform duration-200 ease-out motion-reduce:transition-none ${panel === 'sales' ? 'translate-x-full' : ''}`} />
        {([['service', 'Service', Wrench], ['sales', 'Sales', ShoppingBag]] as const).map(([key, label, Icon]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={panel === key}
            onClick={() => setShown(key)}
            className={`relative flex items-center justify-center gap-1.5 rounded-md py-1.5 text-sm font-medium transition-colors duration-150 ${panel === key ? 'text-white' : 'text-slate-600 hover:text-slate-900'}`}
          >
            <Icon className="size-4" aria-hidden /> {label}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-hidden">
        <div className={`flex h-full w-[200%] transition-transform duration-200 ease-out motion-reduce:transition-none ${panel === 'sales' ? '-translate-x-1/2' : ''}`}>
          <div className="flex h-full w-1/2 flex-col" inert={panel !== 'service'}>
            <Menu sections={service} newOrders={newOrders} label="Service" />
          </div>
          <div className="flex h-full w-1/2 flex-col" inert={panel !== 'sales'}>
            <Menu sections={sales} newOrders={0} label="Sales & Trading" />
          </div>
        </div>
      </div>
    </div>
  );
}

function Menu({ sections, newOrders, label }: { sections: NavSection[]; newOrders: number; label: string }) {
  const location = useLocation();
  // Sliding "spotlight" bar beside the active menu item.
  const navRef = useRef<HTMLElement>(null);
  const [indicator, setIndicator] = useState<{ top: number; height: number } | null>(null);
  useEffect(() => {
    const place = () => {
      const active = navRef.current?.querySelector<HTMLElement>('a[aria-current="page"]');
      setIndicator(active ? { top: active.offsetTop, height: active.offsetHeight } : null);
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [location.pathname, location.search, sections.length]);

  return (
    <nav ref={navRef} className="relative min-h-0 flex-1 touch-pan-y space-y-4 overflow-y-auto p-3" aria-label={label}>
      {indicator && (
        <span
          aria-hidden
          className="nav-spotlight pointer-events-none absolute left-1.5 w-1 rounded-full bg-brand-600"
          style={{ transform: `translateY(${indicator.top}px)`, height: indicator.height, top: 0 }}
        />
      )}
      {sections.map((section, i) => (
        <div key={section.title ?? i} className="space-y-1">
          {section.title && <div className="px-3 pb-1 text-xs font-semibold tracking-wide text-slate-400 uppercase">{section.title}</div>}
          {section.items.map((item) => {
            const Icon = navIcon(item.to);
            return (
              <NavLink
                key={item.to + item.label}
                to={item.to}
                end
                className={({ isActive }) =>
                  `nav-item group flex items-center gap-2.5 rounded-md px-3 py-2 text-sm ${isActive ? 'is-active bg-brand-50 font-medium text-brand-700' : 'text-slate-700 hover:bg-slate-100'}`
                }
              >
                <Icon className="nav-icon size-4 shrink-0" aria-hidden />
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
                {item.to === '/store/purchase-orders' && newOrders > 0 && (
                  <span className="ml-2 inline-flex min-w-5 items-center justify-center rounded-full bg-red-600 px-1.5 text-[11px] font-semibold text-white">{newOrders}</span>
                )}
              </NavLink>
            );
          })}
        </div>
      ))}
    </nav>
  );
}
