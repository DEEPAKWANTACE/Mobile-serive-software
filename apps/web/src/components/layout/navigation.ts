import { ROLES, type Role, type SalesPermission } from '@msm/shared';
import {
  ArrowLeftRight, BadgeIndianRupee, BarChart3, BellRing, BookOpen, Boxes, Building, Building2, Circle, ClipboardList, Columns3, FilePlus2,
  FolderTree, Inbox, Lightbulb, Map as MapIcon, MapPin, MapPinned, NotebookPen, PhoneCall, PieChart, ReceiptText, ScrollText, Shapes,
  Handshake, History, ListChecks, PackagePlus, ReceiptIndianRupee, RotateCcw, Settings, ShieldCheck, ShoppingCart, SlidersHorizontal, Smartphone, Stethoscope, Store, Tag, TriangleAlert, Truck, Undo2, Users,
  Wallet, LayoutDashboard, ChartNoAxesColumn, type LucideIcon,
} from 'lucide-react';

/** Sidebar icon for each page (by path). */
const NAV_ICONS: Record<string, LucideIcon> = {
  '/': LayoutDashboard,
  '/reminders': BellRing,
  '/jobs': ClipboardList,
  '/entries': NotebookPen,
  '/staff': Users,
  '/engineer-report': BarChart3,
  '/jobs/new': FilePlus2,
  '/parts-catalogue': BookOpen,
  '/rwr': Undo2,
  '/l4': Building2,
  '/calling': PhoneCall,
  '/accounts/day-book': Wallet,
  '/branch-insights': Lightbulb,
  '/reports': PieChart,
  '/area-stats': MapPin,
  '/catalog/brands': Tag,
  '/catalog/models': Smartphone,
  '/catalog/fault-categories': FolderTree,
  '/catalog/faults': TriangleAlert,
  '/central/purchase-bills': ReceiptText,
  '/store/purchase-orders': ShoppingCart,
  '/central/supplies': Truck,
  '/store/requests': Inbox,
  '/store/categories': Shapes,
  '/store/stock': Boxes,
  '/store/transfers': ArrowLeftRight,
  '/store/ledger': ScrollText,
  '/store/reports': ChartNoAxesColumn,
  '/settings/shop': Store,
  '/settings/diagnosis-findings': Stethoscope,
  '/settings/job-list-columns': Columns3,
  '/settings/manager-permissions': ShieldCheck,
  '/settings/job-defaults': SlidersHorizontal,
  '/masters/service': ListChecks,
  '/masters/branches': Building,
  '/masters/cities': MapPinned,
  '/masters/states': MapIcon,
  '/sales': LayoutDashboard,
  '/sales/billing': BadgeIndianRupee,
  '/sales/invoices': ReceiptIndianRupee,
  '/sales/returns': RotateCcw,
  '/sales/cash': Wallet,
  '/sales/stock': Boxes,
  '/sales/purchases': PackagePlus,
  '/sales/suppliers': Handshake,
  '/sales/transfers': Truck,
  '/sales/ledger': ScrollText,
  '/sales/reports': PieChart,
  '/sales/settings': Settings,
  '/sales/history': History,
  '/sales/access': ShieldCheck,
  '/sales/branches': Building,
  '/sales/masters': ListChecks,
};
export const navIcon = (to: string): LucideIcon => NAV_ICONS[to] ?? Circle;

export type NavItem = {
  label: string;
  to: string;
  /** Omit to show to every authenticated role. */
  roles?: Role[];
};

export type NavSection = { title?: string; items: NavItem[] };

