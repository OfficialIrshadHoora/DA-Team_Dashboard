import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Sparkles, X } from 'lucide-react';
import {
  checkSpellingAndGrammar,
  getSmartComposeSuggestion,
  GrammarSuggestion,
} from '../services/smartComposeService';

interface SmartComposeTextareaProps {
  value: string;
  onChange: (nextValue: string) => void;
  taskTitle?: string;
  placeholder?: string;
  rows?: number;
  maxLength?: number;
  id?: string;
}

export const SmartComposeTextarea: React.FC<SmartComposeTextareaProps> = ({
  value,
  onChange,
  taskTitle = '',
  placeholder = 'Write task details or deliverable instructions...',
  rows = 3,
  maxLength = 1000,
  id,
}) => {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const mirrorRef = useRef<HTMLDivElement | null>(null);

  const [isFocused, setIsFocused] = useState(false);
  const [caretAtEnd, setCaretAtEnd] = useState(true);
  const [dismissedCompletion, setDismissedCompletion] = useState<string | null>(null);
  const [ignoredSuggestionIds, setIgnoredSuggestionIds] = useState<Set<string>>(
    () => new Set()
  );

  const rawSuggestion = useMemo(
    () => getSmartComposeSuggestion(value, taskTitle),
    [value, taskTitle]
  );

  const activeSuggestion =
    isFocused &&
    caretAtEnd &&
    rawSuggestion &&
    rawSuggestion.completion !== dismissedCompletion &&
    value.length + rawSuggestion.completion.length <= maxLength
      ? rawSuggestion
      : null;

  const grammarSuggestions = useMemo(
    () =>
      checkSpellingAndGrammar(value).filter((item) => !ignoredSuggestionIds.has(item.id)),
    [value, ignoredSuggestionIds]
  );

  useEffect(() => {
    setDismissedCompletion(null);
    if (!value) {
      setIgnoredSuggestionIds(new Set());
    }
  }, [value]);

  const syncCaretPosition = (el: HTMLTextAreaElement | null) => {
    if (!el) return;
    const atEnd =
      el.selectionStart === el.value.length && el.selectionEnd === el.value.length;
    setCaretAtEnd(atEnd);
  };

  const syncScroll = () => {
    if (textareaRef.current && mirrorRef.current) {
      mirrorRef.current.scrollTop = textareaRef.current.scrollTop;
    }
  };

  const acceptSuggestion = () => {
    if (!activeSuggestion) return;
    const next = `${value}${activeSuggestion.completion}`.slice(0, maxLength);
    onChange(next);
    setDismissedCompletion(null);
    requestAnimationFrame(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        textareaRef.current.setSelectionRange(next.length, next.length);
        setCaretAtEnd(true);
      }
    });
  };

  const applyGrammarSuggestion = (item: GrammarSuggestion) => {
    const updated =
      value.slice(0, item.start) + item.replacement + value.slice(item.end);
    onChange(updated.slice(0, maxLength));
  };

  const ignoreGrammarSuggestion = (id: string) => {
    setIgnoredSuggestionIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (!activeSuggestion) return;

    if (e.key === 'Tab') {
      e.preventDefault();
      acceptSuggestion();
      return;
    }

    if (e.key === 'ArrowRight' && caretAtEnd) {
      e.preventDefault();
      acceptSuggestion();
      return;
    }

    if (e.key === 'Escape') {
      e.preventDefault();
      setDismissedCompletion(activeSuggestion.completion);
    }
  };

  return (
    <div className="space-y-1.5">
      <div className="relative rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 focus-within:border-yellow-500 transition-colors">
        {/* Ghost completion overlay layer */}
        <div
          ref={mirrorRef}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 px-3 py-2 text-sm leading-relaxed whitespace-pre-wrap break-words overflow-hidden font-sans"
        >
          <span className="text-transparent">{value}</span>
          {activeSuggestion && (
            <span className="text-slate-400 dark:text-slate-500">
              {activeSuggestion.completion}
            </span>
          )}
        </div>

        <textarea
          ref={textareaRef}
          id={id}
          rows={rows}
          maxLength={maxLength}
          value={value}
          onChange={(e) => {
            onChange(e.target.value);
            syncCaretPosition(e.target);
          }}
          onFocus={(e) => {
            setIsFocused(true);
            syncCaretPosition(e.target);
          }}
          onBlur={() => setIsFocused(false)}
          onClick={(e) => syncCaretPosition(e.currentTarget)}
          onKeyUp={(e) => syncCaretPosition(e.currentTarget)}
          onScroll={syncScroll}
          onKeyDown={handleKeyDown}
          placeholder={activeSuggestion ? '' : placeholder}
          className="relative z-10 w-full px-3 py-2 text-sm leading-relaxed bg-transparent text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none resize-y font-sans"
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 min-h-[20px]">
        <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
          {activeSuggestion ? (
            <>
              <span className="inline-flex items-center gap-1 text-amber-700 dark:text-yellow-400 font-medium">
                <Sparkles className="w-3 h-3" />
                <span>Smart suggestion</span>
              </span>
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  acceptSuggestion();
                }}
                className="px-1.5 py-0.5 text-[11px] font-medium bg-yellow-100 dark:bg-yellow-400/20 text-slate-900 dark:text-yellow-300 border border-yellow-300/70 dark:border-yellow-500/30 rounded hover:bg-yellow-200 dark:hover:bg-yellow-400/30 cursor-pointer"
              >
                Tab / → Accept
              </button>
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  setDismissedCompletion(activeSuggestion.completion);
                }}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                Esc to dismiss
              </button>
            </>
          ) : (
            <span>
              Smart Compose active — press <kbd className="px-1 py-0.2 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded text-[10px]">Tab</kbd> when a grey suggestion appears.
            </span>
          )}
        </div>
        <span className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
          {value.length}/{maxLength}
        </span>
      </div>

      {grammarSuggestions.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          {grammarSuggestions.map((item) => (
            <div
              key={item.id}
              title={item.reason}
              className="inline-flex items-center gap-1.5 px-2 py-1 text-[11px] rounded-md bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/70 text-slate-700 dark:text-slate-200"
            >
              <span className="line-through text-slate-400 dark:text-slate-500">
                {item.issue}
              </span>
              <span aria-hidden="true">→</span>
              <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                {item.replacement === ' ' ? 'single space' : item.replacement}
              </span>
              <button
                type="button"
                onClick={() => applyGrammarSuggestion(item)}
                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-semibold bg-emerald-600 text-white rounded hover:bg-emerald-500 cursor-pointer"
              >
                <Check className="w-2.5 h-2.5" />
                <span>Fix</span>
              </button>
              <button
                type="button"
                onClick={() => ignoreGrammarSuggestion(item.id)}
                className="p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                aria-label="Ignore suggestion"
                title="Ignore"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
