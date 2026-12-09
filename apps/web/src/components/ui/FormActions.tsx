import { Button } from './Button';

/**
 * Cancel + Save. `onSaveAndAdd`: also a "Save & add another" button (forms that add a record), which saves and
 * leaves the form open, cleared, for the next one. `pending` says which of the two is saving.
 */
export function FormActions({ onCancel, loading, submitLabel = 'Save', onSaveAndAdd, pending }: {
  onCancel: () => void;
  loading: boolean;
  submitLabel?: string;
  onSaveAndAdd?: () => void;
  pending?: 'save' | 'add-another';
}) {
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