/** Sidebar entries. Each module adds its items here as it is built. */
export const NAV_SECTIONS: NavSection[] = [
  { items: [{ label: 'Dashboard', to: '/' }] },
  { items: [{ label: 'My Reminders', to: '/reminders' }] },
  {
    title: 'Masters',
    items: [
      { label: 'Job Master', to: '/jobs', roles: [ROLES.SUPER_ADMIN, ROLES.BRANCH_MANAGER, ROLES.CCO, ROLES.STOREKEEPER, ROLES.ACCOUNTS] },
      { label: 'Entry Master', to: '/entries', roles: [ROLES.SUPER_ADMIN, ROLES.BRANCH_MANAGER, ROLES.CCO] },
      { label: 'User Master', to: '/staff', roles: [ROLES.SUPER_ADMIN, ROLES.BRANCH_MANAGER] },
      { label: 'Engineer Report', to: '/engineer-report', roles: [ROLES.SUPER_ADMIN, ROLES.BRANCH_MANAGER, ROLES.CCO, ROLES.ACCOUNTS] },
    ],
  },
  {
    title: 'My Work',
    items: [{ label: 'My Jobs', to: '/jobs', roles: [ROLES.ENGINEER] }],
  },
  {
    title: 'Operations',
    items: [
      { label: 'New Job Sheet', to: '/jobs/new', roles: [ROLES.CCO] },
      { label: 'Parts Catalogue', to: '/parts-catalogue' },
      { label: 'RWR & Cancellation', to: '/rwr', roles: [ROLES.SUPER_ADMIN, ROLES.BRANCH_MANAGER] },
      { label: 'L4 Transfers', to: '/l4', roles: [ROLES.SUPER_ADMIN, ROLES.BRANCH_MANAGER, ROLES.CCO] },
      { label: 'Customer Calling', to: '/calling', roles: [ROLES.SUPER_ADMIN, ROLES.BRANCH_MANAGER, ROLES.CCO, ROLES.ACCOUNTS] },
      { label: 'Day Book', to: '/accounts/day-book', roles: [ROLES.SUPER_ADMIN, ROLES.BRANCH_MANAGER, ROLES.CCO, ROLES.ACCOUNTS] },
      { label: 'Branch Insights', to: '/branch-insights', roles: [ROLES.SUPER_ADMIN, ROLES.BRANCH_MANAGER] },
      { label: 'Reports', to: '/reports', roles: [ROLES.SUPER_ADMIN, ROLES.BRANCH_MANAGER, ROLES.ACCOUNTS] },
      { label: 'City & Gaon Stats', to: '/area-stats', roles: [ROLES.SUPER_ADMIN, ROLES.BRANCH_MANAGER, ROLES.CCO] },
    ],
  },
  {
    title: 'Catalog',
    items: [
      { label: 'Brands', to: '/catalog/brands', roles: [ROLES.SUPER_ADMIN, ROLES.BRANCH_MANAGER] },
      { label: 'Models', to: '/catalog/models', roles: [ROLES.SUPER_ADMIN, ROLES.BRANCH_MANAGER] },
      { label: 'Fault Categories', to: '/catalog/fault-categories', roles: [ROLES.SUPER_ADMIN, ROLES.BRANCH_MANAGER] },
      { label: 'Faults / Problems', to: '/catalog/faults', roles: [ROLES.SUPER_ADMIN, ROLES.BRANCH_MANAGER] },
    ],
  },
  {
    title: 'Central Store',
    items: [
      { label: 'Purchase Management', to: '/central/purchase-bills', roles: [ROLES.CENTRAL_STOREKEEPER, ROLES.SUPER_ADMIN] },
      { label: 'Branch Purchase Orders', to: '/store/purchase-orders', roles: [ROLES.CENTRAL_STOREKEEPER] },
      { label: 'Supply Records', to: '/central/supplies', roles: [ROLES.CENTRAL_STOREKEEPER, ROLES.SUPER_ADMIN] },
    ],
  },
  {
    title: 'Store',
    items: [
      { label: 'Part Requests', to: '/store/requests', roles: [ROLES.STOREKEEPER, ROLES.BRANCH_MANAGER, ROLES.SUPER_ADMIN] },
      { label: 'Part Categories', to: '/store/categories', roles: [ROLES.STOREKEEPER, ROLES.BRANCH_MANAGER, ROLES.SUPER_ADMIN, ROLES.CENTRAL_STOREKEEPER] },
      { label: 'Purchase Orders', to: '/store/purchase-orders', roles: [ROLES.STOREKEEPER, ROLES.BRANCH_MANAGER, ROLES.SUPER_ADMIN] },
      { label: 'Supplies Received', to: '/central/supplies', roles: [ROLES.STOREKEEPER, ROLES.BRANCH_MANAGER] },
      { label: 'Stock', to: '/store/stock', roles: [ROLES.STOREKEEPER, ROLES.BRANCH_MANAGER, ROLES.SUPER_ADMIN, ROLES.CENTRAL_STOREKEEPER] },
      { label: 'Stock Transfers', to: '/store/transfers', roles: [ROLES.STOREKEEPER, ROLES.BRANCH_MANAGER, ROLES.SUPER_ADMIN, ROLES.CENTRAL_STOREKEEPER] },
      { label: 'Stock Ledger', to: '/store/ledger', roles: [ROLES.STOREKEEPER, ROLES.BRANCH_MANAGER, ROLES.SUPER_ADMIN, ROLES.CENTRAL_STOREKEEPER] },
      { label: 'Inventory Reports', to: '/store/reports', roles: [ROLES.STOREKEEPER, ROLES.BRANCH_MANAGER, ROLES.SUPER_ADMIN, ROLES.CENTRAL_STOREKEEPER] },
    ],
  },
  {
    title: 'Administration',
    items: [
      { label: 'Service Masters', to: '/masters/service', roles: [ROLES.SUPER_ADMIN] },
      { label: 'Shop Settings', to: '/settings/shop', roles: [ROLES.SUPER_ADMIN] },
      { label: 'Diagnosis Findings', to: '/settings/diagnosis-findings', roles: [ROLES.SUPER_ADMIN] },
      { label: 'Job List Columns', to: '/settings/job-list-columns', roles: [ROLES.SUPER_ADMIN] },
      { label: 'Manager Permissions', to: '/settings/manager-permissions', roles: [ROLES.SUPER_ADMIN] },
      { label: 'Job Defaults', to: '/settings/job-defaults', roles: [ROLES.BRANCH_MANAGER] },
      { label: 'Branches', to: '/masters/branches', roles: [ROLES.SUPER_ADMIN] },
      { label: 'Cities', to: '/masters/cities', roles: [ROLES.SUPER_ADMIN] },
      { label: 'States', to: '/masters/states', roles: [ROLES.SUPER_ADMIN] },
    ],
  },
];

