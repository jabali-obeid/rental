import React, { useState, useId } from 'react';
import { getStoredSupabaseConfig, saveSupabaseConfig, getShareableConfigUrl, isSupabaseConfigured } from '../services/supabaseClient';
import { getGoogleSheetsWebhookUrl, saveGoogleSheetsWebhookUrl, isGoogleSheetsConfigured, googleSheetsService } from '../services/googleSheetsService';
import { soundService } from '../services/sound';
import { dataService } from '../services/dataService';
import { raftingWhatsappService } from '../services/raftingWhatsappService';
import { PinAuthLock } from './PinAuthLock';
import { isAdminPinCustomized, updateAdminPin } from '../services/pinService';
import { useDialogA11y } from '../hooks/useDialogA11y';
import { uiFeedback } from '../services/uiFeedback';
import {
  X,
  Database,
  Volume2,
  RefreshCw,
  Download,
  Check,
  Smartphone,
  Copy,
  Wifi,
  Send,
  Lock
} from 'lucide-react';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onOpenRaftingConfig?: () => void;
}

export const SettingsModal: React.FC<Props> = ({ isOpen, onClose, onOpenRaftingConfig }) => {
  const titleId = useId();
  const supabaseUrlId = useId();
  const supabaseKeyId = useId();

  const dialogRef = useDialogA11y(isOpen, onClose);

  const [config, setConfig] = useState(getStoredSupabaseConfig());
  const [sheetsUrl, setSheetsUrl] = useState(getGoogleSheetsWebhookUrl());
  const [sheetsStatus, setSheetsStatus] = useState<string>('');
  const [saveStatus, setSaveStatus] = useState<string>('');
  const [copiedLink, setCopiedLink] = useState<boolean>(false);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [activeTab, setActiveTab] = useState<'supabase' | 'audio' | 'data'>('supabase');
  const [pendingPinAction, setPendingPinAction] = useState<'backup' | 'reset' | null>(null);
  const [currentAdminPin, setCurrentAdminPin] = useState('');
  const [newAdminPin, setNewAdminPin] = useState('');
  const [confirmAdminPin, setConfirmAdminPin] = useState('');
  const [pinStatus, setPinStatus] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);
  const [adminPinCustomized, setAdminPinCustomized] = useState(() => isAdminPinCustomized());

  const handleChangeAdminPin = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinStatus(null);
    if (!/^\d{4}$/.test(newAdminPin)) {
      setPinStatus({ type: 'error', text: 'El nuevo PIN debe tener exactamente 4 números.' });
      return;
    }
    if (newAdminPin !== confirmAdminPin) {
      setPinStatus({ type: 'error', text: 'Los dos campos del nuevo PIN no coinciden.' });
      return;
    }
    const res = await updateAdminPin(currentAdminPin, newAdminPin);
    if (res.ok) {
      soundService.playSuccess();
      setAdminPinCustomized(true);
      setCurrentAdminPin('');
      setNewAdminPin('');
      setConfirmAdminPin('');
      setPinStatus({ type: 'ok', text: '¡PIN de Caja y Métricas actualizado con éxito!' });
    } else {
      soundService.playWarningBeep();
      setPinStatus({ type: 'error', text: res.error || 'No se pudo cambiar el PIN.' });
    }
  };

  if (!isOpen) return null;

  const isConnected = isSupabaseConfigured();

  const handleSaveSupabase = async (e: React.FormEvent) => {
    e.preventDefault();
    saveSupabaseConfig(config.url, config.key);
    dataService.initRealtimeSync();
    raftingWhatsappService.initSupabaseBridgeChannel();
    setSaveStatus('¡Conectando y activando tiempo real multi-dispositivo...!');
    const ok = await dataService.syncFromSupabase();
    if (ok) {
      setSaveStatus('¡Conectado! Todos los dispositivos compartirán la misma información.');
    } else {
      setSaveStatus('¡Credenciales guardadas con éxito!');
    }
    soundService.playSuccess();
    setTimeout(() => setSaveStatus(''), 4500);
  };

  const handleManualSync = async () => {
    setIsSyncing(true);
    const ok = await dataService.syncFromSupabase();
    setIsSyncing(false);
    if (ok) {
      soundService.playSuccess();
      setSaveStatus('¡Sincronización completada con la nube!');
      setTimeout(() => setSaveStatus(''), 3000);
    } else {
      uiFeedback.toast('No se pudo sincronizar. Verifica la conexión a internet y las credenciales.', 'error');
    }
  };

  const handleCopyDeviceLink = () => {
    const link = getShareableConfigUrl();
    if (!link) {
      uiFeedback.toast('Ingresa y guarda primero la URL y la Key de Supabase para generar el enlace.', 'error');
      return;
    }
    navigator.clipboard.writeText(link);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 3000);
  };

  const handleTestAudioAlarm = () => {
    soundService.playTimeAlert();
  };

  const handleTestChime = () => {
    soundService.playCashRegister();
  };

  const handleResetDemo = async () => {
    const confirmed = await uiFeedback.confirm({
      title: 'Reiniciar operación a cero',
      message: '¿Deseas reiniciar la operación a cero (0km)? Se liberarán todas las unidades de la flota y se vaciarán los alquileres y la caja a $0 para comenzar limpios.',
      confirmLabel: 'Sí, reiniciar a $0',
      destructive: true,
    });
    if (confirmed) {
      dataService.resetToCleanState();
      soundService.playSuccess();
      uiFeedback.toast('Sistema reiniciado a $0.', 'success');
      onClose();
    }
  };

  const handleExportJSON = () => {
    const fullBackup = {
      brand: 'Eco Aventura',
      categories: dataService.getCategories(),
      units: dataService.getUnits(),
      rentals: dataService.getRentals(),
      cashMovements: dataService.getCashMovements(),
      dailyClosings: dataService.getDailyClosings(),
      exportedAt: new Date().toISOString(),
    };
    const blob = new Blob([JSON.stringify(fullBackup, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `eco-aventura-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm animate-in fade-in duration-200"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="w-full max-w-lg rounded-[28px] bg-white border border-black/[0.08] shadow-2xl flex flex-col max-h-[90vh] overflow-hidden text-eco-dark focus:outline-none"
      >
        {/* Header */}
        <div className="p-4 border-b border-black/[0.06] bg-eco-cream flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-full bg-eco-dark flex items-center justify-center text-eco-gold">
              ⚙️
            </div>
            <div>
              <h3 id={titleId} className="text-sm font-extrabold text-eco-dark">Configuración - Eco Aventura</h3>
              <p className="text-[11px] text-eco-creamMuted">Multi-dispositivo, sonido y base de datos</p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Cerrar"
            onClick={onClose}
            className="p-1.5 rounded-full text-eco-creamMuted hover:text-eco-dark"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tab switcher */}
        <div className="flex border-b border-black/[0.06] bg-eco-surface p-1.5 gap-1">
          <button
            onClick={() => setActiveTab('supabase')}
            className={`flex-1 py-2 text-xs font-bold rounded-full transition-all ${activeTab === 'supabase'
              ? 'bg-eco-dark text-white shadow-sm'
              : 'text-eco-creamDark hover:text-eco-dark'
              }`}
          >
            Supabase / Enlace Móvil
          </button>
          <button
            onClick={() => setActiveTab('audio')}
            className={`flex-1 py-2 text-xs font-bold rounded-full transition-all ${activeTab === 'audio'
              ? 'bg-eco-dark text-white shadow-sm'
              : 'text-eco-creamDark hover:text-eco-dark'
              }`}
          >
            Audio & Alertas
          </button>
          <button
            onClick={() => setActiveTab('data')}
            className={`flex-1 py-2 text-xs font-bold rounded-full transition-all ${activeTab === 'data'
              ? 'bg-eco-dark text-white shadow-sm'
              : 'text-eco-creamDark hover:text-eco-dark'
              }`}
          >
            Datos & Backup
          </button>
        </div>

        {/* Tab Content */}
        <div className="p-5 overflow-y-auto space-y-4">
          {activeTab === 'supabase' && (
            <div className="space-y-4">
              {/* Connection Status Box */}
              <div className={`p-3.5 rounded-2xl border text-xs space-y-1.5 ${isConnected
                ? 'bg-[#DCFCE7] border-[#86EFAC] text-[#166534]'
                : 'bg-[#FEF3C7] border-[#FDE68A] text-[#92400E]'
                }`}>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 font-bold">
                    {isConnected ? (
                      <Wifi className="w-4 h-4 text-eco-leaf" />
                    ) : (
                      <Database className="w-4 h-4 text-[#D97706]" />
                    )}
                    <span>
                      {isConnected ? 'Tiempo Real Multi-Dispositivo Conectado' : 'Modo Almacenamiento Local (1 Dispositivo)'}
                    </span>
                  </div>
                  {isConnected && (
                    <button
                      onClick={handleManualSync}
                      disabled={isSyncing}
                      className="px-2.5 py-1 rounded-full bg-white hover:bg-eco-dark hover:text-white text-eco-dark border border-black/10 text-[10px] font-bold flex items-center gap-1 active:scale-95 transition-all"
                    >
                      <RefreshCw className={`w-3 h-3 ${isSyncing ? 'animate-spin' : ''}`} />
                      <span>{isSyncing ? 'Sincronizando...' : 'Sincronizar ahora'}</span>
                    </button>
                  )}
                </div>
                <p className="text-[11px] opacity-90 leading-relaxed">
                  {isConnected
                    ? 'Todos los celulares y computadoras conectados a esta misma base de datos verán los alquileres, flota y caja en tiempo real.'
                    : 'Para que dos o más dispositivos sincronicen en simultáneo, ingresa las credenciales de tu proyecto Supabase a continuación.'}
                </p>
              </div>

              {/* Cross-Device Share Link Card */}
              {isConnected && (
                <div className="p-3.5 rounded-2xl bg-eco-surface border border-black/[0.06] space-y-2.5">
                  <div className="flex items-center gap-2 text-xs font-bold text-eco-dark">
                    <Smartphone className="w-4 h-4 text-eco-dark" />
                    <span>Conectar otro celular al instante (Sin escribir claves)</span>
                  </div>
                  <p className="text-[11px] text-eco-creamMuted">
                    Copia este enlace y ábrelo o envíalo por WhatsApp al otro teléfono. Se configurará y sincronizará en tiempo real de forma 100% automática:
                  </p>
                  <button
                    type="button"
                    onClick={handleCopyDeviceLink}
                    className="w-full py-2.5 px-3 rounded-full bg-eco-gold hover:bg-[#f0c62d] text-eco-dark font-extrabold text-xs flex items-center justify-center gap-2 transition-all active:scale-95 shadow-sm"
                  >
                    {copiedLink ? <Check className="w-4 h-4 text-eco-leaf" /> : <Copy className="w-4 h-4 text-eco-dark" />}
                    <span>{copiedLink ? '¡Enlace de conexión copiado!' : 'Copiar enlace para el otro celular'}</span>
                  </button>
                </div>
              )}

              {/* Form to enter/update Supabase Credentials */}
              <form onSubmit={handleSaveSupabase} className="space-y-3">
                <div>
                  <label htmlFor={supabaseUrlId} className="text-xs font-bold text-eco-creamDark block mb-1">
                    SUPABASE PROJECT URL
                  </label>
                  <input
                    id={supabaseUrlId}
                    type="url"
                    placeholder="https://xyzcompany.supabase.co"
                    value={config.url}
                    onChange={(e) => setConfig({ ...config, url: e.target.value })}
                    className="w-full bg-eco-surface border border-black/[0.08] rounded-xl px-3 py-2.5 text-xs text-eco-dark placeholder-eco-creamMuted focus:outline-none focus:border-eco-dark font-mono"
                  />
                </div>

                <div>
                  <label htmlFor={supabaseKeyId} className="text-xs font-bold text-eco-creamDark block mb-1">
                    SUPABASE ANON PUBLIC KEY
                  </label>
                  <input
                    id={supabaseKeyId}
                    type="password"
                    placeholder="eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
                    value={config.key}
                    onChange={(e) => setConfig({ ...config, key: e.target.value })}
                    className="w-full bg-eco-surface border border-black/[0.08] rounded-xl px-3 py-2.5 text-xs text-eco-dark placeholder-eco-creamMuted focus:outline-none focus:border-eco-dark font-mono"
                  />
                </div>

                {saveStatus && (
                  <div className="p-2.5 rounded-xl bg-[#DCFCE7] border border-[#86EFAC] text-[#166534] text-xs font-bold flex items-center gap-2">
                    <Check className="w-4 h-4 text-eco-leaf" />
                    <span>{saveStatus}</span>
                  </div>
                )}

                <button
                  type="submit"
                  className="w-full py-3.5 rounded-full bg-eco-dark text-white font-black text-xs tracking-wider shadow-md active:scale-98 transition-all hover:bg-eco-forestLight"
                >
                  GUARDAR Y ACTIVAR TIEMPO REAL
                </button>
              </form>
            </div>
          )}

          {activeTab === 'audio' && (
            <div className="space-y-3.5">
              <div className="p-3.5 rounded-2xl bg-eco-surface border border-black/[0.06] text-xs text-eco-creamDark">
                <div className="flex items-center gap-2 font-bold text-eco-dark mb-1">
                  <Volume2 className="w-4 h-4 text-eco-dark" />
                  <span>Sintetizador Web Audio API</span>
                </div>
                <p className="text-[11px] text-eco-creamMuted">
                  Las alertas y alarmas se generan por hardware directamente en el altavoz del celular, garantizando funcionamiento instantáneo en playa o parque sin conexión.
                </p>
              </div>

              <div className="space-y-2">
                <button
                  type="button"
                  onClick={handleTestAudioAlarm}
                  className="w-full py-3 px-4 rounded-2xl bg-[#FEE2E2] border border-[#FCA5A5] text-[#991B1B] text-xs font-bold flex items-center justify-between hover:bg-[#FECACA] active:scale-98 transition-all"
                >
                  <span>Probar Alarma de Tiempo Cumplido (Rojo)</span>
                  <span className="text-base">🚨</span>
                </button>

                <button
                  type="button"
                  onClick={handleTestChime}
                  className="w-full py-3 px-4 rounded-2xl bg-eco-gold border border-black/10 text-eco-dark text-xs font-bold flex items-center justify-between hover:bg-[#f0c62d] active:scale-98 transition-all"
                >
                  <span>Probar Sonido de Cobro / Caja Registradora</span>
                  <span className="text-base">🔔</span>
                </button>
              </div>
            </div>
          )}

          {activeTab === 'data' && (
            <div className="space-y-3">
              {/* Seguridad: PIN exclusivo para Caja y Métricas */}
              <form
                onSubmit={handleChangeAdminPin}
                className="p-3.5 rounded-2xl bg-eco-surface border border-black/[0.06] space-y-2.5"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 font-bold text-xs text-eco-dark">
                    <Lock className="w-4 h-4 text-eco-dark" />
                    <span>PIN de Caja y Métricas</span>
                  </div>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white border border-black/10 text-eco-creamDark">
                    {adminPinCustomized ? 'Personalizado' : 'Por defecto: 1234'}
                  </span>
                </div>
                <p className="text-[11px] text-eco-creamMuted">
                  Clave de 4 dígitos separada para proteger el acceso a Caja Diaria y Métricas.
                </p>
                <div className="grid grid-cols-3 gap-2">
                  <input
                    type="password"
                    inputMode="numeric"
                    maxLength={4}
                    placeholder="PIN actual"
                    value={currentAdminPin}
                    onChange={(e) => setCurrentAdminPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                    className="w-full px-3 py-2 rounded-xl bg-white border border-black/10 text-xs font-mono font-bold text-center text-eco-dark focus:outline-none focus:border-eco-dark"
                  />
                  <input
                    type="password"
                    inputMode="numeric"
                    maxLength={4}
                    placeholder="Nuevo (4)"
                    value={newAdminPin}
                    onChange={(e) => setNewAdminPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                    className="w-full px-3 py-2 rounded-xl bg-white border border-black/10 text-xs font-mono font-bold text-center text-eco-dark focus:outline-none focus:border-eco-dark"
                  />
                  <input
                    type="password"
                    inputMode="numeric"
                    maxLength={4}
                    placeholder="Repetir"
                    value={confirmAdminPin}
                    onChange={(e) => setConfirmAdminPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                    className="w-full px-3 py-2 rounded-xl bg-white border border-black/10 text-xs font-mono font-bold text-center text-eco-dark focus:outline-none focus:border-eco-dark"
                  />
                </div>
                <button
                  type="submit"
                  className="w-full py-2 px-3 rounded-xl bg-eco-dark text-white text-xs font-bold hover:bg-eco-forestLight transition-all"
                >
                  Cambiar PIN de Caja y Métricas
                </button>
                {pinStatus && (
                  <p
                    className={`text-[11px] font-semibold ${pinStatus.type === 'ok' ? 'text-emerald-700' : 'text-rose-600'
                      }`}
                  >
                    {pinStatus.text}
                  </p>
                )}
              </form>

              {/* Google Sheets Auto-Sync */}
              <div className="p-3.5 rounded-2xl bg-eco-surface border border-black/[0.06] space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 font-bold text-xs text-eco-dark">
                    <span>📊</span>
                    <span>Sincronización Google Sheets (Excel)</span>
                  </div>
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${isGoogleSheetsConfigured()
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-zinc-200 text-zinc-600'
                      }`}
                  >
                    {isGoogleSheetsConfigured() ? 'Activo' : 'Sin configurar'}
                  </span>
                </div>
                <p className="text-[11px] text-eco-creamMuted">
                  Escribe cada alquiler en su pestaña (CARROS, KARTING, MONOPATIN, KAYAK) y lo pinta de rosa al devolverlo.
                </p>
                <input
                  type="url"
                  value={sheetsUrl}
                  onChange={(e) => setSheetsUrl(e.target.value)}
                  placeholder="https://script.google.com/macros/s/.../exec"
                  className="w-full px-3 py-2 rounded-xl bg-white border border-black/10 text-xs text-eco-dark focus:outline-none focus:ring-2 focus:ring-eco-dark/20"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      saveGoogleSheetsWebhookUrl(sheetsUrl);
                      if (sheetsUrl.trim()) {
                        await googleSheetsService.testConnection();
                        soundService.playSuccess();
                        setSheetsStatus('URL guardada y ping enviado al Sheet.');
                      } else {
                        setSheetsStatus('Sincronización desactivada.');
                      }
                      setTimeout(() => setSheetsStatus(''), 3500);
                    }}
                    className="flex-1 py-2 px-3 rounded-xl bg-eco-dark text-white text-xs font-bold hover:bg-black transition-all"
                  >
                    Guardar y Probar Conexión
                  </button>
                </div>
                {sheetsStatus && (
                  <p className="text-[11px] font-semibold text-emerald-700">{sheetsStatus}</p>
                )}
              </div>

              <div className="p-3 rounded-2xl bg-eco-surface border border-black/[0.06] text-xs text-eco-creamMuted">
                <p className="text-[11px]">
                  Herramientas de respaldo local y restauración para la flota de Eco Aventura.
                </p>
              </div>

              <button
                type="button"
                onClick={() => setPendingPinAction('backup')}
                className="w-full py-3 px-4 rounded-2xl bg-eco-surface border border-black/[0.06] text-eco-dark text-xs font-bold flex items-center justify-between hover:bg-[#EAE4D3] active:scale-98 transition-all"
              >
                <div className="flex items-center gap-2">
                  <Download className="w-4 h-4 text-eco-dark" />
                  <span>Descargar Backup JSON Completo</span>
                </div>
                <span className="inline-flex items-center gap-1 text-[10px] text-eco-creamMuted font-semibold">
                  <Lock className="w-3 h-3" />
                  <span>Requiere PIN</span>
                </span>
              </button>

              {onOpenRaftingConfig && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenRaftingConfig();
                  }}
                  className="w-full py-3 px-4 rounded-2xl bg-eco-gold border border-black/10 text-eco-dark text-xs font-bold flex items-center justify-between hover:bg-[#f0c62d] active:scale-98 transition-all"
                >
                  <div className="flex items-center gap-2">
                    <Send className="w-4 h-4 text-eco-dark" />
                    <span>Plantillas de Rafting (Pomelos) y WhatsApp QR</span>
                  </div>
                  <span className="text-[10px] font-extrabold text-eco-dark">Editar 12 mensajes / QR</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setPendingPinAction('reset')}
                className="w-full py-3 px-4 rounded-2xl bg-[#FEF3C7] border border-[#FDE68A] text-[#92400E] text-xs font-bold flex items-center justify-between hover:bg-[#FDE68A] active:scale-98 transition-all"
              >
                <div className="flex items-center gap-2">
                  <RefreshCw className="w-4 h-4 text-[#D97706]" />
                  <span>Reiniciar Operación a Cero (0km)</span>
                </div>
                <span className="inline-flex items-center gap-1 text-[10px] text-[#92400E] font-semibold">
                  <Lock className="w-3 h-3" />
                  <span>Requiere PIN</span>
                </span>
              </button>
            </div>
          )}
        </div>
      </div>

      {pendingPinAction && (
        <PinAuthLock
          mode="admin"
          persistSession={false}
          title={
            pendingPinAction === 'backup'
              ? 'Descargar Backup Completo'
              : 'Reiniciar Operación a Cero'
          }
          subtitle="Ingresá el PIN de Caja y Métricas para autorizar esta acción"
          onCancel={() => setPendingPinAction(null)}
          onUnlock={() => {
            const action = pendingPinAction;
            setPendingPinAction(null);
            if (action === 'backup') {
              handleExportJSON();
              uiFeedback.toast('Backup JSON descargado.', 'success');
            } else {
              void handleResetDemo();
            }
          }}
        />
      )}
    </div>
  );
};
