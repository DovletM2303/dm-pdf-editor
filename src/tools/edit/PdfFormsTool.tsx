import React, { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { CheckSquare, FolderUp, FormInput, Plus, Save } from 'lucide-react';
import { FileDropzone } from '../../components/common/FileDropzone';
import { JobProgressDrawer } from '../../components/common/JobProgressDrawer';
import { ResultSummaryCard } from '../../components/common/ResultSummaryCard';
import { ToolWorkspaceLayout } from '../../components/layout/ToolWorkspaceLayout';
import { PdfCanvasViewport } from '../../components/pdf/PdfCanvasViewport';
import { useJobRunner } from '../../hooks/useJobRunner';
import {
  AcroFormField,
  fetchFormFields,
  startApplyFormsJob,
} from '../../lib/editClient';
import { formatBytes, loadPdfDocument } from '../../lib/pdfLoader';
import { useAppStore } from '../../store/useAppStore';

interface NewFormFieldDraft {
  id: string;
  page_number: number;
  field_name: string;
  field_type: 'text' | 'checkbox' | 'combobox';
  rect_norm: [number, number, number, number];
  default_value: string | boolean;
  choices: string[];
}

export const PdfFormsTool: React.FC = () => {
  const activePdfPath = useAppStore((s) => s.activePdfPath);
  const [filePath, setFilePath] = useState<string | null>(activePdfPath);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [currentPage, setCurrentPage] = useState(1);

  const [fields, setFields] = useState<AcroFormField[]>([]);
  const [fieldValues, setFieldValues] = useState<Record<string, string | boolean>>({});
  const [newFields, setNewFields] = useState<NewFormFieldDraft[]>([]);
  const [flatten, setFlatten] = useState(false);

  // Add New Field Mode
  const [addMode, setAddMode] = useState<'fill' | 'add_text' | 'add_checkbox' | 'add_combobox'>('fill');
  const [newFieldName, setNewFieldName] = useState('custom_field_1');
  const [newComboChoices, setNewComboChoices] = useState('Option A, Option B, Option C');

  const overlayRef = useRef<HTMLDivElement | null>(null);
  const [dragStart, setDragStart] = useState<[number, number] | null>(null);
  const [dragCurrent, setDragCurrent] = useState<[number, number] | null>(null);

  const { job, isRunning, error, setError, runJob, cancelActiveJob, resetJob } =
    useJobRunner();

  useEffect(() => {
    if (!filePath) {
      setPdfDoc(null);
      setFields([]);
      setFieldValues({});
      setNewFields([]);
      return;
    }
    let cancelled = false;
    const load = async () => {
      setError(null);
      try {
        const [formRes, doc] = await Promise.all([
          fetchFormFields(filePath),
          loadPdfDocument(filePath),
        ]);
        if (cancelled) {
          doc.destroy();
          return;
        }
        setPdfDoc(doc);
        setFields(formRes.fields);
        const initMap: Record<string, string | boolean> = {};
        formRes.fields.forEach((f) => {
          initMap[f.field_name] = f.field_value;
        });
        setFieldValues(initMap);
        setNewFields([]);
        setCurrentPage(1);
      } catch (err: unknown) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load PDF forms.');
        }
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [filePath, setError]);

  const toNorm = (e: React.PointerEvent<HTMLDivElement>): [number, number] => {
    const rect = overlayRef.current!.getBoundingClientRect();
    return [
      Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width))),
      Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height))),
    ];
  };

  const handlePointerUp = () => {
    if (addMode === 'fill' || !dragStart || !dragCurrent) {
      setDragStart(null);
      setDragCurrent(null);
      return;
    }
    const x0 = Math.min(dragStart[0], dragCurrent[0]);
    const y0 = Math.min(dragStart[1], dragCurrent[1]);
    const x1 = Math.max(dragStart[0], dragCurrent[0]);
    const y1 = Math.max(dragStart[1], dragCurrent[1]);

    if (x1 - x0 > 0.015 && y1 - y0 > 0.012) {
      const ftype =
        addMode === 'add_checkbox'
          ? 'checkbox'
          : addMode === 'add_combobox'
          ? 'combobox'
          : 'text';
      const choices = newComboChoices
        .split(',')
        .map((c) => c.trim())
        .filter(Boolean);
      const uniqueName =
        newFieldName.trim() || `field_${fields.length + newFields.length + 1}`;
      setNewFields((prev) => [
        ...prev,
        {
          id: `nf-${Date.now()}`,
          page_number: currentPage,
          field_name: uniqueName,
          field_type: ftype,
          rect_norm: [x0, y0, x1, y1],
          default_value:
            ftype === 'checkbox'
              ? false
              : ftype === 'combobox'
              ? choices[0] ?? ''
              : '',
          choices,
        },
      ]);
      setNewFieldName(`field_${fields.length + newFields.length + 2}`);
      setAddMode('fill');
    }
    setDragStart(null);
    setDragCurrent(null);
  };

  const handleSave = async () => {
    if (!filePath || !window.dmPdfApi) return;
    const baseName = filePath.split(/[/\\]/).pop()?.replace(/\.pdf$/i, '') ?? 'form';
    const outPath = await window.dmPdfApi.saveFileDialog({
      title: 'Save PDF Form',
      defaultPath: `${baseName}_${flatten ? 'flattened' : 'filled'}.pdf`,
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    });
    if (!outPath) return;

    await runJob(() =>
      startApplyFormsJob({
        file_path: filePath,
        output_path: outPath,
        field_updates: fieldValues,
        new_fields: newFields.map((nf) => ({
          page_number: nf.page_number,
          field_name: nf.field_name,
          field_type: nf.field_type,
          rect_norm: nf.rect_norm,
          default_value: nf.default_value,
          choices: nf.choices,
        })),
        flatten,
      })
    );
  };

  const pageFields = fields.filter((f) => f.page_number === currentPage);
  const pageNewFields = newFields.filter((f) => f.page_number === currentPage);

  const result =
    job?.status === 'completed' && job.result
      ? (job.result as {
          output_path: string;
          updated_fields: number;
          created_fields: number;
          flattened: boolean;
          size_bytes: number;
        })
      : null;

  return (
    <ToolWorkspaceLayout
      title="PDF Forms"
      subtitle="Fill existing AcroForm fields, add new inputs/checkboxes/dropdowns, or flatten permanently."
      badgeText="Edit PDF"
      headerActions={
        filePath && (
          <button
            type="button"
            onClick={() => {
              setFilePath(null);
              resetJob();
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <FolderUp className="h-3.5 w-3.5" />
            Change PDF
          </button>
        )
      }
      sidebar={
        filePath && (
          <div className="space-y-4">
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Create New Field
              </h3>
              <div className="mt-2 grid grid-cols-2 gap-1.5 text-xs">
                {(
                  [
                    ['fill', 'Fill Mode'],
                    ['add_text', '+ Text Box'],
                    ['add_checkbox', '+ Checkbox'],
                    ['add_combobox', '+ Dropdown'],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setAddMode(id)}
                    className={`rounded-xl border py-1.5 font-semibold transition ${
                      addMode === id
                        ? 'border-indigo-600 bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300'
                        : 'border-slate-200 text-slate-600 dark:border-slate-700'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {addMode !== 'fill' && (
                <div className="mt-2 space-y-2 rounded-xl border border-indigo-200 bg-indigo-50/50 p-3 text-xs dark:border-indigo-900/50 dark:bg-indigo-950/30">
                  <div>
                    <label className="text-slate-600 dark:text-slate-300">
                      New Field Name
                    </label>
                    <input
                      type="text"
                      value={newFieldName}
                      onChange={(e) => setNewFieldName(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                    />
                  </div>
                  {addMode === 'add_combobox' && (
                    <div>
                      <label className="text-slate-600 dark:text-slate-300">
                        Choices (comma-separated)
                      </label>
                      <input
                        type="text"
                        value={newComboChoices}
                        onChange={(e) => setNewComboChoices(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                      />
                    </div>
                  )}
                  <p className="text-[11px] text-indigo-700 dark:text-indigo-300">
                    Drag a rectangle directly on the PDF page to place this field.
                  </p>
                </div>
              )}
            </div>

            {/* Form Fields Inspector */}
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Form Fields ({fields.length + newFields.length})
              </h3>
              {fields.length === 0 && newFields.length === 0 ? (
                <p className="mt-2 text-xs text-slate-400">
                  No AcroForm fields detected yet. Use "+ Text Box" above to add fields.
                </p>
              ) : (
                <div className="mt-2 max-h-56 space-y-2 overflow-y-auto pr-1 text-xs">
                  {fields.map((f) => (
                    <div
                      key={`${f.page_number}-${f.field_name}`}
                      className="rounded-xl border border-slate-200 p-2.5 dark:border-slate-800"
                    >
                      <div className="mb-1 flex items-center justify-between text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                        <span className="truncate">{f.field_label || f.field_name}</span>
                        <span className="text-slate-400">p.{f.page_number}</span>
                      </div>
                      {f.field_type === 'checkbox' ? (
                        <label className="flex cursor-pointer items-center gap-2">
                          <input
                            type="checkbox"
                            checked={Boolean(fieldValues[f.field_name])}
                            onChange={(e) =>
                              setFieldValues((prev) => ({
                                ...prev,
                                [f.field_name]: e.target.checked,
                              }))
                            }
                            className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                          />
                          <span>Checked</span>
                        </label>
                      ) : f.field_type === 'combobox' || f.field_type === 'listbox' ? (
                        <select
                          value={String(fieldValues[f.field_name] ?? '')}
                          onChange={(e) =>
                            setFieldValues((prev) => ({
                              ...prev,
                              [f.field_name]: e.target.value,
                            }))
                          }
                          className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 dark:border-slate-700 dark:bg-slate-950"
                        >
                          {f.choices.map((ch) => (
                            <option key={ch} value={ch}>
                              {ch}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type="text"
                          value={String(fieldValues[f.field_name] ?? '')}
                          onChange={(e) =>
                            setFieldValues((prev) => ({
                              ...prev,
                              [f.field_name]: e.target.value,
                            }))
                          }
                          className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 dark:border-slate-700 dark:bg-slate-950"
                        />
                      )}
                    </div>
                  ))}
                  {newFields.map((nf) => (
                    <div
                      key={nf.id}
                      className="flex items-center justify-between rounded-xl border border-indigo-200 bg-indigo-50/50 px-2.5 py-2 dark:border-indigo-900/50 dark:bg-indigo-950/30"
                    >
                      <span className="flex items-center gap-1.5 font-medium">
                        <Plus className="h-3 w-3 text-indigo-600" />
                        {nf.field_name} ({nf.field_type})
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setNewFields((prev) => prev.filter((x) => x.id !== nf.id))
                        }
                        className="text-[11px] text-rose-600 hover:underline"
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <label className="flex cursor-pointer items-start gap-2 text-xs">
              <input
                type="checkbox"
                checked={flatten}
                onChange={(e) => setFlatten(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600"
              />
              <span>
                <strong>Flatten forms on save</strong> (convert fields into permanent static text)
              </span>
            </label>

            <button
              type="button"
              disabled={isRunning || !pdfDoc}
              onClick={handleSave}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-indigo-500 disabled:opacity-50"
            >
              <Save className="h-4 w-4" />
              {flatten ? 'Save Flattened PDF' : 'Save Interactive Form'}
            </button>

            {error && (
              <p className="rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
                {error}
              </p>
            )}

            <JobProgressDrawer
              job={job}
              onCancel={cancelActiveJob}
              onDismiss={resetJob}
            />

            {result && (
              <ResultSummaryCard
                title={result.flattened ? 'Form Flattened & Saved' : 'Form Saved'}
                outputPath={result.output_path}
                metrics={[
                  { label: 'Updated', value: String(result.updated_fields) },
                  { label: 'Created', value: String(result.created_fields) },
                  { label: 'Size', value: formatBytes(result.size_bytes) },
                ]}
              />
            )}
          </div>
        )
      }
    >
      {!filePath ? (
        <div className="mx-auto mt-10 max-w-xl">
          <FileDropzone
            title="Drop a PDF form to fill or edit"
            subtitle="Interactive inputs appear right on the page — plus create new fields or flatten."
            onFilesSelected={(paths) => setFilePath(paths[0])}
          />
        </div>
      ) : pdfDoc ? (
        <PdfCanvasViewport
          pdfDoc={pdfDoc}
          currentPage={currentPage}
          onPageChange={setCurrentPage}
          overlay={
            <div
              ref={overlayRef}
              onPointerDown={(e) => {
                if (addMode === 'fill') return;
                const pt = toNorm(e);
                setDragStart(pt);
                setDragCurrent(pt);
              }}
              onPointerMove={(e) => {
                if (dragStart) setDragCurrent(toNorm(e));
              }}
              onPointerUp={handlePointerUp}
              className={`relative h-full w-full ${
                addMode === 'fill' ? 'cursor-default' : 'cursor-crosshair'
              }`}
            >
              {pageFields.map((f) => {
                const [x0, y0, x1, y1] = f.rect_norm;
                const style: React.CSSProperties = {
                  left: `${x0 * 100}%`,
                  top: `${y0 * 100}%`,
                  width: `${Math.max(2, (x1 - x0) * 100)}%`,
                  height: `${Math.max(2.2, (y1 - y0) * 100)}%`,
                };
                if (f.field_type === 'checkbox') {
                  return (
                    <button
                      key={f.field_name}
                      type="button"
                      style={style}
                      onClick={() =>
                        setFieldValues((prev) => ({
                          ...prev,
                          [f.field_name]: !prev[f.field_name],
                        }))
                      }
                      className="absolute flex items-center justify-center rounded border border-indigo-500 bg-indigo-50/80 text-indigo-700"
                    >
                      {fieldValues[f.field_name] && (
                        <CheckSquare className="h-3.5 w-3.5" />
                      )}
                    </button>
                  );
                }
                if (f.field_type === 'combobox') {
                  return (
                    <select
                      key={f.field_name}
                      style={style}
                      value={String(fieldValues[f.field_name] ?? '')}
                      onChange={(e) =>
                        setFieldValues((prev) => ({
                          ...prev,
                          [f.field_name]: e.target.value,
                        }))
                      }
                      className="absolute rounded border border-indigo-500 bg-indigo-50/90 px-1 text-xs text-slate-900"
                    >
                      {f.choices.map((ch) => (
                        <option key={ch} value={ch}>
                          {ch}
                        </option>
                      ))}
                    </select>
                  );
                }
                return (
                  <input
                    key={f.field_name}
                    type="text"
                    style={style}
                    value={String(fieldValues[f.field_name] ?? '')}
                    onChange={(e) =>
                      setFieldValues((prev) => ({
                        ...prev,
                        [f.field_name]: e.target.value,
                      }))
                    }
                    className="absolute rounded border border-indigo-500 bg-indigo-50/90 px-1.5 text-xs text-slate-900 outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                );
              })}

              {pageNewFields.map((nf) => {
                const [x0, y0, x1, y1] = nf.rect_norm;
                return (
                  <div
                    key={nf.id}
                    style={{
                      left: `${x0 * 100}%`,
                      top: `${y0 * 100}%`,
                      width: `${(x1 - x0) * 100}%`,
                      height: `${(y1 - y0) * 100}%`,
                    }}
                    className="pointer-events-none absolute flex items-center gap-1 rounded border-2 border-dashed border-indigo-600 bg-indigo-100/75 px-1.5 text-[10px] font-semibold text-indigo-800"
                  >
                    <FormInput className="h-3 w-3 shrink-0" />
                    <span className="truncate">{nf.field_name}</span>
                  </div>
                );
              })}

              {dragStart && dragCurrent && (
                <div
                  style={{
                    left: `${Math.min(dragStart[0], dragCurrent[0]) * 100}%`,
                    top: `${Math.min(dragStart[1], dragCurrent[1]) * 100}%`,
                    width: `${Math.abs(dragCurrent[0] - dragStart[0]) * 100}%`,
                    height: `${Math.abs(dragCurrent[1] - dragStart[1]) * 100}%`,
                  }}
                  className="pointer-events-none absolute rounded border-2 border-indigo-600 bg-indigo-500/15"
                />
              )}
            </div>
          }
        />
      ) : (
        <div className="flex h-full items-center justify-center text-sm text-slate-500">
          Loading PDF...
        </div>
      )}
    </ToolWorkspaceLayout>
  );
};
