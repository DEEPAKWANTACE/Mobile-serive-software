import { useState } from 'react';
import { isValidImei } from '@msm/shared';
import { inputClass } from '@/components/ui/Field';
import { ImeiInput } from '@/features/jobs/ImeiInput';

export type PhoneEntry = { imei1: string; imei2: string | null };

/** One phone per line: its IMEI, then the second IMEI of a dual-SIM phone if there is one. */
export function readPhones(text: string): { phones: PhoneEntry[]; problem?: string } {
  const phones: PhoneEntry[] = [];
  const seen = new Set<string>();
  for (const [i, line] of text.split(/\r?\n/).entries()) {
    const numbers = line.match(/\d+/g);
    if (!numbers) continue;
    const bad = numbers.find((n) => !isValidImei(n));
    if (bad) return { phones, problem: `Line ${i + 1}: ${bad} is not a valid 15-digit IMEI` };
    if (numbers.length > 2) return { phones, problem: `Line ${i + 1}: one phone has at most two IMEIs. Put each phone on its own line` };
    const repeated = numbers.find((n, at) => seen.has(n) || numbers.indexOf(n) !== at);
    if (repeated) return { phones, problem: `Line ${i + 1}: IMEI ${repeated} is entered twice` };
    numbers.forEach((n) => seen.add(n));
    phones.push({ imei1: numbers[0]!, imei2: numbers[1] ?? null });
  }
  return { phones };
}

/** IMEI list for stock coming in: type, paste a column from Excel, use a barcode gun, or scan with the camera. */
export function PhonesInput({ value, onChange }: { value: string; onChange: (text: string) => void }) {
  const [single, setSingle] = useState('');
  const { phones, problem } = readPhones(value);
  const append = (imei: string) => {
    onChange(`${value.replace(/\s+$/, '')}${value.trim() ? '\n' : ''}${imei}\n`);
    setSingle('');
  };
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-medium text-slate-700">IMEI of each phone <span className="text-red-500">*</span></span>
        <span className={`text-xs ${problem ? 'text-red-600' : 'text-emerald-700'}`}>{phones.length} phone{phones.length === 1 ? '' : 's'}</span>
      </div>
      <textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        rows={4}
        aria-label="IMEI list"
        aria-invalid={!!problem || undefined}
        placeholder={'One phone per line. Dual SIM: both IMEIs on the same line\n356938035643809 356938035643817'}
        className={`${inputClass} font-mono`}
      />
      {problem && <p data-field-error className="text-xs text-red-600">{problem}</p>}
      <div className="max-w-sm">
        <ImeiInput
          value={single}
          placeholder="Or scan with the camera"
          aria-label="Scan one IMEI"
          onChange={(e) => {
            const v = e.target.value;
            if (isValidImei(v)) append(v);
            else setSingle(v);
          }}
        />
      </div>
    </div>
  );
}
