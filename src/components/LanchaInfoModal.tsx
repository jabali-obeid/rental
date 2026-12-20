import React, { useEffect, useId, useState } from 'react';
import { Sailboat, X, ExternalLink, Copy, Check, Share2, RotateCcw, ChevronLeft } from 'lucide-react';
import { useDialogA11y } from '../hooks/useDialogA11y';
import {
  ARGENTINA_CODE,
  buildWhatsappPhone,
  getPhoneCountry,
  splitInternationalPhone,
} from '../services/phoneCountries';
import { soundService } from '../services/sound';
import { uiFeedback } from '../services/uiFeedback';
import { PhoneCountrySelect } from './PhoneCountrySelect';

const STORAGE_KEY_LANCHA_TEXT = 'rentflow_lancha_text_v1';

export const DEFAULT_LANCHA_TEXT = `🚤 PASEO EN LANCHA

Recorrido: La Islita, Cerro Abanico, Quila Quina, Catritre y vuelta.
Duración: 1 hora 15 minutos aprox.
Precio: $65.000

Horario a confirmar (mediodía o tarde).

Seña de $25.000 para reservar; el resto se le paga al de la lancha.`;

const loadText = () => {
  try {
    return localStorage.getItem(STORAGE_KEY_LANCHA_TEXT) || DEFAULT_LANCHA_TEXT;
  } catch {
    return DEFAULT_LANCHA_TEXT;
  }
};

interface Props {
  isOpen: boolean;
  onClose: () => void;
  /** Volver al menú de actividades */
  onBack?: () => void;
}

