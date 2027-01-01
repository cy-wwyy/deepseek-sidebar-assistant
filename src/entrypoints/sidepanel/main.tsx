import { createRoot } from 'react-dom/client';
import { SidebarApp } from '../../components/SidebarApp';
import '../../styles/app.css';

createRoot(document.getElementById('root') as HTMLElement).render(<SidebarApp />);
