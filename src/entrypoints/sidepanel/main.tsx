import { createRoot } from 'react-dom/client';
import { ErrorBoundary } from '../../components/ErrorBoundary';
import { SidebarApp } from '../../components/SidebarApp';
import '../../styles/app.css';

createRoot(document.getElementById('root') as HTMLElement).render(
  <ErrorBoundary>
    <SidebarApp />
  </ErrorBoundary>
);
