import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  RefreshCw,
  Send,
  ShieldCheck,
} from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
import {
  fetchPublishedPublicForm,
  submitPublicRequest,
} from '../services/publicRequestApi';
import { PublicFormField } from '../types';
import { validatePublicFormValues } from '../utils/publicFormDefaults';
import { HooraLogo } from './HooraLogo';
import { Moon, Sun } from 'lucide-react';

function createIdempotencyKey(): string {
  const rand =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
  return `pub_${rand}`;
}

interface SubmittedReceipt {
  requestId: string;
  submittedAtMs: number;
  title: string;
}

export const PublicRequestPage: React.FC = () => {
  const { theme, toggleTheme } = useTheme();
  const [fields, setFields] = useState<PublicFormField[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [honeypot, setHoneypot] = useState('');
  const [receipt, setReceipt] = useState<SubmittedReceipt | null>(null);
  const idempotencyKeyRef = useRef<string>(createIdempotencyKey());
  const inFlightRef = useRef(false);

  const loadForm = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await fetchPublishedPublicForm();
      const sorted = [...data.fields].sort((a, b) => a.order - b.order);
      setFields(sorted);
      setValues((prev) => {
        const next: Record<string, string> = {};
        for (const f of sorted) {
          next[f.id] = prev[f.id] ?? '';
        }
        return next;
      });
    } catch (err) {
      setLoadError(
        err instanceof Error
          ? err.message
          : 'Unable to load the request form. Please try again.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    document.title = 'Submit a Request — Hoora DA Team';
    void loadForm();
  }, [loadForm]);

  const handleFieldChange = (fieldId: string, nextVal: string) => {
    setValues((prev) => ({ ...prev, [fieldId]: nextVal }));
    if (fieldErrors[fieldId]) {
      setFieldErrors((prev) => {
        const copy = { ...prev };
        delete copy[fieldId];
        return copy;
      });
    }
    if (submitError) setSubmitError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inFlightRef.current || submitting) return;

    const validationErrors = validatePublicFormValues(fields, values);
    if (Object.keys(validationErrors).length > 0) {
      setFieldErrors(validationErrors);
      setSubmitError('Please review the highlighted fields before submitting.');
      const firstErrorId = fields.find((f) => validationErrors[f.id])?.id;
      if (firstErrorId) {
        document.getElementById(`pub-field-${firstErrorId}`)?.focus();
      }
      return;
    }

    inFlightRef.current = true;
    setSubmitting(true);
    setSubmitError(null);

    try {
      const res = await submitPublicRequest({
        values,
        idempotencyKey: idempotencyKeyRef.current,
        website_url_confirm: honeypot,
      });

      if (!res.ok) {
        if (res.fieldErrors) setFieldErrors(res.fieldErrors);
        setSubmitError(
          res.error || 'Could not save your request right now. Please try again.'
        );
        return;
      }

      setReceipt({
        requestId: res.requestId || 'REQ-SUBMITTED',
        submittedAtMs: res.submittedAtMs || Date.now(),
        title: res.title || values.fld_title || 'Your Request',
      });
    } catch {
      setSubmitError(
        'Network issue prevented submission. Your answers are preserved — click Submit Request to retry safely.'
      );
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  };

  const handleResetForNewRequest = () => {
    const empty: Record<string, string> = {};
    for (const f of fields) empty[f.id] = '';
    setValues(empty);
    setFieldErrors({});
    setSubmitError(null);
    setReceipt(null);
    idempotencyKeyRef.current = createIdempotencyKey();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const renderField = (field: PublicFormField) => {
    const error = fieldErrors[field.id];
    const value = values[field.id] ?? '';
    const inputId = `pub-field-${field.id}`;
    const baseClass = `w-full px-3.5 py-2.5 text-sm rounded-lg bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border transition-colors focus:outline-none focus:ring-2 focus:ring-yellow-400/50 ${
      error
        ? 'border-red-400 dark:border-red-500 focus:border-red-500'
        : 'border-slate-300 dark:border-slate-700 focus:border-yellow-500'
    }`;

    if (field.type === 'long_text') {
      return (
        <textarea
          id={inputId}
          rows={4}
          value={value}
          required={field.required}
          maxLength={4000}
          placeholder={field.placeholder || 'Enter details...'}
          onChange={(e) => handleFieldChange(field.id, e.target.value)}
          className={`${baseClass} resize-y min-h-[104px]`}
        />
      );
    }

    if (field.type === 'dropdown') {
      return (
        <select
          id={inputId}
          value={value}
          required={field.required}
          onChange={(e) => handleFieldChange(field.id, e.target.value)}
          className={`${baseClass} cursor-pointer`}
        >
          <option value="">{field.placeholder || `Select ${field.label}`}</option>
          {(field.options || []).map((opt) => (
            <option key={opt} value={opt}>
              {opt}
            </option>
          ))}
        </select>
      );
    }

    if (field.type === 'multiple_choice') {
      return (
        <div
          id={inputId}
          tabIndex={-1}
          role="radiogroup"
          aria-labelledby={`pub-label-${field.id}`}
          className="space-y-2 pt-0.5"
        >
          {(field.options || []).map((opt) => {
            const checked = value === opt;
            return (
              <label
                key={opt}
                className={`flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg border text-sm cursor-pointer transition-colors ${
                  checked
                    ? 'border-yellow-500 bg-yellow-50/70 dark:bg-yellow-400/10 text-slate-900 dark:text-slate-100 font-medium'
                    : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-900'
                }`}
              >
                <input
                  type="radio"
                  name={field.id}
                  value={opt}
                  checked={checked}
                  onChange={() => handleFieldChange(field.id, opt)}
                  className="accent-yellow-500 w-4 h-4 cursor-pointer"
                />
                <span>{opt}</span>
              </label>
            );
          })}
        </div>
      );
    }

    const inputType =
      field.type === 'email'
        ? 'email'
        : field.type === 'url'
          ? 'url'
          : field.type === 'date'
            ? 'date'
            : 'text';

    return (
      <input
        id={inputId}
        type={inputType}
        value={value}
        required={field.required}
        maxLength={field.type === 'url' ? 1000 : 400}
        placeholder={
          field.placeholder ||
          (field.type === 'url'
            ? 'https://...'
            : field.type === 'email'
              ? 'you@example.com'
              : '')
        }
        onChange={(e) => handleFieldChange(field.id, e.target.value)}
        className={baseClass}
      />
    );
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col transition-colors duration-150">
      <header className="sticky top-0 z-20 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-b border-slate-200 dark:border-slate-800">
        <div className="max-w-2xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <HooraLogo variant="horizontal" size="md" />
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </header>

      <main className="flex-1 w-full max-w-2xl mx-auto px-4 sm:px-6 py-8 sm:py-10">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm overflow-hidden">
          <div className="h-1.5 bg-yellow-400" aria-hidden="true" />

          {receipt ? (
            <div className="px-6 sm:px-8 py-10 text-center">
              <div className="w-12 h-12 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <h1 className="mt-4 font-display text-2xl font-semibold text-slate-900 dark:text-slate-100">
                Request Submitted
              </h1>
              <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 max-w-md mx-auto">
                Thank you! Your request has been received by the Hoora Data Analytics team and will be reviewed shortly.
              </p>

              <div className="mt-6 max-w-sm mx-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-4 text-left space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 dark:text-slate-400">Request ID</span>
                  <span className="font-mono font-semibold text-slate-900 dark:text-yellow-300">
                    {receipt.requestId}
                  </span>
                </div>
                <div className="flex items-start justify-between gap-2">
                  <span className="text-slate-500 dark:text-slate-400 shrink-0">Title</span>
                  <span className="font-medium text-slate-800 dark:text-slate-200 text-right">
                    {receipt.title}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 dark:text-slate-400">Submitted On</span>
                  <span className="font-medium text-slate-800 dark:text-slate-200 tabular-nums">
                    {new Date(receipt.submittedAtMs).toLocaleString('en-US', {
                      month: 'short',
                      day: 'numeric',
                      year: 'numeric',
                      hour: 'numeric',
                      minute: '2-digit',
                    })}
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={handleResetForNewRequest}
                className="mt-6 inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-slate-950 bg-yellow-400 hover:bg-yellow-300 rounded-lg transition-colors cursor-pointer"
              >
                Submit Another Request
              </button>
            </div>
          ) : (
            <>
              <div className="px-6 sm:px-8 pt-7 pb-5 border-b border-slate-100 dark:border-slate-800">
                <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                  Data &amp; Analytics Request Form
                </h1>
                <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
                  Submit a new request directly to the Hoora DA Team. No account or login is required.
                </p>
              </div>

              <div className="px-6 sm:px-8 py-6">
                {loading ? (
                  <div className="py-12 flex flex-col items-center justify-center gap-3 text-sm text-slate-500 dark:text-slate-400">
                    <Loader2 className="w-5 h-5 animate-spin text-yellow-500" />
                    <span>Loading form fields...</span>
                  </div>
                ) : loadError ? (
                  <div className="py-8 text-center space-y-3">
                    <AlertCircle className="w-6 h-6 text-red-500 mx-auto" />
                    <p className="text-sm text-slate-700 dark:text-slate-300">{loadError}</p>
                    <button
                      type="button"
                      onClick={() => void loadForm()}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-slate-950 bg-yellow-400 hover:bg-yellow-300 rounded-lg cursor-pointer"
                    >
                      <RefreshCw className="w-4 h-4" />
                      <span>Try Again</span>
                    </button>
                  </div>
                ) : (
                  <form onSubmit={handleSubmit} noValidate className="space-y-5">
                    {/* Honeypot field hidden from human visitors */}
                    <div
                      aria-hidden="true"
                      className="absolute -left-[9999px] w-px h-px overflow-hidden"
                    >
                      <label htmlFor="website_url_confirm">Leave this field empty</label>
                      <input
                        id="website_url_confirm"
                        name="website_url_confirm"
                        type="text"
                        tabIndex={-1}
                        autoComplete="off"
                        value={honeypot}
                        onChange={(e) => setHoneypot(e.target.value)}
                      />
                    </div>

                    {fields.map((field) => {
                      const err = fieldErrors[field.id];
                      return (
                        <div key={field.id} className="space-y-1.5">
                          <label
                            id={`pub-label-${field.id}`}
                            htmlFor={`pub-field-${field.id}`}
                            className="block text-sm font-medium text-slate-800 dark:text-slate-200"
                          >
                            {field.label}
                            {field.required ? (
                              <span className="text-red-500 ml-0.5" aria-hidden="true">
                                *
                              </span>
                            ) : (
                              <span className="ml-1.5 text-xs font-normal text-slate-400 dark:text-slate-500">
                                Optional
                              </span>
                            )}
                          </label>
                          {renderField(field)}
                          {err && (
                            <p className="text-xs text-red-600 dark:text-red-400 flex items-center gap-1">
                              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                              <span>{err}</span>
                            </p>
                          )}
                        </div>
                      );
                    })}

                    {submitError && (
                      <div
                        role="alert"
                        className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-xs text-red-700 dark:text-red-300 flex items-start gap-2"
                      >
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                        <span>{submitError}</span>
                      </div>
                    )}

                    <div className="pt-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                      <span className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                        <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        <span>No login or account required</span>
                      </span>
                      <button
                        type="submit"
                        disabled={submitting}
                        className="inline-flex items-center justify-center gap-2 px-6 py-2.5 text-sm font-semibold text-slate-950 bg-yellow-400 hover:bg-yellow-300 disabled:opacity-60 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                      >
                        {submitting ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            <span>Submitting...</span>
                          </>
                        ) : (
                          <>
                            <Send className="w-4 h-4" />
                            <span>Submit Request</span>
                          </>
                        )}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            </>
          )}
        </div>

        <p className="mt-6 text-center text-xs text-slate-400 dark:text-slate-500">
          Hoora Technologies · Data Analytics Team Request Portal
        </p>
      </main>
    </div>
  );
};

export default PublicRequestPage;
