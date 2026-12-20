import React, { useState, useEffect, useId } from 'react';
import {
  X,
  Send,
  Phone,
  CheckCircle2,
  AlertCircle,
  Image as ImageIcon,
  History,
  Settings2,
  Share2,
  ExternalLink,
  Copy,
  Check,
  RefreshCw,
  Sparkles,
  Download,
  Cloud,
  Tablet,
} from 'lucide-react';
import {
  raftingWhatsappService,
  RaftingMessageStep,
  RaftingTemplateId,
  RAFTING_ARRIVALS,
  BridgeLiveState,
  SendProgressUpdate,
  RaftingSendHistoryItem,
} from '../services/raftingWhatsappService';
import {
  ARGENTINA_CODE,
  buildWhatsappPhone,
  getPhoneCountry,
  splitInternationalPhone,
} from '../services/phoneCountries';
import { soundService } from '../services/sound';
import { useDialogA11y } from '../hooks/useDialogA11y';
import { uiFeedback } from '../services/uiFeedback';
import { PhoneCountrySelect } from './PhoneCountrySelect';
import { RaftingStepsTab } from './rafting/RaftingStepsTab';
import { RaftingQrTab } from './rafting/RaftingQrTab';
import { RaftingHistoryTab } from './rafting/RaftingHistoryTab';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  initialTab?: 'send' | 'steps' | 'qr' | 'history';
}

