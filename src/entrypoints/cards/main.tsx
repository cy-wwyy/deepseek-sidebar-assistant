import { createRoot } from 'react-dom/client';
import { ErrorBoundary } from '../../components/ErrorBoundary';
import { KnowledgeCardsPage } from '../../components/KnowledgeCardsPage';
import '../../styles/app.css';

createRoot(document.getElementById('root') as HTMLElement).render(
  <ErrorBoundary>
    <KnowledgeCardsPage />
  </ErrorBoundary>
);
