import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';
import { purgeDemoDataOnce } from '@/lib/demoAuth';
import { ErrorBoundary } from '@/components/feedback/ErrorBoundary';

purgeDemoDataOnce();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
