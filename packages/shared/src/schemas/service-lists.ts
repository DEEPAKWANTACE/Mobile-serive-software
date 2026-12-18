import { z } from 'zod';

/** Service dropdown lists kept by the Super Admin in Service Masters. Records keep the text, so a change never touches old jobs. */
export const SERVICE_LIST_TYPES = {
  EXPENSE: { label: 'Expense categories', one: 'category', hint: 'Day Book' },
  REPAIR_WARRANTY: { label: 'Repair warranty', one: 'warranty', hint: 'Costing of a job' },
  PART_WARRANTY: { label: 'Part warranty', one: 'warranty', hint: 'Parts Catalogue' },
} as const;
export type ServiceListType = keyof typeof SERVICE_LIST_TYPES;

const name = z.string().trim().min(2, 'Enter a name').max(60);
export const serviceListItemSchema = z.object({ type: z.enum(Object.keys(SERVICE_LIST_TYPES) as [ServiceListType, ...ServiceListType[]]), name });
export const serviceListItemUpdateSchema = z.object({ name, isActive: z.boolean() }).partial();
export type ServiceListItemData = z.output<typeof serviceListItemSchema>;
export type ServiceListItemUpdate = z.output<typeof serviceListItemUpdateSchema>;
export type ServiceListItemDto = { id: string; type: ServiceListType; name: string; isActive: boolean };

const DAYS = { day: 1, week: 7, month: 30, year: 365 } as const;
const daysOf = (text: string) => {
  const m = /(\d+)\s*(day|week|month|year)/i.exec(text);
  return m ? Number(m[1]) * DAYS[m[2]!.toLowerCase() as keyof typeof DAYS] : -1;
};
/** Order for warranty lists: "No warranty", 7 days, 1 month, 1 year. */
export const byDuration = (a: string, b: string) => daysOf(a) - daysOf(b) || a.localeCompare(b);
