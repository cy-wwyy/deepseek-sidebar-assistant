import { createRoot } from 'react-dom/client';
import { ErrorBoundary } from '../../components/ErrorBoundary';
import { OptionsPage } from '../../components/OptionsPage';
import '../../styles/app.css';

createRoot(document.getElementById('root') as HTMLElement).render(
  <ErrorBoundary>
    <OptionsPage />
  </ErrorBoundary>
);
