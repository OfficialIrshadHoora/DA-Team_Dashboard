import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error.message || 'An unexpected error occurred.',
    };
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    let friendly = this.state.message;
    try {
      const parsed = JSON.parse(this.state.message);
      if (parsed && parsed.error) {
        friendly = `${parsed.operationType?.toUpperCase() || 'DATA'} error on ${
          parsed.path || 'workspace'
        }: ${parsed.error}`;
      }
    } catch {
      // Plain error string
    }

    return (
      <div className="min-h-screen bg-white dark:bg-slate-950 flex items-center justify-center p-6">
        <div className="max-w-md w-full border border-slate-200 dark:border-slate-800 rounded-xl p-6 bg-white dark:bg-slate-900 shadow-sm">
          <div className="flex items-center gap-2.5 text-red-600 dark:text-red-400 mb-3">
            <AlertTriangle className="w-5 h-5 shrink-0" />
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Something went wrong
            </h2>
          </div>
          <p className="text-sm text-slate-600 dark:text-slate-400 break-words leading-relaxed">
            {friendly}
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-5 inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-slate-900 bg-yellow-400 rounded-md hover:bg-yellow-300 transition-colors cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" />
            <span>Reload Workspace</span>
          </button>
        </div>
      </div>
    );
  }
}
