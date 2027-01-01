import { createRoot } from 'react-dom/client';
import { ErrorBoundary } from '../../components/ErrorBoundary';
import { ExcerptsPage } from '../../components/ExcerptsPage';
import '../../styles/app.css';

createRoot(document.getElementById('root') as HTMLElement).render(
  <ErrorBoundary>
    <ExcerptsPage />
  </ErrorBoundary>
);
