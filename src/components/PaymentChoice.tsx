import React, { useEffect, useRef } from 'react';
import { ArrowLeftRight, Banknote, CreditCard, type LucideIcon } from 'lucide-react';
import type { PaymentMethod } from '../types';

export const PAYMENT_OPTIONS: { value: PaymentMethod; label: string; Icon: LucideIcon }[] = [
  { value: 'efectivo', label: 'Efectivo', Icon: Banknote },
  { value: 'transferencia', label: 'Transferencia', Icon: ArrowLeftRight },
  { value: 'tarjeta', label: 'Tarjeta', Icon: CreditCard },
];

interface Props {
  /** Qué se está cobrando, para el lector de pantalla */
  itemLabel: string;
  /** De qué lado del botón sale la burbuja */
  placement: 'arriba' | 'abajo';
  onChoose: (method: PaymentMethod) => void;
  onClose: () => void;
}

/**
 * Burbuja que sale del botón +1: recién al elegir cómo pagó se suma a la caja.
 * Va adentro de un contenedor `relative` junto con su botón.
 */
export const PaymentChoice: React.FC<Props> = ({ itemLabel, placement, onChoose, onClose }) => {
  const ref = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    // Si el botón está al borde de la pantalla, que la burbuja se vea entera
    ref.current?.scrollIntoView({ block: 'nearest' });

    // Tocar afuera la cierra; el propio botón +1 ya la abre y la cierra
    const handlePointerDown = (e: PointerEvent) => {
      const anchor = ref.current?.parentElement;
      if (anchor && !anchor.contains(e.target as Node)) onCloseRef.current();
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, []);

  const isAbove = placement === 'arriba';

  return (
    <div
      ref={ref}
      role="group"
      aria-label={`¿Cómo pagó? ${itemLabel}`}
      className={`absolute right-0 z-20 w-48 scroll-my-4 rounded-[20px] bg-white border border-black/[0.08] shadow-[0_12px_36px_rgb(0,0,0,0.22)] motion-safe:animate-in motion-safe:fade-in motion-safe:zoom-in-75 duration-200 ease-out ${
        isAbove ? 'bottom-full mb-3 origin-bottom-right' : 'top-full mt-3 origin-top-right'
      }`}
    >
      {/* Piquito que apunta al botón */}
      <span
        aria-hidden="true"
        className={`absolute right-8 w-3.5 h-3.5 rotate-45 bg-white border-black/[0.08] ${
          isAbove ? '-bottom-[7px] border-b border-r rounded-br-[3px]' : '-top-[7px] border-t border-l rounded-tl-[3px]'
        }`}
      />
      <div className="relative p-1.5">
        {PAYMENT_OPTIONS.map(({ value, label, Icon }) => (
          <button
            key={value}
            type="button"
            onClick={() => onChoose(value)}
            className="w-full min-h-[44px] px-3 rounded-[14px] flex items-center justify-between gap-3 text-sm font-bold text-eco-dark hover:bg-eco-surface active:bg-eco-accent transition-colors"
          >
            <span>{label}</span>
            <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
          </button>
        ))}
      </div>
    </div>
  );
};