const visibleTo = (sections: NavSection[], role: Role) =>
  sections.map((s) => ({ ...s, items: s.items.filter((i) => !i.roles || i.roles.includes(role)) })).filter((s) => s.items.length > 0);

/** Service department menu. A Sales Operator has none. */
export const navForRole = (role: Role) => (role === ROLES.SALES_OPERATOR ? [] : visibleTo(NAV_SECTIONS, role));

// ─── Sales & Trading department: its own menu, in its own sidebar panel ──────

export type Department = 'service' | 'sales';
export const departmentOf = (pathname: string): Department => (pathname === '/sales' || pathname.startsWith('/sales/') ? 'sales' : 'service');

/** `need` = the permission from Sales Role Settings; without one the page is for the Super Admin only. */
type SalesNavItem = NavItem & { need?: SalesPermission };
const SALES_NAV_SECTIONS: { title?: string; items: SalesNavItem[] }[] = [
  { items: [{ label: 'Sales Dashboard', to: '/sales', need: 'dashboard' }] },
  {
    title: 'Counter',
    items: [
      { label: 'Sales Billing', to: '/sales/billing', need: 'billing' },
      { label: 'Sales Invoices', to: '/sales/invoices', need: 'invoices' },
      { label: 'Returns & Credit', to: '/sales/returns', need: 'returns' },
      { label: 'Sales Cash Book', to: '/sales/cash', need: 'cash' },
    ],
  },
  {
    title: 'Sales Stock',
    items: [
      { label: 'Products & Stock', to: '/sales/stock', need: 'stock' },
      { label: 'Sales Purchase Entry', to: '/sales/purchases', need: 'purchases' },
      { label: 'Suppliers', to: '/sales/suppliers', need: 'suppliers' },
      { label: 'Send / Receive Stock', to: '/sales/transfers', need: 'transfers' },
      { label: 'Sales Stock Ledger', to: '/sales/ledger', need: 'ledger' },
    ],
  },
  { title: 'Reports', items: [{ label: 'Sales Reports', to: '/sales/reports', need: 'reports' }, { label: 'Change History', to: '/sales/history', need: 'history' }] },
  {
    title: 'Administration',
    items: [
      { label: 'Branch Overview', to: '/sales/branches' },
      { label: 'Sales Settings', to: '/sales/settings', need: 'settings' },
      { label: 'Sales Role Settings', to: '/sales/access' },
      { label: 'Sales Masters', to: '/sales/masters', need: 'masters' },
    ],
  },
];
export const salesNavFor = (can: ReadonlySet<SalesPermission>, isSuperAdmin: boolean): NavSection[] =>
  SALES_NAV_SECTIONS.map((s) => ({ ...s, items: s.items.filter((i) => (i.need ? can.has(i.need) : isSuperAdmin)) })).filter((s) => s.items.length > 0);
