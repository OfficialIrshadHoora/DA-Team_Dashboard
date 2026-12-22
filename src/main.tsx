import React, { Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { ThemeProvider } from './context/ThemeContext.tsx';
import './index.css';

const PublicRequestPage = React.lazy(() => import('./components/PublicRequestPage.tsx'));
const InternalApp = React.lazy(() => import('./App.tsx'));

const normalizedPath = window.location.pathname.replace(/\/+$/, '') || '/';
const isPublicRequestRoute = normalizedPath === '/public-request';

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <ThemeProvider>
      <Suspense
        fallback={
          <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 text-sm text-slate-500 dark:text-slate-400">
            Loading...
          </div>
        }
      >
        {isPublicRequestRoute ? <PublicRequestPage /> : <InternalApp />}
      </Suspense>
    </ThemeProvider>
  </ErrorBoundary>
);
