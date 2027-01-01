import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { ErrorBoundary } from './components/ErrorBoundary'
import { escucharErroresDeCarga } from './services/cargaModulos'
import { permitirGirarEnTablet } from './services/orientacion'

escucharErroresDeCarga()
permitirGirarEnTablet()

// Solicitar persistencia de almacenamiento para evitar purgas del navegador
if (typeof window !== 'undefined' && navigator.storage && navigator.storage.persist) {
  navigator.storage.persist().catch(() => {});
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary variante="pantalla">
      <App />
    </ErrorBoundary>
  </StrictMode>,
)
