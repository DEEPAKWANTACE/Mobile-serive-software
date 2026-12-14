import { Button } from './Button';

/**
 * Cancel + Save. `onSaveAndAdd`: also a "Save & add another" button (forms that add a record), which saves and
 * leaves the form open, cleared, for the next one. `pending` says which of the two is saving.
 * `enterAddsAnother`: "Save & add another" is the main button, so Enter on the last field picks it. The form's
 * `onSubmit` must then save and add another, and `onSave` is the plain Save.
 */
export function FormActions({ onCancel, loading, submitLabel = 'Save', onSaveAndAdd, pending, enterAddsAnother }: {
  onCancel: () => void;
  loading: boolean;
  submitLabel?: string;
  onSaveAndAdd?: () => void;
  pending?: 'save' | 'add-another';
  enterAddsAnother?: { onSave: () => void; hint: string };
}) {
  if (enterAddsAnother) {
    return (
      <div className="pt-2">
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="secondary" onClick={enterAddsAnother.onSave} loading={loading && pending !== 'add-another'} disabled={loading}>
            {submitLabel}
          </Button>
          <Button type="submit" loading={loading && pending === 'add-another'} disabled={loading}>
            Save &amp; add another <kbd className="font-sans text-xs opacity-80">Enter ↵</kbd>
          </Button>
        </div>
        <p className="mt-1 text-right text-xs text-slate-500">{enterAddsAnother.hint}</p>
      </div>
    );
  }
  return (
    <div className="flex justify-end gap-2 pt-2">
      <Button variant="secondary" onClick={onCancel}>
        Cancel
      </Button>
      {onSaveAndAdd && (
        <Button variant="secondary" onClick={onSaveAndAdd} loading={loading && pending === 'add-another'} disabled={loading}>
          Save &amp; add another
        </Button>
      )}
      <Button type="submit" loading={loading && pending !== 'add-another'} disabled={loading}>
        {submitLabel}
      </Button>
    </div>
  );
}
