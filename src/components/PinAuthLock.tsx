import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Lock, ShieldCheck, Delete, ArrowLeft } from 'lucide-react';
import { soundService } from '../services/sound';
import {
  verifyMainPin,
  verifyAdminPin,
  SESSION_KEY_MAIN_PIN,
  SESSION_KEY_ADMIN_PIN,
} from '../services/pinService';

interface Props {
  onUnlock: () => void;
  mode?: 'app' | 'admin';
  title?: string;
  subtitle?: string;
  onCancel?: () => void;
  persistSession?: boolean;
}

export const PinAuthLock: React.FC<Props> = ({
  onUnlock,
  mode = 'app',
  title,
  subtitle,
  onCancel,
  persistSession = true,
}) => {
  const [pin, setPin] = useState<string>('');
  const [isError, setIsError] = useState<boolean>(false);
  const [isVerifying, setIsVerifying] = useState<boolean>(false);
  const pinRef = useRef<string>('');
  const verifyingRef = useRef<boolean>(false);

  const isAdminMode = mode === 'admin';
  const displayTitle = title || (isAdminMode ? 'Acceso a Caja y Métricas' : 'Eco Aventura');
  const displaySubtitle =
    subtitle ||
    (isAdminMode
      ? 'Ingresá el PIN exclusivo de administración para ver Caja y Métricas'
      : 'Ingresá el PIN de seguridad para acceder al sistema');

  const handleAddDigit = useCallback(
    async (digit: string) => {
      if (pinRef.current.length >= 4 || verifyingRef.current) return;
      const nextPin = pinRef.current + digit;
      pinRef.current = nextPin;
      setPin(nextPin);
      setIsError(false);

      if (nextPin.length === 4) {
        verifyingRef.current = true;
        setIsVerifying(true);
        const isValid = isAdminMode
          ? await verifyAdminPin(nextPin)
          : await verifyMainPin(nextPin);
        if (isValid) {
          soundService.playSuccess();
          if (persistSession) {
            sessionStorage.setItem(
              isAdminMode ? SESSION_KEY_ADMIN_PIN : SESSION_KEY_MAIN_PIN,
              'true'
            );
          }
          onUnlock();
        } else {
          soundService.playWarningBeep();
          setIsError(true);
          verifyingRef.current = false;
          setIsVerifying(false);
          setTimeout(() => {
            pinRef.current = '';
            setPin('');
          }, 600);
        }
      }
    },
    [isAdminMode, onUnlock, persistSession]
  );

  const handleBackspace = useCallback(() => {
    if (verifyingRef.current) return;
    const nextPin = pinRef.current.slice(0, -1);
    pinRef.current = nextPin;
    setPin(nextPin);
    setIsError(false);
  }, []);

  // Handle typing from keyboard without re-subscribing per keystroke
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key >= '0' && e.key <= '9') {
        handleAddDigit(e.key);
      } else if (e.key === 'Backspace') {
        handleBackspace();
      } else if (e.key === 'Escape' && onCancel) {
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleAddDigit, handleBackspace, onCancel]);

  return (
    <div
      className={`fixed inset-0 z-[9999] flex overflow-y-auto p-4 animate-in fade-in duration-300 ${
        isAdminMode
          ? 'bg-black/50 backdrop-blur-md'
          : 'bg-gradient-to-br from-[#FCFBF7] via-[#FAF5E4] to-[#F4E6BA]'
      }`}
    >
      <div className="pin-card m-auto w-full max-w-sm rounded-[32px] bg-white border border-black/[0.06] p-7 shadow-[0_20px_50px_rgb(0,0,0,0.12)] flex flex-col items-center text-center space-y-6">
        {/* Brand Icon */}
        <div className="relative">
          <div className="w-16 h-16 rounded-2xl bg-eco-dark flex items-center justify-center shadow-md">
            <Lock className="w-8 h-8 text-eco-accent" />
          </div>
          <div className="absolute -bottom-1 -right-1 w-6 h-6 rounded-full bg-eco-accent border-2 border-white flex items-center justify-center">
            <ShieldCheck className="w-3.5 h-3.5 text-eco-dark" />
          </div>
        </div>

        {/* Title */}
        <div className="space-y-1">
          <h2 className="text-xl font-black text-eco-dark tracking-tight">{displayTitle}</h2>
          <p className="text-xs text-eco-creamMuted">{displaySubtitle}</p>
        </div>

        {/* Dots Indicator */}
        <div className="flex items-center gap-3.5 my-2">
          {[0, 1, 2, 3].map((index) => {
            const isFilled = pin.length > index;
            return (
              <div
                key={index}
                className={`w-4 h-4 rounded-full transition-all duration-200 ${
                  isError
                    ? 'bg-rose-500 border border-rose-400 scale-110 ring-2 ring-rose-300'
                    : isFilled
                    ? 'bg-eco-dark border border-eco-dark scale-110 shadow-sm'
                    : 'bg-eco-surface border border-black/15'
                }`}
              />
            );
          })}
        </div>

        {/* Error message */}
        {isError && (
          <p className="text-xs font-bold text-rose-600 animate-in fade-in">
            PIN incorrecto. Reintentá nuevamente.
          </p>
        )}

        {/* Keypad */}
        <div className="pin-keypad grid grid-cols-3 gap-3 w-full max-w-[260px]">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
            <button
              key={digit}
              type="button"
              disabled={isVerifying}
              onClick={() => handleAddDigit(digit)}
              className="h-14 rounded-2xl bg-eco-surface hover:bg-eco-accent border border-black/[0.06] text-xl font-extrabold text-eco-dark shadow-sm active:scale-95 transition-all flex items-center justify-center"
            >
              {digit}
            </button>
          ))}

          <button
            type="button"
            disabled={isVerifying || pin.length === 0}
            onClick={() => {
              pinRef.current = '';
              setPin('');
            }}
            className="h-14 rounded-2xl bg-eco-surface hover:bg-[#EAE4D3] border border-black/[0.06] text-xs font-bold text-eco-creamMuted shadow-sm active:scale-95 transition-all flex items-center justify-center disabled:opacity-30"
          >
            Borrar
          </button>

          <button
            type="button"
            disabled={isVerifying}
            onClick={() => handleAddDigit('0')}
            className="h-14 rounded-2xl bg-eco-surface hover:bg-eco-accent border border-black/[0.06] text-xl font-extrabold text-eco-dark shadow-sm active:scale-95 transition-all flex items-center justify-center"
          >
            0
          </button>

          <button
            type="button"
            disabled={isVerifying || pin.length === 0}
            onClick={handleBackspace}
            className="h-14 rounded-2xl bg-eco-surface hover:bg-[#EAE4D3] border border-black/[0.06] text-eco-dark shadow-sm active:scale-95 transition-all flex items-center justify-center disabled:opacity-30"
          >
            <Delete className="w-5 h-5 text-eco-dark" />
          </button>
        </div>

        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="w-full max-w-[260px] py-2.5 rounded-full bg-eco-surface hover:bg-[#EAE4D3] border border-black/[0.06] text-xs font-bold text-eco-creamDark flex items-center justify-center gap-1.5 transition-all active:scale-95"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Volver atrás</span>
          </button>
        )}

        <div className="text-xs text-eco-creamMuted font-mono">
          Si no tenés el PIN, pedíselo al encargado.
        </div>
      </div>
    </div>
  );
};
