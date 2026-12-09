/**
 * Enter in a form field moves to the next field of the same form, like Tab. On the last field Enter submits
 * as usual. Fields that handle Enter themselves (a Combobox picking an option, a textarea) are left alone.
 */
const FIELD = 'input:not([type=hidden]):not([type=button]):not([type=submit]):not([type=reset]):not([type=file]):not([type=image]), select, textarea';
const SKIP_TYPES = new Set(['button', 'submit', 'reset', 'file', 'image']);

const usable = (el: HTMLElement) =>
  !(el as HTMLInputElement).disabled &&
  !(el as HTMLInputElement).readOnly &&
  el.tabIndex >= 0 &&
  el.getClientRects().length > 0;

/** Focus the field after `from` in its form. Returns false when it is the last one (or not in a form). */
export function focusNextField(from: HTMLElement): boolean {
  const form = from.closest('form');
  if (!form) return false;
  const fields = Array.from(form.querySelectorAll<HTMLElement>(FIELD)).filter((el) => el === from || usable(el));
  const next = fields[fields.indexOf(from) + 1];
  if (!next) return false;
  next.focus();
  // A dropdown opens its list straight away (a Combobox opens on focus by itself).
  if (next instanceof HTMLSelectElement) {
    try {
      next.showPicker();
    } catch {
      /* older browsers: focus is enough */
    }
  }
  if (next instanceof HTMLInputElement && /^(text|search|tel|email|url|password|number|)$/.test(next.type)) next.select?.();
  return true;
}

export function installEnterToNext() {
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.defaultPrevented || e.isComposing || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;
    const t = e.target as HTMLElement;
    if (t instanceof HTMLInputElement ? SKIP_TYPES.has(t.type) : !(t instanceof HTMLSelectElement)) return;
    if (focusNextField(t)) e.preventDefault();
  });
}
