import { createContext, useContext, type ReactNode } from 'react';

const Embedded = createContext(false);
/** Shows a whole page inside another one (a masters tab): its title is left out, its buttons stay. */
export const EmbeddedPage = ({ children }: { children: ReactNode }) => <Embedded value>{children}</Embedded>;

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  const embedded = useContext(Embedded);
  if (embedded) {
    return (
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-slate-500">{description}</p>
        {actions && <div className="flex gap-2">{actions}</div>}
      </div>
    );
  }
  return (
    <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold">{title}</h1>
        {description && <p className="mt-0.5 text-sm text-slate-500">{description}</p>}
      </div>
      {actions && <div className="flex gap-2">{actions}</div>}
    </div>
  );
}
