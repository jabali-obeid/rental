import React, { useId, useState } from 'react';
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
  /** Primer ticket del día sin número de inicio: se pide el N° del talonario antes de cobrar */
  askStartNumber?: boolean;
  onChoose: (method: PaymentMethod, startNumber: number | null) => void;
  onClose: () => void;
}

/** Burbuja del botón +1: recién al elegir cómo pagó se suma a la caja */
export const PaymentChoice: React.FC<Props> = ({ itemLabel, placement, askStartNumber = false, onChoose, onClose }) => {
  const inputId = useId();
  const [start, setStart] = useState('');
  const [withoutNumber, setWithoutNumber] = useState(false);
  const blocked = askStartNumber && !start && !withoutNumber;

  return (
    <Bubble
      label={`¿Cómo pagó? ${itemLabel}`}
      placement={placement}
      align="derecha"
      className={askStartNumber ? 'w-56' : 'w-48'}
      onClose={onClose}
    >
      {askStartNumber && (
        <div className="px-2 pt-1.5 pb-2.5 mb-1 border-b border-black/[0.06]">
          <label htmlFor={inputId} className="block text-xs font-bold text-eco-dark leading-tight">
            N° del primer ticket de hoy
            <span className="block font-medium text-eco-creamDark">El del talonario, para el Excel</span>
          </label>
          <input
            id={inputId}
            type="text"
            inputMode="numeric"
            autoComplete="off"
            autoFocus
            placeholder="Ej: 56"
            value={start}
            onChange={(e) => {
              setStart(e.target.value.replace(/\D/g, '').slice(0, 7));
              setWithoutNumber(false);
            }}
            className="mt-1.5 w-full px-3 py-2 rounded-xl bg-eco-surface border-2 border-black/[0.08] focus:border-eco-dark focus:bg-white text-lg font-extrabold font-mono tabular-nums text-right placeholder:text-eco-creamMuted placeholder:font-medium placeholder:text-base focus:outline-none"
          />
          {!start && (
            <button
              type="button"
              aria-pressed={withoutNumber}
              onClick={() => setWithoutNumber((v) => !v)}
              className={`mt-1.5 min-h-[32px] text-xs font-bold underline underline-offset-2 ${
                withoutNumber ? 'text-eco-dark' : 'text-eco-creamDark'
              }`}
            >
              {withoutNumber ? 'Sin número (se numera #1, #2…)' : 'No tengo el número'}
            </button>
          )}
        </div>
      )}
      {askStartNumber && (
        <p className="px-2 pb-1 text-xs font-bold text-eco-creamDark">¿Cómo pagó?</p>
      )}
      {PAYMENT_OPTIONS.map(({ value, label, Icon }) => (
        <button
          key={value}
          type="button"
          disabled={blocked}
          onClick={() => onChoose(value, start ? Number(start) : null)}
          className="w-full min-h-[44px] px-3 rounded-[14px] flex items-center justify-between gap-3 text-sm font-bold text-eco-dark hover:bg-eco-surface active:bg-eco-accent transition-colors disabled:opacity-35 disabled:hover:bg-transparent"
        >
          <span>{label}</span>
          <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
        </button>
      ))}
    </Bubble>
  );
};
