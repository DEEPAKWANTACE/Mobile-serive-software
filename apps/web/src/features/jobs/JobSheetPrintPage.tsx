import { useMemo, useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Link, useParams } from 'react-router';
import { PAYMENT_MODE_LABELS, type JobDto } from '@msm/shared';
import { Button } from '@/components/ui/Button';
import { formatCurrency, formatDateTime } from '@/lib/format';
import { useJob } from './api';
import { makeTestJob } from './testJob';
import { ShopHeader } from '@/features/settings/ShopHeader';

export function JobSheetPrintPage() {
  const { id = '' } = useParams();
  const [previewCopy, setPreviewCopy] = useState<'customer' | 'office'>('customer');
  const [printTarget, setPrintTarget] = useState<'both' | 'customer' | 'office'>('both');
  const isTest = id === 'test';
  const query = useJob(id, !isTest);
  const { isLoading, error } = query;
  const testJob = useMemo(() => (isTest ? makeTestJob() : null), [isTest]);
  const job = testJob ?? query.data;
  const pdfSheets = useRef<Partial<Record<'customer' | 'office', HTMLElement | null>>>({});
  const [makingPdf, setMakingPdf] = useState(false);
  if (!isTest && isLoading) return <div className="p-10 text-center text-slate-500">Loading…</div>;
  if (error || !job) return <div className="p-10 text-center text-slate-600">{error?.message ?? 'Job not found'}</div>;

  const printCopies = (target: 'both' | 'customer' | 'office') => {
    setPrintTarget(target);
    requestAnimationFrame(() => requestAnimationFrame(async () => {
      await document.fonts.ready;
      window.print();
    }));
  };

  /** Both copies as one PDF (an A5 page each): downloaded, or handed to the share sheet on a phone. */
  const downloadPdf = async () => {
    if (makingPdf) return;
    setMakingPdf(true);
    try {
      const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas-pro'), import('jspdf')]);
      await document.fonts.ready;
      const pdf = new jsPDF({ unit: 'mm', format: 'a5', orientation: 'portrait' });
      const pageW = pdf.internal.pageSize.getWidth();
      const pageH = pdf.internal.pageSize.getHeight();
      const margin = 5;
      for (const [i, copy] of (['customer', 'office'] as const).entries()) {
        const el = pdfSheets.current[copy];
        if (!el) throw new Error('Job sheet not ready');
        const canvas = await html2canvas(el, { scale: 2, backgroundColor: '#ffffff', useCORS: true });
        const ratio = Math.min((pageW - margin * 2) / canvas.width, (pageH - margin * 2) / canvas.height);
        if (i > 0) pdf.addPage('a5', 'portrait');
        pdf.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', (pageW - canvas.width * ratio) / 2, margin, canvas.width * ratio, canvas.height * ratio);
      }
      const fileName = `Job-Sheet-${serial(job.jobNumber)}.pdf`;
      const file = new File([pdf.output('blob')], fileName, { type: 'application/pdf' });
      if (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent) && navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: fileName });
      } else {
        pdf.save(fileName);
        toast.success('Job sheet PDF downloaded');
      }
    } catch (e) {
      if ((e as Error).name !== 'AbortError') toast.error('Could not create the job sheet PDF');
    } finally {
      setMakingPdf(false);
    }
  };

  return <div className="mx-auto max-w-[1600px]">
    <div className="mb-4 flex flex-wrap items-center justify-between gap-2 print:hidden">
      <Link to={isTest ? "/jobs" : `/jobs/${job.id}`} className="text-sm text-slate-500 hover:underline">← Back to job</Link>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => printCopies('both')}>Print Both</Button>
        <Button variant="secondary" onClick={() => printCopies('customer')}>Print Customer</Button>
        <Button variant="secondary" onClick={() => printCopies('office')}>Print Office Copy</Button>
        <Button variant="secondary" loading={makingPdf} onClick={() => void downloadPdf()}>{makingPdf ? 'Making PDF…' : 'Download PDF'}</Button>
      </div>
    </div>

    <div className="print:hidden">
      <div className="mb-4 flex border-b border-slate-300 xl:hidden" role="tablist" aria-label="Job sheet copy preview">
        {(['customer', 'office'] as const).map((copy) => <button
          key={copy}
          type="button"
          role="tab"
          aria-selected={previewCopy === copy}
          onClick={() => setPreviewCopy(copy)}
          className={`flex-1 border-b-2 px-5 py-2.5 text-center text-sm font-medium transition-colors ${previewCopy === copy ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-800'}`}
        >
          {copy === 'customer' ? 'Customer Copy' : 'Office Copy'}
        </button>)}
      </div>
      <div className="xl:hidden max-[559px]:overflow-x-auto max-[559px]:pb-2">
        <div className="max-[559px]:min-w-[560px]"><Sheet job={job} copy={previewCopy} /></div>
      </div>
      <div className="hidden gap-4 xl:grid xl:grid-cols-2">
        <Sheet job={job} copy="customer" />
        <Sheet job={job} copy="office" />
      </div>
    </div>

    {/* Off-screen, fixed-width copies the PDF is drawn from. */}
    <div aria-hidden className="pointer-events-none fixed top-0 left-[-10000px] w-[620px] print:hidden">
      <div ref={(el) => { pdfSheets.current.customer = el; }}><Sheet job={job} copy="customer" /></div>
      <div ref={(el) => { pdfSheets.current.office = el; }}><Sheet job={job} copy="office" /></div>
    </div>

    <div className="hidden print:block print:space-y-0">
      {(printTarget === 'both' || printTarget === 'customer') && <Sheet job={job} copy="customer" />}
      {(printTarget === 'both' || printTarget === 'office') && <div className={printTarget === 'both' ? 'print:break-before-page' : ''}><Sheet job={job} copy="office" /></div>}
    </div>
  </div>;
}