/** Mandar la info del paseo en lancha por WhatsApp */
export const LanchaInfoModal: React.FC<Props> = ({ isOpen, onClose, onBack }) => {
  const titleId = useId();
  const phoneId = useId();
  const textId = useId();
  const dialogRef = useDialogA11y(isOpen, onClose);
  const [phone, setPhone] = useState('');
  const [countryCode, setCountryCode] = useState(ARGENTINA_CODE);
  const [text, setText] = useState(loadText);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) setText(loadText());
  }, [isOpen]);

  if (!isOpen) return null;

  const country = getPhoneCountry(countryCode);
  const formattedPhone = buildWhatsappPhone(phone, countryCode);
  const isEdited = text !== DEFAULT_LANCHA_TEXT;

  /** Si pegan "+598 99...", se elige solo el país */
  const handlePhoneInput = (value: string) => {
    const parts = splitInternationalPhone(value);
    if (parts) setCountryCode(parts.code);
    setPhone(parts ? parts.phone : value);
  };

  const saveText = (next: string) => {
    setText(next);
    if (next === DEFAULT_LANCHA_TEXT) localStorage.removeItem(STORAGE_KEY_LANCHA_TEXT);
    else localStorage.setItem(STORAGE_KEY_LANCHA_TEXT, next);
  };

  const handleOpenWhatsApp = (e?: React.FormEvent) => {
    e?.preventDefault();
    setError(null);
    if (!formattedPhone || formattedPhone.length < 10) {
      setError(`Escribí el número completo del cliente (ej: ${country.example}).`);
      return;
    }
    soundService.playSuccess();
    window.open(`https://wa.me/${formattedPhone}?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
  };

  const handleShare = async () => {
    setError(null);
    try {
      if (navigator.share) {
        await navigator.share({ text });
        soundService.playSuccess();
      } else {
        await handleCopy();
      }
    } catch (err: any) {
      if (err?.name !== 'AbortError') setError('No se pudo abrir el menú de compartir.');
    }
  };

  const handleCopy = async () => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    soundService.playSuccess();
    uiFeedback.toast('Texto del paseo en lancha copiado.', 'success');
    setTimeout(() => setCopied(false), 2000);
  };

  const handleReset = async () => {
    const ok = await uiFeedback.confirm({
      title: 'Volver al texto original',
      message: 'Se pierden los cambios que le hiciste al texto del paseo en lancha.',
      confirmLabel: 'Volver al original',
    });
    if (ok) saveText(DEFAULT_LANCHA_TEXT);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/35 backdrop-blur-md animate-in fade-in duration-200"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-t-[28px] sm:rounded-[28px] bg-white border border-black/[0.08] shadow-2xl text-eco-dark focus:outline-none"
      >
        <div className="px-4 py-3.5 border-b border-black/[0.06] flex items-center justify-between gap-2 bg-eco-cream">
          <div className="flex items-center gap-2 min-w-0">
            {onBack && (
              <button
                type="button"
                aria-label="Volver a actividades"
                onClick={onBack}
                className="p-2 rounded-full text-eco-creamDark hover:text-eco-dark hover:bg-white"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
            )}
            <span className="w-10 h-10 rounded-full bg-eco-dark text-eco-accent flex items-center justify-center shrink-0">
              <Sailboat className="w-5 h-5" aria-hidden="true" />
            </span>
            <h2 id={titleId} className="text-base font-black tracking-tight truncate">
              Paseo en lancha
            </h2>
          </div>
          <button
            type="button"
            aria-label="Cerrar"
            onClick={onClose}
            className="p-2 rounded-full bg-white border border-black/[0.08] text-eco-creamMuted hover:text-eco-dark shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleOpenWhatsApp} className="p-4 sm:p-5 space-y-4">
          <div className="space-y-1.5">
            <label htmlFor={phoneId} className="block text-sm font-bold">
              WhatsApp del cliente
            </label>
            <div className="flex gap-2">
              <PhoneCountrySelect
                code={countryCode}
                onChange={(code) => {
                  setCountryCode(code);
                  setError(null);
                }}
              />
              <input
                id={phoneId}
                type="tel"
                inputMode="tel"
                autoComplete="off"
                placeholder={`Ej: ${country.example}`}
                value={phone}
                onChange={(e) => {
                  handlePhoneInput(e.target.value);
                  setError(null);
                }}
                className="flex-1 min-w-0 px-4 py-3.5 rounded-xl bg-white border-2 border-black/[0.1] focus:border-eco-dark text-lg font-extrabold font-mono placeholder:text-eco-creamMuted placeholder:font-medium placeholder:text-base focus:outline-none"
              />
            </div>
            <p className="text-xs text-eco-creamDark">
              {countryCode === ARGENTINA_CODE
                ? 'Código de área + número, sin 0 ni 15.'
                : countryCode
                  ? 'Número sin la característica del país.'
                  : 'Característica del país + número.'}
              {formattedPhone && <span className="font-mono font-bold"> Se manda al +{formattedPhone}</span>}
            </p>
          </div>

          {error && (
            <p role="alert" className="p-3 rounded-xl bg-[#FEE2E2] border border-[#FCA5A5] text-[#991B1B] text-sm font-bold">
              {error}
            </p>
          )}

          <button
            type="submit"
            className="w-full min-h-[54px] px-5 rounded-2xl bg-eco-dark hover:bg-eco-forestLight text-white font-black text-sm shadow-md flex items-center justify-between gap-3 active:scale-[0.99] transition-all"
          >
            <span>Abrir WhatsApp con la info</span>
            <ExternalLink className="w-4 h-4 text-eco-accent shrink-0" aria-hidden="true" />
          </button>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={handleShare}
              className="min-h-[44px] px-3 rounded-full bg-eco-accent hover:bg-eco-accentHover border border-black/[0.08] text-eco-dark text-xs font-bold flex items-center justify-center gap-1.5"
            >
              <Share2 className="w-4 h-4" aria-hidden="true" />
              <span>Compartir</span>
            </button>
            <button
              type="button"
              onClick={handleCopy}
              className="min-h-[44px] px-3 rounded-full bg-white hover:bg-eco-surface border border-black/[0.1] text-eco-dark text-xs font-bold flex items-center justify-center gap-1.5"
            >
              {copied ? <Check className="w-4 h-4 text-eco-leaf" /> : <Copy className="w-4 h-4" />}
              <span>{copied ? 'Copiado' : 'Copiar texto'}</span>
            </button>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor={textId} className="block text-sm font-bold">
                Mensaje que se manda
              </label>
              {isEdited && (
                <button
                  type="button"
                  onClick={handleReset}
                  className="text-xs font-bold text-eco-creamDark hover:text-eco-dark flex items-center gap-1"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  Volver al original
                </button>
              )}
            </div>
            <textarea
              id={textId}
              rows={10}
              value={text}
              onChange={(e) => saveText(e.target.value)}
              className="w-full px-3.5 py-3 rounded-xl bg-eco-surface border border-black/[0.08] focus:border-eco-dark focus:bg-white text-sm leading-relaxed text-eco-dark focus:outline-none"
            />
            <p className="text-xs text-eco-creamDark">Los cambios se guardan solos en este dispositivo.</p>
          </div>
        </form>
      </div>
    </div>
  );
};
