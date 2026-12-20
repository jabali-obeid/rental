import React from 'react';
import { ArrowLeftRight, Banknote, CreditCard, type LucideIcon } from 'lucide-react';
import type { PaymentMethod } from '../types';
import { Bubble } from './Bubble';

export const PAYMENT_OPTIONS: { value: PaymentMethod; label: string; Icon: LucideIcon }[] = [
  { value: 'efectivo', label: 'Efectivo', Icon: Banknote },
  { value: 'transferencia', label: 'Transferencia', Icon: ArrowLeftRight },
  { value: 'tarjeta', label: 'Tarjeta', Icon: CreditCard },
];

interface Props {
  /** Qué se está cobrando, para el lector de pantalla */
  itemLabel: string;
  placement: 'arriba' | 'abajo';
  onChoose: (method: PaymentMethod) => void;
  onClose: () => void;
}

/** Burbuja del botón +1: recién al elegir cómo pagó se suma a la caja */
export const PaymentChoice: React.FC<Props> = ({ itemLabel, placement, onChoose, onClose }) => (
  <Bubble label={`¿Cómo pagó? ${itemLabel}`} placement={placement} align="derecha" onClose={onClose}>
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
  </Bubble>
);