export const RaftingWhatsappModal: React.FC<Props> = ({
  isOpen,
  onClose,
  initialTab = 'send',
}) => {
  const titleId = useId();
  const dialogRef = useDialogA11y(isOpen, onClose);
  const [activeTab, setActiveTab] = useState<'send' | 'steps' | 'qr' | 'history'>(initialTab);
  const [phone, setPhone] = useState('');
  const [countryCode, setCountryCode] = useState(ARGENTINA_CODE);
  const [clientLabel, setClientLabel] = useState('');
  const [bridgeState, setBridgeState] = useState<BridgeLiveState>(
    raftingWhatsappService.getBridgeState()
  );
  const [template, setTemplate] = useState<RaftingTemplateId>(() => raftingWhatsappService.getTemplate());
  const [steps, setSteps] = useState<RaftingMessageStep[]>(() =>
    raftingWhatsappService.getSteps(raftingWhatsappService.getTemplate())
  );
  const [history, setHistory] = useState<RaftingSendHistoryItem[]>(() =>
    raftingWhatsappService.getHistory()
  );
  const [bridgeConfig, setBridgeConfig] = useState(() =>
    raftingWhatsappService.getBridgeConfig()
  );

  // Sending & tablet UX state
  const [isSending, setIsSending] = useState(false);
  const [isSharingPhotos, setIsSharingPhotos] = useState(false);
  const [step1Done, setStep1Done] = useState(false);
  const [step2Done, setStep2Done] = useState(false);
  const [showPhotoGallery, setShowPhotoGallery] = useState(false);
  const [progress, setProgress] = useState<SendProgressUpdate | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [isCheckingQr, setIsCheckingQr] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
      const currentTemplate = raftingWhatsappService.getTemplate();
      setTemplate(currentTemplate);
      setSteps(raftingWhatsappService.getSteps(currentTemplate));
      setHistory(raftingWhatsappService.getHistory());
      setBridgeConfig(raftingWhatsappService.getBridgeConfig());
      raftingWhatsappService.checkBridgeNow();
    }
  }, [isOpen, initialTab]);

  useEffect(() => {
    const unsubscribe = raftingWhatsappService.subscribeState((state) => {
      setBridgeState(state);
    });
    return unsubscribe;
  }, []);

  if (!isOpen) return null;

  const country = getPhoneCountry(countryCode);
  const formattedPhone = buildWhatsappPhone(phone, countryCode);
  const enabledSteps = steps.filter((s) => s.enabled);
  const imageSteps = enabledSteps.filter((s) => s.type === 'image' && s.imageUrl);
  const isPre = template === 'pre';
  const isTraslado = template === 'traslado';
  const photosLabel = template === 'propio' ? 'Fotos del Camino' : 'Fotos del Río';
  const templateName = isPre ? 'Pre-compra' : isTraslado ? 'Post-compra con traslado' : 'Post-compra con auto propio';
  const step1Label = isPre
    ? 'Abrir WhatsApp con Precios y Opciones'
    : isTraslado
      ? 'Abrir WhatsApp con Horario y Contacto'
      : 'Abrir WhatsApp con Textos, Mapa y Contacto';

  /** Si pegan "+598 99...", se elige solo el país */
  const handlePhoneInput = (value: string) => {
    const parts = splitInternationalPhone(value);
    if (parts) setCountryCode(parts.code);
    setPhone(parts ? parts.phone : value);
  };

  const handleChangeTemplate = (next: RaftingTemplateId) => {
    if (next === template) return;
    raftingWhatsappService.setTemplate(next);
    setTemplate(next);
    setSteps(raftingWhatsappService.getSteps(next));
    setStep1Done(false);
    setStep2Done(false);
    setShowPhotoGallery(false);
    setErrorMsg(null);
    setSuccessMsg(null);
  };

  const handleAutoSend = async () => {
    setErrorMsg(null);
    setSuccessMsg(null);

    if (!formattedPhone || formattedPhone.length < 10) {
      setErrorMsg(`Ingresá un número válido (ej: ${country.example}).`);
      return;
    }

    setIsSending(true);
    setProgress({
      jobId: 'init',
      currentStep: 1,
      totalSteps: enabledSteps.length,
      stepTitle: 'Iniciando envío automático por WhatsApp...',
      status: 'sending',
    });

    try {
      await raftingWhatsappService.sendRaftingSequence(`+${formattedPhone}`, clientLabel, (update) => {
        setProgress(update);
      }, template);
      soundService.playSuccess();
      setSuccessMsg(
        `¡Se enviaron los ${enabledSteps.length} mensajes, fotos y ubicación al +${formattedPhone}!`
      );
      setHistory(raftingWhatsappService.getHistory());
      setPhone('');
      setCountryCode(ARGENTINA_CODE);
      setClientLabel('');
      setStep1Done(false);
      setStep2Done(false);
    } catch (err: any) {
      setErrorMsg(err?.message || 'No se pudo completar el envío automático.');
    } finally {
      setIsSending(false);
    }
  };

  /**
   * STEP 1 (Tablet PWA Native): Opens WhatsApp directly with all texts, Google Maps, TripAdvisor & Pomelos contact
   */
  const handleDirectWhatsAppTexts = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    if (!formattedPhone || formattedPhone.length < 10) {
      setErrorMsg(`Ingresá primero el número de WhatsApp del cliente (ej: ${country.example}).`);
      return;
    }
    const text = raftingWhatsappService.buildCombinedFallbackText(template);
    const url = `https://wa.me/${formattedPhone}?text=${encodeURIComponent(text)}`;
    raftingWhatsappService.addHistory({
      phone,
      formattedPhone,
      clientLabel,
      mode: 'manual-wa',
      stepsCount: enabledSteps.length,
      status: 'success',
    });
    setHistory(raftingWhatsappService.getHistory());
    setStep1Done(true);
    soundService.playSuccess();
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  /**
   * STEP 2 (Tablet PWA Native): Uses Web Share API to share all road & rafting photos straight into the WhatsApp chat
   */
  const handleSharePhotosMobile = async () => {
    if (imageSteps.length === 0) {
      uiFeedback.toast('No hay fotos activas en la secuencia.', 'info');
      return;
    }
    setIsSharingPhotos(true);
    setErrorMsg(null);
    try {
      const files: File[] = [];
      for (let i = 0; i < imageSteps.length; i++) {
        const res = await fetch(imageSteps[i].imageUrl!);
        const blob = await res.blob();
        files.push(
          new File([blob], `rafting-pomelos-${i + 1}.jpg`, { type: blob.type || 'image/jpeg' })
        );
      }

      if (navigator.canShare && navigator.canShare({ files })) {
        await navigator.share({
          title: template === 'propio' ? 'Fotos Camino y Base Rafting - Pomelos Tour' : 'Fotos Rafting - Pomelos Tour',
          text: template === 'propio' ? 'En el poste blanco y negro doblar a la izqr, son 200 metros' : undefined,
          files,
        });
        setStep2Done(true);
        soundService.playSuccess();
      } else {
        setShowPhotoGallery(true);
        uiFeedback.toast(
          'Este navegador no permite compartir las 5 fotos juntas. Abrimos la galería abajo para compartirlas o descargarlas en 1 toque.',
          'info'
        );
      }
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        setShowPhotoGallery(true);
        uiFeedback.toast('No se pudo abrir el menú de compartir. Usá la galería de fotos abajo.', 'info');
      }
    } finally {
      setIsSharingPhotos(false);
    }
  };

  /**
   * PRE-COMPRA en un toque: comparte el texto y las fotos juntos (menú de compartir del celular/tablet).
   * Si el navegador no puede compartir fotos, abre el chat con el texto y muestra la galería.
   */
  const handlePreOneTap = async () => {
    setErrorMsg(null);
    setSuccessMsg(null);
    const text = raftingWhatsappService.buildCombinedFallbackText(template);
    setIsSharingPhotos(true);
    try {
      const files: File[] = [];
      for (let i = 0; i < imageSteps.length; i++) {
        const res = await fetch(imageSteps[i].imageUrl!);
        const blob = await res.blob();
        files.push(new File([blob], `rafting-pomelos-${i + 1}.jpg`, { type: blob.type || 'image/jpeg' }));
      }
      const payload: ShareData = files.length > 0 ? { files, text } : { text };
      if (navigator.share && (!navigator.canShare || navigator.canShare(payload))) {
        await navigator.share(payload);
        raftingWhatsappService.addHistory({
          phone: phone || '(elegido al compartir)',
          formattedPhone: formattedPhone || '',
          clientLabel,
          mode: 'manual-wa',
          stepsCount: enabledSteps.length,
          status: 'success',
        });
        setHistory(raftingWhatsappService.getHistory());
        setStep1Done(true);
        soundService.playSuccess();
        return;
      }
      // Sin menú de compartir (p. ej. computadora): el texto va por wa.me y las fotos quedan a mano
      if (!formattedPhone || formattedPhone.length < 10) {
        setErrorMsg('Este navegador no comparte fotos. Escribí el número del cliente para abrir el chat con el texto.');
        return;
      }
      handleDirectWhatsAppTexts();
      if (imageSteps.length > 0) setShowPhotoGallery(true);
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        setErrorMsg('No se pudo abrir el menú de compartir. Probá de nuevo o usá "Copiar todo el texto".');
      }
    } finally {
      setIsSharingPhotos(false);
    }
  };

  const handleShareOrDownloadSinglePhoto = async (step: RaftingMessageStep, idx: number) => {
    if (!step.imageUrl) return;
    try {
      const res = await fetch(step.imageUrl);
      const blob = await res.blob();
      const file = new File([blob], `rafting-pomelos-${idx + 1}.jpg`, {
        type: blob.type || 'image/jpeg',
      });

      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({
          title: step.title,
          text: step.text || undefined,
          files: [file],
        });
        return;
      }

      // Fallback download
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `rafting-pomelos-${idx + 1}.jpg`;
      a.click();
      URL.revokeObjectURL(url);
      uiFeedback.toast(`Foto ${idx + 1} descargada en el dispositivo.`, 'success');
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        uiFeedback.toast('No se pudo compartir la foto.', 'error');
      }
    }
  };

  const handleCopyAllText = () => {
    const text = raftingWhatsappService.buildCombinedFallbackText(template);
    navigator.clipboard.writeText(text);
    setCopiedId('ALL');
    soundService.playSuccess();
    uiFeedback.toast('Todo el texto de Rafting copiado al portapapeles.', 'success');
    setTimeout(() => setCopiedId(null), 2200);
  };

  const handleCopyText = (id: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleSendSingleTextStep = (text: string) => {
    if (!formattedPhone || formattedPhone.length < 10) {
      setErrorMsg('Ingresá arriba el número de teléfono del cliente para abrir el chat.');
      return;
    }
    const url = `https://wa.me/${formattedPhone}?text=${encodeURIComponent(text)}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  // Step Editor handlers
  const handleToggleStep = (id: string) => {
    const next = steps.map((s) => (s.id === id ? { ...s, enabled: !s.enabled } : s));
    setSteps(next);
    raftingWhatsappService.saveSteps(next, template);
  };

  const handleUpdateStepField = (id: string, field: keyof RaftingMessageStep, value: string) => {
    const next = steps.map((s) => (s.id === id ? { ...s, [field]: value } : s));
    setSteps(next);
    raftingWhatsappService.saveSteps(next, template);
  };

  const handleMoveStep = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= steps.length) return;
    const next = [...steps];
    const temp = next[index];
    next[index] = next[target];
    next[target] = temp;
    setSteps(next);
    raftingWhatsappService.saveSteps(next, template);
  };

  const handleDeleteStep = async (id: string) => {
    const confirmed = await uiFeedback.confirm({
      title: 'Eliminar mensaje',
      message: '¿Eliminar este mensaje de la secuencia?',
      confirmLabel: 'Eliminar',
      destructive: true,
    });
    if (!confirmed) return;
    const next = steps.filter((s) => s.id !== id);
    setSteps(next);
    raftingWhatsappService.saveSteps(next, template);
    uiFeedback.toast('Mensaje eliminado de la secuencia.', 'info');
  };

  const handleAddStep = (type: 'text' | 'image' | 'contact') => {
    const newStep: RaftingMessageStep = {
      id: `step-custom-${Date.now()}`,
      type,
      title:
        type === 'text'
          ? `${steps.length + 1}. Nuevo mensaje de texto`
          : type === 'image'
            ? `${steps.length + 1}. Nueva foto de referencia`
            : `${steps.length + 1}. Nuevo contacto`,
      enabled: true,
      text: type === 'text' ? 'Escribí acá el mensaje...' : '',
      imageUrl: type === 'image' ? '/rafting/poste-cartel-rafting.jpg' : undefined,
      contactName: type === 'contact' ? 'Pomelos Tour Rafting' : undefined,
      contactPhone: type === 'contact' ? '+54 9 2944 317922' : undefined,
    };
    const next = [...steps, newStep];
    setSteps(next);
    raftingWhatsappService.saveSteps(next, template);
  };

  const handleUploadImageForStep = (stepId: string, file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string') {
        handleUpdateStepField(stepId, 'imageUrl', reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleResetDefaultSteps = async () => {
    const confirmed = await uiFeedback.confirm({
      title: 'Restaurar secuencia original',
      message: `¿Restaurar los mensajes y fotos originales de la plantilla "${templateName}"? Se pierden los cambios que le hiciste.`,
      confirmLabel: 'Restaurar',
    });
    if (confirmed) {
      const defaults = raftingWhatsappService.resetStepsToDefault(template);
      setSteps(defaults);
      soundService.playSuccess();
      uiFeedback.toast('Secuencia restaurada a valores originales.', 'success');
    }
  };

  const handleSaveBridgeSettings = (e: React.FormEvent) => {
    e.preventDefault();
    raftingWhatsappService.saveBridgeConfig(bridgeConfig);
    soundService.playSuccess();
    uiFeedback.toast('Configuración de servidor guardada.', 'success');
  };

  const handleRefreshQr = async () => {
    setIsCheckingQr(true);
    await raftingWhatsappService.checkBridgeNow();
    setTimeout(() => setIsCheckingQr(false), 600);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-4 bg-black/40 backdrop-blur-md animate-in fade-in duration-200"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="w-full max-w-2xl rounded-[28px] bg-white border border-black/[0.08] shadow-2xl flex flex-col max-h-[92vh] overflow-hidden text-eco-dark focus:outline-none"
      >
        {/* Modal Header */}
        <div className="px-4 py-3.5 border-b border-black/[0.06] flex items-center justify-between bg-eco-cream">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-10 h-10 rounded-full bg-eco-dark flex items-center justify-center shadow-sm shrink-0">
              <Send className="w-4 h-4 text-eco-accent stroke-[2.5]" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 id={titleId} className="text-sm sm:text-base font-black tracking-tight text-eco-dark truncate">
                  Info Rafting (Pomelos Tour)
                </h2>
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold border bg-[#DCFCE7] text-[#166534] border-[#86EFAC]">
                  <span className="w-1.5 h-1.5 rounded-full bg-eco-leaf" />
                  <span>{bridgeState.whatsappReady ? 'Servidor Auto Activo' : 'Listo en Tablet'}</span>
                </span>
              </div>
              <p className="text-xs text-eco-creamMuted truncate">
                {templateName}: {enabledSteps.length} mensajes{imageSteps.length > 0 ? `, ${imageSteps.length} fotos` : ''}, directo desde la tablet
              </p>
            </div>
          </div>

          <button
            type="button"
            aria-label="Cerrar"
            onClick={onClose}
            className="p-2 rounded-full bg-white border border-black/[0.08] text-eco-creamMuted hover:text-eco-dark transition-all shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="grid grid-cols-4 gap-1 p-1.5 bg-eco-surface border-b border-black/[0.06]">
          <button
            type="button"
            onClick={() => setActiveTab('send')}
            className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-full text-xs font-extrabold transition-all ${
              activeTab === 'send'
                ? 'bg-eco-dark text-white shadow-sm'
                : 'text-eco-creamDark hover:text-eco-dark'
            }`}
          >
            <Tablet className="w-3.5 h-3.5 text-eco-accent" />
            <span>Enviar Info</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('steps')}
            className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-full text-xs font-extrabold transition-all ${
              activeTab === 'steps'
                ? 'bg-eco-dark text-white shadow-sm'
                : 'text-eco-creamDark hover:text-eco-dark'
            }`}
          >
            <Settings2 className="w-3.5 h-3.5" />
            <span>Mensajes ({enabledSteps.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('history')}
            className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-full text-xs font-extrabold transition-all ${
              activeTab === 'history'
                ? 'bg-eco-dark text-white shadow-sm'
                : 'text-eco-creamDark hover:text-eco-dark'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            <span>Historial ({history.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('qr')}
            className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-full text-xs font-extrabold transition-all ${
              activeTab === 'qr'
                ? 'bg-eco-dark text-white shadow-sm'
                : 'text-eco-creamDark hover:text-eco-dark'
            }`}
          >
            <Cloud className="w-3.5 h-3.5" />
            <span>Avanzado</span>
          </button>
        </div>

        {(activeTab === 'send' || activeTab === 'steps') && (
          <div className="px-4 sm:px-5 pt-3.5 space-y-2">
            <div role="radiogroup" aria-label="Momento de la venta" className="grid grid-cols-2 gap-1.5">
              {[
                { pre: true, label: 'Pre-compra', hint: 'Precios y qué incluye cada opción' },
                { pre: false, label: 'Post-compra', hint: 'Cómo llegar, según viaje o no en combi' },
              ].map((opt) => {
                const selected = isPre === opt.pre;
                return (
                  <button
                    key={opt.label}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    disabled={isSending}
                    onClick={() =>
                      handleChangeTemplate(opt.pre ? 'pre' : raftingWhatsappService.getLastArrival())
                    }
                    className={`min-h-[52px] px-3 py-2 rounded-2xl border-2 text-left transition-colors disabled:opacity-50 ${
                      selected
                        ? 'bg-eco-dark border-eco-dark text-white'
                        : 'bg-white border-black/[0.1] text-eco-dark hover:bg-eco-surface'
                    }`}
                  >
                    <span className="block text-sm font-black leading-tight">{opt.label}</span>
                    <span className={`block text-xs mt-0.5 ${selected ? 'text-white/75' : 'text-eco-creamDark'}`}>
                      {opt.hint}
                    </span>
                  </button>
                );
              })}
            </div>

            {!isPre && (
              <div>
                <p id={`${titleId}-tpl`} className="text-xs font-extrabold uppercase tracking-wider text-eco-dark mb-1.5">
                  ¿Cómo llega el cliente?
                </p>
                <div role="radiogroup" aria-labelledby={`${titleId}-tpl`} className="grid grid-cols-2 gap-1.5">
                  {RAFTING_ARRIVALS.map((tpl) => {
                    const selected = template === tpl.id;
                    return (
                      <button
                        key={tpl.id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        disabled={isSending}
                        onClick={() => handleChangeTemplate(tpl.id)}
                        className={`min-h-[48px] px-3 py-2 rounded-2xl border-2 text-left transition-colors disabled:opacity-50 ${
                          selected
                            ? 'bg-eco-accent border-eco-dark text-eco-dark'
                            : 'bg-white border-black/[0.1] text-eco-dark hover:bg-eco-surface'
                        }`}
                      >
                        <span className="block text-sm font-black leading-tight">{tpl.label}</span>
                        <span className="block text-xs mt-0.5 text-eco-creamDark">{tpl.hint}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Body Content */}
        <div className="p-4 sm:p-5 overflow-y-auto space-y-4 flex-1">
          {/* TAB 1: SEND TO CLIENT (TABLET-FIRST, ZERO SERVER REQUIRED) */}
          {activeTab === 'send' && (
            <div className="space-y-4">
              {/* Phone Form */}
              <form onSubmit={handleDirectWhatsAppTexts} className="space-y-3.5">
                <div className="p-4 rounded-2xl bg-eco-surface border border-black/[0.06] space-y-3">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <label className="text-xs font-extrabold uppercase tracking-wider text-eco-dark flex items-center gap-1.5">
                      <Phone className="w-3.5 h-3.5" />
                      <span>WhatsApp del Cliente</span>
                    </label>
                    {formattedPhone && (
                      <span className="text-xs font-mono text-[#166534] bg-[#DCFCE7] px-2.5 py-0.5 rounded-full border border-[#86EFAC] font-bold">
                        +{formattedPhone}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2">
                    <div className="flex flex-1 min-w-0 gap-2">
                      <PhoneCountrySelect
                        code={countryCode}
                        onChange={(code) => {
                          setCountryCode(code);
                          setErrorMsg(null);
                          setSuccessMsg(null);
                          setStep1Done(false);
                          setStep2Done(false);
                        }}
                        disabled={isSending}
                      />
                      <input
                        type="tel"
                        autoFocus
                        placeholder={`Ej: ${country.example}`}
                        aria-label="WhatsApp del cliente"
                        value={phone}
                        onChange={(e) => {
                          handlePhoneInput(e.target.value);
                          setErrorMsg(null);
                          setSuccessMsg(null);
                          setStep1Done(false);
                          setStep2Done(false);
                        }}
                        disabled={isSending}
                        className="flex-1 min-w-0 px-4 py-3.5 rounded-xl bg-white border-2 border-black/[0.08] focus:border-eco-dark text-base sm:text-lg font-extrabold text-eco-dark placeholder-eco-creamMuted/50 focus:outline-none transition-all font-mono"
                      />
                    </div>

                    <input
                      type="text"
                      placeholder="Nombre (opcional)"
                      value={clientLabel}
                      onChange={(e) => setClientLabel(e.target.value)}
                      disabled={isSending}
                      className="sm:w-44 px-3.5 py-3 rounded-xl bg-white border border-black/[0.08] focus:border-eco-dark text-xs font-semibold text-eco-dark placeholder-eco-creamMuted focus:outline-none"
                    />
                  </div>

                  <p className="text-xs text-eco-creamMuted">
                    {countryCode === ARGENTINA_CODE
                      ? 'Escribí código de área + número (sin 0 ni 15).'
                      : countryCode
                        ? 'Escribí el número sin la característica del país.'
                        : 'Escribí la característica del país + el número.'}{' '}
                    Funciona directo con WhatsApp de tu tablet o celular, sin necesidad de abrir CMD ni servidores.
                  </p>
                </div>

                {/* Live Progress Bar (only when optional cloud bridge is sending) */}
                {isSending && progress && (
                  <div className="p-4 rounded-2xl bg-[#FEF3C7] border border-[#FDE68A] space-y-2.5">
                    <div className="flex items-center justify-between text-xs font-extrabold text-eco-dark">
                      <span className="flex items-center gap-2">
                        <RefreshCw className="w-4 h-4 text-eco-dark animate-spin" />
                        <span>{progress.stepTitle}</span>
                      </span>
                      <span className="text-eco-dark">
                        {progress.currentStep} / {progress.totalSteps}
                      </span>
                    </div>
                    <div className="w-full h-2.5 bg-white rounded-full overflow-hidden border border-black/10">
                      <div
                        className="h-full bg-eco-dark transition-all duration-300"
                        style={{
                          width: `${Math.round((progress.currentStep / Math.max(1, progress.totalSteps)) * 100)}%`,
                        }}
                      />
                    </div>
                  </div>
                )}

                {/* Success Banner */}
                {successMsg && (
                  <div className="p-3.5 rounded-2xl bg-[#DCFCE7] border border-[#86EFAC] text-[#166534] text-xs font-bold flex items-center gap-2.5">
                    <CheckCircle2 className="w-5 h-5 text-eco-leaf shrink-0" />
                    <span>{successMsg}</span>
                  </div>
                )}

                {/* Error Banner */}
                {errorMsg && (
                  <div className="p-3.5 rounded-2xl bg-[#FEE2E2] border border-[#FCA5A5] text-[#991B1B] text-xs font-bold flex items-start gap-2.5">
                    <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
                    <p>{errorMsg}</p>
                  </div>
                )}

                {/* Bonus 1-Click Auto Send (ONLY shown when optional cloud/PC bridge is connected) */}
                {bridgeState.whatsappReady && (
                  <button
                    type="button"
                    onClick={handleAutoSend}
                    disabled={isSending || !phone.trim()}
                    className="w-full py-3.5 px-5 rounded-full bg-[#166534] hover:bg-[#14532D] disabled:opacity-40 text-white font-black text-xs sm:text-sm tracking-wide shadow-md flex items-center justify-center gap-2 active:scale-[0.99] transition-all"
                  >
                    <Sparkles className="w-4 h-4 text-eco-accent" />
                    <span>
                      {isSending
                        ? `ENVIANDO AUTOMÁTICO (${progress?.currentStep || 1}/${enabledSteps.length})...`
                        : `ENVÍO AUTOMÁTICO EN SEGUNDO PLANO (${enabledSteps.length} MENSAJES)`}
                    </span>
                  </button>
                )}

                {/* PRIMARY 2-STEP TABLET EXPRESS FLOW */}
                <div className="p-4 rounded-2xl bg-[#FAF5E4] border border-black/[0.08] space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-black uppercase tracking-wider text-eco-dark">
                      {isPre ? 'Envío Express en 1 Toque' : imageSteps.length > 0 ? 'Envío Express en 2 Toques (Sin Servidor)' : 'Envío Express (Sin Servidor)'}
                    </span>
                    <span className="text-xs font-bold text-[#166534] bg-[#DCFCE7] px-2 py-0.5 rounded-full">
                      100% Tablet PWA
                    </span>
                  </div>

                  {/* PRE-COMPRA: un solo botón con texto y fotos */}
                  {isPre ? (
                  <button
                    type="button"
                    disabled={isSharingPhotos}
                    onClick={handlePreOneTap}
                    className="w-full min-h-[58px] py-3.5 px-5 rounded-2xl bg-eco-dark hover:bg-eco-forestLight text-white font-black text-sm shadow-md flex items-center justify-between gap-3 active:scale-[0.99] transition-all disabled:opacity-60"
                  >
                    <div className="flex items-center gap-3 text-left">
                      <span className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 ${step1Done ? 'bg-eco-leaf text-white' : 'bg-eco-accent text-eco-dark'}`}>
                        {step1Done ? <Check className="w-4 h-4 stroke-[3]" /> : <Send className="w-3.5 h-3.5" />}
                      </span>
                      <div>
                        <div className="leading-tight">
                          {isSharingPhotos
                            ? 'Preparando el mensaje…'
                            : imageSteps.length > 0
                              ? `Mandar precios y ${imageSteps.length} fotos`
                              : 'Mandar precios y opciones'}
                        </div>
                        <div className="text-xs font-medium text-white/70 mt-0.5">
                          Elegí el chat en WhatsApp: va todo junto en un mensaje
                        </div>
                      </div>
                    </div>
                    <Share2 className="w-4 h-4 text-eco-accent shrink-0" />
                  </button>
                  ) : (
                  <>
                  {/* STEP 1 BUTTON */}
                  <button
                    type="submit"
                    className="w-full min-h-[54px] py-3.5 px-5 rounded-2xl bg-eco-dark hover:bg-eco-forestLight text-white font-black text-sm shadow-md flex items-center justify-between gap-3 active:scale-[0.99] transition-all"
                  >
                    <div className="flex items-center gap-3 text-left">
                      <span
                        className={`w-7 h-7 rounded-full font-black text-xs flex items-center justify-center shrink-0 ${
                          step1Done ? 'bg-eco-leaf text-white' : 'bg-eco-accent text-eco-dark'
                        }`}
                      >
                        {step1Done ? <Check className="w-4 h-4 stroke-[3]" /> : '1'}
                      </span>
                      <div>
                        <div className="leading-tight">{step1Label}</div>
                        <div className="text-xs font-medium text-white/70 mt-0.5">
                          Abre el chat del cliente listo para tocar Enviar
                        </div>
                      </div>
                    </div>
                    <ExternalLink className="w-4 h-4 text-eco-accent shrink-0" />
                  </button>

                  {/* STEP 2 BUTTON (solo si la plantilla tiene fotos) */}
                  {imageSteps.length > 0 && (
                  <button
                    type="button"
                    disabled={isSharingPhotos}
                    onClick={handleSharePhotosMobile}
                    className="w-full min-h-[54px] py-3.5 px-5 rounded-2xl bg-eco-accent hover:bg-eco-accentHover border border-black/[0.1] text-eco-dark font-black text-sm shadow-sm flex items-center justify-between gap-3 active:scale-[0.99] transition-all disabled:opacity-60"
                  >
                    <div className="flex items-center gap-3 text-left">
                      <span
                        className={`w-7 h-7 rounded-full font-black text-xs flex items-center justify-center shrink-0 ${
                          step2Done ? 'bg-eco-leaf text-white' : 'bg-eco-dark text-eco-accent'
                        }`}
                      >
                        {step2Done ? <Check className="w-4 h-4 stroke-[3]" /> : '2'}
                      </span>
                      <div>
                        <div className="leading-tight">
                          {isSharingPhotos
                            ? `Preparando las ${imageSteps.length} fotos...`
                            : `Compartir las ${imageSteps.length} ${photosLabel} a WhatsApp`}
                        </div>
                        <div className="text-xs font-semibold text-eco-dark/70 mt-0.5">
                          {template === 'propio'
                            ? 'Elegí el chat en WhatsApp y se mandan juntas con la indicación del poste'
                            : 'Elegí el chat en WhatsApp y se mandan juntas'}
                        </div>
                      </div>
                    </div>
                    <Share2 className="w-4 h-4 text-eco-dark shrink-0" />
                  </button>
                  )}
                  </>
                  )}

                  {/* Quick secondary actions */}
                  <div className={`grid gap-2 pt-1 ${imageSteps.length > 0 ? 'grid-cols-2' : 'grid-cols-1'}`}>
                    <button
                      type="button"
                      onClick={handleCopyAllText}
                      className="py-2.5 px-3 rounded-full bg-white hover:bg-eco-surface border border-black/[0.08] text-eco-dark text-xs font-bold flex items-center justify-center gap-1.5 active:scale-95 transition-all"
                    >
                      {copiedId === 'ALL' ? (
                        <Check className="w-3.5 h-3.5 text-eco-leaf" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedId === 'ALL' ? '¡Texto Copiado!' : 'Copiar Todo el Texto'}</span>
                    </button>

                    {imageSteps.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowPhotoGallery((v) => !v)}
                      className="py-2.5 px-3 rounded-full bg-white hover:bg-eco-surface border border-black/[0.08] text-eco-dark text-xs font-bold flex items-center justify-center gap-1.5 active:scale-95 transition-all"
                    >
                      <ImageIcon className="w-3.5 h-3.5" />
                      <span>{showPhotoGallery ? 'Ocultar Fotos' : `Ver Fotos (${imageSteps.length})`}</span>
                    </button>
                    )}
                  </div>
                </div>
              </form>

              {/* Expandable Quick Photo Gallery (Tap any photo to share or download) */}
              {showPhotoGallery && imageSteps.length > 0 && (
                <div className="p-3.5 rounded-2xl bg-eco-surface border border-black/[0.06] space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-extrabold text-eco-dark">
                      {photosLabel} (tocá cualquiera para compartir o guardar)
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    {imageSteps.map((step, idx) => (
                      <button
                        key={step.id}
                        type="button"
                        onClick={() => handleShareOrDownloadSinglePhoto(step, idx)}
                        className="group relative rounded-2xl overflow-hidden bg-white border border-black/[0.08] text-left shadow-sm active:scale-95 transition-all"
                      >
                        <img
                          src={step.imageUrl}
                          alt={step.title}
                          className="w-full h-24 object-cover"
                        />
                        <div className="p-2 flex items-center justify-between gap-1">
                          <span className="text-xs font-bold text-eco-dark truncate">
                            {step.title}
                          </span>
                          <Download className="w-3.5 h-3.5 text-eco-dark shrink-0 opacity-70 group-hover:opacity-100" />
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Compact Preview of Individual Messages */}
              <div className="space-y-2">
                <div className="flex items-center justify-between px-1">
                  <h3 className="text-xs font-extrabold text-eco-creamMuted uppercase tracking-wider">
                    Contenido del Pack ({enabledSteps.length} elementos)
                  </h3>
                  <button
                    type="button"
                    onClick={() => setActiveTab('steps')}
                    className="text-xs font-bold text-eco-dark hover:underline"
                  >
                    Editar mensajes o fotos →
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-2 max-h-56 overflow-y-auto pr-1">
                  {enabledSteps.map((step, idx) => (
                    <div
                      key={step.id}
                      className="p-2.5 rounded-2xl bg-eco-surface border border-black/[0.05] flex items-center justify-between gap-2.5 text-xs"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="w-6 h-6 rounded-full bg-eco-dark text-eco-accent font-black text-xs flex items-center justify-center shrink-0">
                          {idx + 1}
                        </span>
                        {step.type === 'image' && step.imageUrl && (
                          <img
                            src={step.imageUrl}
                            alt={step.title}
                            className="w-10 h-10 rounded-lg object-cover border border-black/10 shrink-0"
                          />
                        )}
                        <div className="min-w-0">
                          <p className="font-bold text-eco-dark truncate">{step.title}</p>
                          <p className="text-xs text-eco-creamMuted truncate">
                            {step.type === 'text' && step.text}
                            {step.type === 'image' && (step.text || 'Foto de referencia del camino')}
                            {step.type === 'contact' &&
                              `Contacto: ${step.contactName} (${step.contactPhone})`}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {step.type === 'text' && step.text && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleSendSingleTextStep(step.text!)}
                              className="p-1.5 rounded-full bg-white hover:bg-eco-accent text-eco-dark border border-black/[0.06]"
                              title="Enviar solo este mensaje por WhatsApp"
                            >
                              <Send className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleCopyText(step.id, step.text!)}
                              className="p-1.5 rounded-full bg-white hover:bg-eco-accent text-eco-dark border border-black/[0.06]"
                              title="Copiar este mensaje"
                            >
                              {copiedId === step.id ? (
                                <Check className="w-3.5 h-3.5 text-eco-leaf" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </>
                        )}
                        {step.type === 'image' && step.imageUrl && (
                          <button
                            type="button"
                            onClick={() => handleShareOrDownloadSinglePhoto(step, idx)}
                            className="p-1.5 rounded-full bg-white hover:bg-eco-accent text-eco-dark border border-black/[0.06]"
                            title="Compartir o descargar esta foto"
                          >
                            <Share2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: EDIT SEQUENCE OF MESSAGES & PHOTOS */}
          {activeTab === 'steps' && (
            <RaftingStepsTab
              steps={steps}
              onResetDefaults={handleResetDefaultSteps}
              onToggleStep={handleToggleStep}
              onUpdateStepField={handleUpdateStepField}
              onMoveStep={handleMoveStep}
              onDeleteStep={handleDeleteStep}
              onAddStep={handleAddStep}
              onUploadImage={handleUploadImageForStep}
            />
          )}

          {/* TAB 3: SEND HISTORY */}
          {activeTab === 'history' && (
            <RaftingHistoryTab
              history={history}
              onClearHistory={() => {
                raftingWhatsappService.clearHistory();
                setHistory([]);
              }}
              onResend={(item) => {
                handlePhoneInput(item.formattedPhone ? `+${item.formattedPhone}` : '');
                setClientLabel(item.clientLabel || '');
                setStep1Done(false);
                setStep2Done(false);
                setActiveTab('send');
              }}
            />
          )}

          {/* TAB 4: OPTIONAL CLOUD / PC AUTOMATION BRIDGE */}
          {activeTab === 'qr' && (
            <RaftingQrTab
              bridgeState={bridgeState}
              bridgeConfig={bridgeConfig}
              isCheckingQr={isCheckingQr}
              onRefreshQr={handleRefreshQr}
              onChangeBridgeConfig={setBridgeConfig}
              onSaveBridgeSettings={handleSaveBridgeSettings}
            />
          )}
        </div>
      </div>
    </div>
  );
};