/** Printed serial without the legacy branch/month prefix. */
const serial = (jobNumber: string) => jobNumber.match(/\d+$/)?.[0] ?? jobNumber;

function Row({ label, children }: { label: string; children: ReactNode }) {
  return <div className="flex min-w-0 gap-2 print:gap-1"><span className="w-[5.5rem] shrink-0 font-semibold print:w-[17mm]">{label}:</span><span className="min-w-0 break-words">{children || '—'}</span></div>;
}

function PatternBoxes() {
  return <div className="grid w-[58px] grid-cols-3 gap-1">{Array.from({ length: 9 }, (_, i) => <span key={i} className="block aspect-square border border-black" />)}</div>;
}

function PrintCheckbox({ checked, children }: { checked: boolean; children: ReactNode }) {
  return <div className="flex items-center gap-1.5">
    <span className="flex size-3.5 shrink-0 items-center justify-center border border-black text-[10px] font-bold leading-none">{checked ? '✓' : ''}</span>
    <span>{children}</span>
  </div>;
}

function Sheet({ job, copy }: { job: JobDto; copy: 'customer' | 'office' }) {
  const multipleDevices = job.devices.length > 1;
  const accessories = multipleDevices
    ? job.devices.flatMap((device) => [...device.accessories, ...(device.accessoriesOther ? [device.accessoriesOther] : [])])
    : [...job.accessories, ...(job.accessoriesOther ? [job.accessoriesOther] : [])];
  const normalizedAccessories = accessories.map((accessory) => accessory.trim().toLocaleLowerCase());
  const accessoryChecked = (...names: string[]) => names.some((name) => normalizedAccessories.includes(name.toLocaleLowerCase()));
  const standardAccessoryNames = new Set(['sim card', 'sim', 'memory card', 'memory', 'back cover', 'cover']);
  const otherAccessories = accessories.filter((accessory) => !standardAccessoryNames.has(accessory.trim().toLocaleLowerCase()));
  const advance = job.payments.filter((p) => p.kind === 'ADVANCE');
  const product = job.accessoryName ?? (
    job.manualBrand || job.manualModel
      ? `${job.manualBrand ?? ''} ${job.manualModel ?? ''}`.trim()
      : `${job.brand?.name ?? ''} ${job.model?.name ?? ''}`.trim()
  );
  const deviceName = (device: JobDto['devices'][number]) => device.accessoryName ?? (
    device.manualBrand || device.manualModel
      ? `${device.manualBrand ?? ''} ${device.manualModel ?? ''}`.trim()
      : `${device.brand?.name ?? ''} ${device.model?.name ?? ''}`.trim()
  );
  const deviceProblem = (device: JobDto['devices'][number]) => [
    ...device.faults.map((fault) => fault.name),
    ...(device.manualFault ? [device.manualFault] : []),
    ...(device.customerComplaint ? [device.customerComplaint] : []),
  ].join(', ');
  return <article className="flex min-h-[270mm] flex-col rounded-lg border border-black bg-white p-3 text-black grayscale text-[14.5px] leading-snug print:box-border print:h-[196mm] print:min-h-0 print:w-[136mm] print:break-inside-avoid print:overflow-hidden print:rounded-none print:p-2 print:text-[10.5px] print:leading-tight">
    <header className="relative border-b border-black px-24 pb-2 text-center print:min-h-[24mm] print:shrink-0 print:px-[25mm] print:pb-1">
      <div className="font-bold">Inward Slip</div>
      <ShopHeader branch={job.branch} compact />
      <div className="absolute top-0 right-0 text-right font-semibold uppercase">{copy === 'customer' ? 'Customer Copy' : 'Office Copy'}</div>
    </header>
    <div className="grid grid-cols-2 gap-x-5 gap-y-1 border-b border-black py-2 print:min-h-[28mm] print:shrink-0 print:gap-x-3 print:py-1.5">
      <Row label="Date"><span className="whitespace-nowrap">{formatDateTime(job.createdAt)}</span></Row>
      <Row label="Job No."><span className="inline-block whitespace-nowrap rounded border-2 border-black bg-gray-200 px-1.5 font-mono text-[17px] font-extrabold tracking-wide print:px-1 print:text-[13px]">{serial(job.jobNumber)}</span></Row>
      <Row label="Customer">{job.customer.name}</Row>
      <Row label="Mobile"><span className="whitespace-nowrap font-mono">{job.customer.phone}</span></Row>
      <Row label="Address">{[job.customer.address, job.customer.village, job.customer.city].filter(Boolean).join(', ') || null}</Row>
      <Row label="Alternate"><span className="whitespace-nowrap font-mono font-bold">{job.customer.altPhone}</span></Row>
      <Row label="Received as">{job.customerType === 'RETAILER' ? `Retailer${job.retailer ? ` · ${job.retailer}` : ''}` : 'Customer'}</Row>
      <Row label="Inwarder">{job.inwardBy?.name ?? job.createdBy.name}</Row>
      <Row label="Engineer">{job.assignedEngineer?.name}</Row>
    </div>
    {multipleDevices ? (
      <div className="border-b border-black py-2 print:shrink-0 print:py-1">
        <div className="mb-1 font-semibold">Items ({job.devices.length})</div>
        <div className="divide-y divide-black border border-black">
          {job.devices.map((device, index) => {
            const received = [...device.accessories, ...(device.accessoriesOther ? [device.accessoriesOther] : [])];
            return (
              <div key={device.id} className="grid grid-cols-[1.2fr_1fr] gap-x-2 px-1.5 py-1 text-[0.9em]">
                <div><strong>{index + 1}. {deviceName(device)}</strong>{device.color ? ` · ${device.color}` : ''}<br /><span className="font-mono">{device.imei ?? device.serialNumber ?? ''}</span></div>
                <div><strong>Problem:</strong> {deviceProblem(device) || '—'}{received.length ? <><br /><strong>Received:</strong> {received.join(', ')}</> : null}</div>
              </div>
            );
          })}
        </div>
      </div>
    ) : <>
      <div className="space-y-1 border-b border-black py-2 print:min-h-[22mm] print:shrink-0 print:py-1">
        <Row label={job.jobType === 'ACCESSORY' ? 'Accessory' : 'Product'}>{product}</Row>
        <div className="grid grid-cols-2 gap-x-5 print:gap-x-3">
          <Row label="Type">{job.jobType === 'MOBILE' ? 'Mobile' : 'Accessory'}</Row>
          <Row label="Colour">{job.color}</Row>
        </div>
        <div className="grid grid-cols-2 gap-x-5 print:gap-x-3">
          <Row label="IMEI 1"><span className="font-mono">{job.imei}</span></Row>
          <Row label="IMEI 2"><span className="font-mono">{job.imei2}</span></Row>
        </div>
        <Row label="Serial No."><span className="font-mono">{job.serialNumber}</span></Row>
      </div>
      <div className="grid min-h-28 grid-cols-2 gap-5 border-b border-black py-2 print:min-h-[22mm] print:shrink-0 print:gap-3 print:py-1">
        <div><div className="border-b border-black font-semibold">Problem</div><p className="pt-1">{[...job.faults.map((f) => f.name), ...(job.manualFault ? [job.manualFault] : [])].join(', ')}</p><p>{job.customerComplaint}</p></div>
        <div><div className="border-b border-black font-semibold">Remark</div><p className="pt-1">{job.physicalConditionRemark ?? job.conditionNotes}</p></div>
      </div>
    </>}
    <div className="grid grid-cols-3 gap-5 border-b border-black py-4 print:min-h-[34mm] print:shrink-0 print:items-center print:gap-3 print:py-1">
      <div className="col-span-2">
        <div className="grid grid-cols-2 gap-x-4">
          <div className="space-y-1">
            <PrintCheckbox checked={accessoryChecked('SIM Card', 'SIM')}>SIM Card Return</PrintCheckbox>
            <PrintCheckbox checked={accessoryChecked('Memory Card', 'Memory')}>Memory Card Return</PrintCheckbox>
            <PrintCheckbox checked={accessoryChecked('Back Cover', 'Cover')}>Back Cover Return</PrintCheckbox>
          </div>
          <div className="space-y-1">
            <PrintCheckbox checked={job.phoneDamaged}>Device Damaged</PrintCheckbox>
            <PrintCheckbox checked={job.warranty === 'IN_WARRANTY'}>In Warranty</PrintCheckbox>
            <PrintCheckbox checked={job.warranty === 'OUT_OF_WARRANTY'}>Out Warranty</PrintCheckbox>
          </div>
        </div>
        <div className="mt-2 border-t border-black pt-1">
          <PrintCheckbox checked={!accessories.length}>No accessory received</PrintCheckbox>
          {!!otherAccessories.length && <div className="mt-1 text-[0.9em] text-black">Other accessories: {otherAccessories.join(', ')}</div>}
        </div>
      </div>
      <div>
        <div className="mb-2 flex items-end gap-2"><span className="font-semibold">Password:</span><span className="min-w-28 flex-1 px-1 font-mono">{job.devicePassword}</span></div>
        <div className="mb-1 font-semibold">Pattern:</div><PatternBoxes />
      </div>
    </div>
    {job.quotedParts.length > 0 && (
      <div className="border-b border-black py-2 print:shrink-0 print:py-1">
        <div className="font-semibold">Spare parts</div>
        <ul className="mt-0.5 text-[0.9em]">
          {job.quotedParts.map((p) => (
            <li key={p.id} className="flex justify-between gap-2">
              <span className="min-w-0 break-words"><span className="font-mono">{p.code}</span> {p.name}{p.color ? ` · ${p.color}` : ''}{p.quantity > 1 ? ` × ${p.quantity}` : ''}</span>
              <span className="whitespace-nowrap">{formatCurrency(p.unitPrice * p.quantity)}</span>
            </li>
          ))}
        </ul>
      </div>
    )}
    {!(job.approvedAt && job.estimateLines.length > 0) && job.estimateLines.some((l) => l.part) && (
      <div className="border-b border-black py-2 print:shrink-0 print:py-1">
        <div className="font-semibold">Parts used</div>
        <ul className="mt-0.5 text-[0.9em]">
          {job.estimateLines.filter((l) => l.part).map((l) => (
            <li key={l.id} className="flex justify-between gap-2">
              <span className="min-w-0 break-words"><span className="font-mono">{l.part!.code}</span> {l.part!.name}{l.warranty ? ` · Warranty ${l.warranty}` : ''}</span>
              <span className="whitespace-nowrap">{formatCurrency(l.amount)}</span>
            </li>
          ))}
        </ul>
      </div>
    )}
    {job.approvedAt && job.estimateLines.length > 0 ? (
      <div className="border-b border-black py-2 print:shrink-0 print:py-1">
        <div className="font-bold">Approved costing: {formatCurrency(job.approvedAmount ?? job.quotedAmount ?? 0)}</div>
        <ul className="mt-0.5 text-[0.9em]">
          {job.estimateLines.map((l) => (
            <li key={l.id} className="flex justify-between gap-2">
              <span>{l.part ? `${l.part.code} ${l.part.name}` : (l.fault?.name ?? l.description)}{l.warranty ? ` · Warranty ${l.warranty}` : ''}</span>
              <span className="whitespace-nowrap">{formatCurrency(l.amount)}</span>
            </li>
          ))}
        </ul>
      </div>
    ) : (
      <div className="border-b border-black py-2 font-bold print:flex print:min-h-[7mm] print:shrink-0 print:items-center print:py-1">Estimate Amount: {job.estimatedAmount !== null ? formatCurrency(job.estimatedAmount) : 'To be decided'}</div>
    )}
    {!!advance.length && <div className="border-b border-black py-2 print:shrink-0 print:py-1">Advance: <strong>{formatCurrency(advance.reduce((s, p) => s + p.amount, 0))}</strong> ({advance.map((p) => PAYMENT_MODE_LABELS[p.mode]).join(', ')})</div>}
    {(job.warrantyPeriod || job.warrantyTerms) && <div className="border-b border-black py-2 text-xs print:shrink-0 print:py-1 print:text-[9px]"><strong>Repair warranty:</strong> {job.warrantyPeriod || 'As stated'}{job.warrantyTerms && ` — ${job.warrantyTerms}`}</div>}
    <div lang="mr" className="flex-1 py-3 text-[12px] leading-relaxed text-black print:min-h-0 print:overflow-hidden print:py-1 print:text-[9px] print:leading-snug">
      <strong>सुचना:</strong>
      <p>१) पावती आणल्याशिवाय मोबाईल मिळणार नाही.</p>
      <p>२) आऊट वारंटी मोबाईल ३० दिवसाचे आत घेऊन जाणे.</p>
      <p>३) आऊट वारंटी मोबाईलमध्ये जी तक्रार आहे, त्यापेक्षा तक्रार वाढू शकते. किंवा मोबाईल बंद पडू शकतो.</p>
      <p>४) मोबाईल रिपेयर झाल्यानंतर मोबाईल चेक करून घेणे. नंतर कुठलीही तक्रार ऐकून घेतल्या जाणार नाही.</p>
      <p>५) सांगितलेल्या खर्चात बदल होऊ शकतो.</p>
    </div>
    <footer className="mt-auto flex min-h-[20mm] items-end justify-between border-t border-black pt-6 text-xs font-semibold print:min-h-[14mm] print:shrink-0 print:pb-1 print:pt-2 print:text-[9px]"><span>Customer Signature</span><span>Authorised Signature</span></footer>
  </article>;
}
