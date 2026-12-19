import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Loader2, Mic, Sparkles, Square, X } from 'lucide-react';
import { auth } from '../firebase';
import {
  checkSpellingAndGrammar,
  getSmartComposeSuggestion,
  GrammarSuggestion,
} from '../services/smartComposeService';

const MAX_RECORDING_SECONDS = 120;

function pickRecorderMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
    'audio/ogg',
  ];
  for (const type of candidates) {
    if (typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(type)) {
      return type;
    }
  }
  return '';
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Could not read recorded audio.'));
    reader.readAsDataURL(blob);
  });
}

function formatRecordingTimer(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

interface SmartComposeTextareaProps {
  value: string;
  onChange: (nextValue: string) => void;
  taskTitle?: string;
  placeholder?: string;
  rows?: number;
  maxLength?: number;
  id?: string;
  enableVoiceEnglish?: boolean;
}

export const SmartComposeTextarea: React.FC<SmartComposeTextareaProps> = ({
  value,
  onChange,
  taskTitle = '',
  placeholder = 'Write task details or deliverable instructions...',
  rows = 3,
  maxLength = 1000,
  id,
  enableVoiceEnglish = false,
}) => {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const mirrorRef = useRef<HTMLDivElement | null>(null);
  const valueRef = useRef(value);
  valueRef.current = value;

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const timerIntervalRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  const [isFocused, setIsFocused] = useState(false);
  const [caretAtEnd, setCaretAtEnd] = useState(true);
  const [dismissedCompletion, setDismissedCompletion] = useState<string | null>(null);
  const [ignoredSuggestionIds, setIgnoredSuggestionIds] = useState<Set<string>>(
    () => new Set()
  );

  const [voiceState, setVoiceState] = useState<'idle' | 'recording' | 'transcribing'>('idle');
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [voiceError, setVoiceError] = useState<string | null>(null);

  const releaseMediaResources = () => {
    if (timerIntervalRef.current !== null) {
      window.clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    }
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const recorder = mediaRecorderRef.current;
      if (recorder && recorder.state !== 'inactive') {
        recorder.onstop = null;
        recorder.stop();
      }
      mediaRecorderRef.current = null;
      releaseMediaResources();
    };
  }, []);

  const stopRecording = () => {
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      recorder.stop();
    } else {
      releaseMediaResources();
      if (mountedRef.current) {
        setVoiceState('idle');
        setRecordingSeconds(0);
      }
    }
  };

  const transcribeAudioBlob = async (blob: Blob, rawMimeType: string) => {
    const cleanMime = (rawMimeType || blob.type || 'audio/webm').split(';')[0].trim().toLowerCase();
    if (blob.size < 256) {
      if (mountedRef.current) {
        setVoiceState('idle');
        setVoiceError('No speech captured. Please hold on and try speaking again.');
      }
      return;
    }

    try {
      const currentUser = auth.currentUser;
      if (!currentUser) {
        throw new Error('Please sign in again to use voice input.');
      }
      const [audioBase64, idToken] = await Promise.all([
        blobToBase64(blob),
        currentUser.getIdToken(),
      ]);

      const resp = await fetch('/api/voice/transcribe-english', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ audioBase64, mimeType: cleanMime }),
      });

      const contentType = resp.headers.get('content-type') || '';
      const payload = contentType.includes('application/json')
        ? ((await resp.json()) as { text?: string; error?: string })
        : {};

      if (!resp.ok) {
        throw new Error(payload.error || 'Unable to convert voice to English text.');
      }

      const englishText = (payload.text || '').trim();
      if (!mountedRef.current) return;

      if (!englishText) {
        setVoiceError('No clear speech detected. Please try speaking again.');
      } else {
        const currentText = valueRef.current;
        const needsSpace = currentText.length > 0 && !/\s$/.test(currentText);
        const nextText = `${currentText}${needsSpace ? ' ' : ''}${englishText}`.slice(
          0,
          maxLength
        );
        onChange(nextText);
        setVoiceError(null);
        requestAnimationFrame(() => {
          if (textareaRef.current) {
            textareaRef.current.focus();
            textareaRef.current.setSelectionRange(nextText.length, nextText.length);
            setCaretAtEnd(true);
          }
        });
      }
    } catch (err) {
      if (mountedRef.current) {
        setVoiceError(
          err instanceof Error ? err.message : 'Unable to convert voice to English text.'
        );
      }
    } finally {
      if (mountedRef.current) {
        setVoiceState('idle');
        setRecordingSeconds(0);
      }
    }
  };

  const handleToggleVoice = async () => {
    setVoiceError(null);

    if (voiceState === 'transcribing') return;
    if (voiceState === 'recording') {
      stopRecording();
      return;
    }

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function' ||
      typeof MediaRecorder === 'undefined'
    ) {
      setVoiceError('Voice recording is not supported in this browser.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mountedRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }

      mediaStreamRef.current = stream;
      const mimeType = pickRecorderMimeType();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      audioChunksRef.current = [];
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (event: BlobEvent) => {
        if (event.data && event.data.size > 0) {
          audioChunksRef.current.push(event.data);
        }
      };

      recorder.onstop = () => {
        const finalMime = recorder.mimeType || mimeType || 'audio/webm';
        const chunks = audioChunksRef.current;
        audioChunksRef.current = [];
        mediaRecorderRef.current = null;
        releaseMediaResources();

        if (!mountedRef.current) return;
        const blob = new Blob(chunks, { type: finalMime });
        setVoiceState('transcribing');
        void transcribeAudioBlob(blob, finalMime);
      };

      recorder.start();
      setVoiceState('recording');
      setRecordingSeconds(0);

      timerIntervalRef.current = window.setInterval(() => {
        setRecordingSeconds((prev) => {
          const next = prev + 1;
          if (next >= MAX_RECORDING_SECONDS) {
            stopRecording();
          }
          return next;
        });
      }, 1000);
    } catch (err) {
      releaseMediaResources();
      const name = err instanceof Error ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setVoiceError(
          'Microphone access was blocked. Allow mic permission in your browser, or open the app in a new tab if inside a preview frame.'
        );
      } else if (name === 'NotFoundError') {
        setVoiceError('No microphone detected on this device.');
      } else {
        setVoiceError('Unable to access the microphone right now.');
      }
      setVoiceState('idle');
    }
  };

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
          className={`pointer-events-none absolute inset-0 py-2 pl-3 text-sm leading-relaxed whitespace-pre-wrap break-words overflow-hidden font-sans ${
            enableVoiceEnglish ? 'pr-12' : 'pr-3'
          }`}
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
          className={`relative z-10 w-full py-2 pl-3 text-sm leading-relaxed bg-transparent text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none resize-y font-sans ${
            enableVoiceEnglish ? 'pr-12' : 'pr-3'
          }`}
        />

        {enableVoiceEnglish && (
          <button
            type="button"
            onClick={() => void handleToggleVoice()}
            disabled={voiceState === 'transcribing'}
            title={
              voiceState === 'recording'
                ? 'Stop recording and convert to English text'
                : voiceState === 'transcribing'
                  ? 'Converting speech to English...'
                  : 'Speak in any language — converts to English text'
            }
            aria-label={
              voiceState === 'recording'
                ? 'Stop voice recording'
                : voiceState === 'transcribing'
                  ? 'Converting voice to English'
                  : 'Dictate in any language into English text'
            }
            className={`absolute top-2 right-2 z-20 inline-flex items-center justify-center w-8 h-8 rounded-md border transition-colors cursor-pointer disabled:opacity-70 ${
              voiceState === 'recording'
                ? 'bg-red-600 border-red-700 text-white animate-pulse'
                : voiceState === 'transcribing'
                  ? 'bg-yellow-100 dark:bg-yellow-400/20 border-yellow-300 dark:border-yellow-500/40 text-amber-800 dark:text-yellow-300'
                  : 'bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-yellow-50 dark:hover:bg-yellow-400/10 hover:border-yellow-400 hover:text-slate-900 dark:hover:text-yellow-300'
            }`}
          >
            {voiceState === 'recording' ? (
              <Square className="w-3.5 h-3.5 fill-current" />
            ) : voiceState === 'transcribing' ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Mic className="w-4 h-4" />
            )}
          </button>
        )}
      </div>

      {enableVoiceEnglish && (voiceState !== 'idle' || voiceError) && (
        <div
          role={voiceError ? 'alert' : 'status'}
          className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md border text-[11px] ${
            voiceError
              ? 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-900 text-red-700 dark:text-red-300'
              : voiceState === 'recording'
                ? 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-900 text-red-700 dark:text-red-300'
                : 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-200'
          }`}
        >
          <span className="inline-flex items-center gap-1.5">
            {voiceState === 'recording' ? (
              <>
                <span className="w-2 h-2 rounded-full bg-red-600 animate-pulse" />
                <span>
                  Listening in any language ({formatRecordingTimer(recordingSeconds)}) — click Stop for English text.
                </span>
              </>
            ) : voiceState === 'transcribing' ? (
              <>
                <Loader2 className="w-3 h-3 animate-spin" />
                <span>Converting speech to English text...</span>
              </>
            ) : (
              <span>{voiceError}</span>
            )}
          </span>
          {voiceError && (
            <button
              type="button"
              onClick={() => setVoiceError(null)}
              className="text-red-500 hover:text-red-700 dark:hover:text-red-200 cursor-pointer"
              aria-label="Dismiss voice error"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
      )}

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
