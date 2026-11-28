import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { AuthProvider } from '@/lib/auth';
import WorldwideTranslator from '@/components/WorldwideTranslator';
import LiveChatWidget from '@/components/LiveChatWidget';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AuthProvider>
      <App />
      <WorldwideTranslator />
      <LiveChatWidget />
    </AuthProvider>
  </StrictMode>
);
