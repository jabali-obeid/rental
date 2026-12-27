import React, { useId, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, CheckCircle2, X } from 'lucide-react';
import type { Category, PaymentMethod, Rental, Unit } from '../types';
import { calculateRentalPenalty, isDailyRental } from '../hooks/useRentalTimer';
import { useDialogA11y } from '../hooks/useDialogA11y';
import { useSharedNow } from '../hooks/useSharedNow';
import { dataService } from '../services/dataService';
import { soundService } from '../services/sound';
import { uiFeedback } from '../services/uiFeedback';
import { PAYMENT_OPTIONS } from './PaymentChoice';
import { groupName } from './RentalGroupCard';

interface Props {
  rentals: Rental[];
  categories: Category[];
  units: Unit[];
  onClose: () => void;
}

/** Devolver juntas todas las cosas de un grupo. El recargo solo se cobra si se lo agrega a mano. */
export const FinishGroupModal: React.FC<Props> = ({ rentals, categories, units, onClose }) => {
  const titleId = useId();
  const dialogRef = useDialogA11y(true, onClose);
  const now = useSharedNow();
  /** Recargos agregados: id del alquiler -> monto (congelado al tildarlo) */
  const [penalties, setPenalties] = useState<Record<string, number>>({});
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('efectivo');

  const items = rentals.map((rental) => {
    const category = categories.find((c) => c.id === rental.categoryId);
    const unit = units.find((u) => u.id === rental.unitId);
    const daily = isDailyRental(rental, category);
    const late = daily ? 0 : Math.max(0, Math.floor((now - new Date(rental.expectedEndTime).getTime()) / 60000));
    const suggested = late > 0 ? calculateRentalPenalty(rental, late, category).suggestedPenalty : 0;
    return { rental, category, code: unit?.codeNumber ?? category?.name ?? 'Unidad', daily, late, suggested };
  });
  const due = items.reduce((sum, i) => sum + (penalties[i.rental.id] ?? 0), 0);
  const guarantees = [...new Set(rentals.map((r) => r.docLocker).filter(Boolean))].join(' · ');
  const name = groupName(rentals);

  const togglePenalty = (id: string, amount: number) =>
    setPenalties((cur) => {
      const next = { ...cur };
      if (id in next) delete next[id];
      else next[id] = amount;
      return next;
    });

  const handleConfirm = () => {
    rentals.forEach((r) => {
      const penaltyPrice = penalties[r.id] ?? 0;
      dataService.finishRental(r.id, {
        penaltyPrice,
        discount: 0,
        totalFinalPrice: r.basePrice + penaltyPrice,
        paymentMethod: penaltyPrice > 0 ? paymentMethod : r.paymentMethod,
      });
    });
    soundService.playCashRegister();
    uiFeedback.toast(`Grupo de ${name}: ${rentals.length} devueltos.`, 'success');
    onClose();
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/40 backdrop-blur-sm animate-in fade-in duration-200"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-t-[28px] sm:rounded-[28px] bg-white border border-black/[0.08] shadow-2xl flex flex-col text-eco-dark focus:outline-none"
      >
        <div className="sticky top-0 bg-eco-cream/95 backdrop-blur-md px-5 py-4 border-b border-black/[0.06] flex items-center justify-between gap-3 z-10">
          <div className="min-w-0">
            <h2 id={titleId} className="text-base font-extrabold">Finalizar grupo</h2>
            <p className="text-xs text-eco-creamDark truncate">{name}</p>
          </div>
          <button
            type="button"
            aria-label="Cerrar"
            onClick={onClose}
            className="p-2.5 rounded-full text-eco-creamMuted hover:text-eco-dark hover:bg-white active:scale-95 transition-all"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="rounded-2xl bg-eco-accent border border-black/10 p-4 flex items-start gap-3">
            <AlertTriangle className="w-6 h-6 stroke-[2.5] shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <h3 className="text-sm font-black uppercase tracking-wide">Devolver la garantía</h3>
              <p className="text-sm font-bold break-words">{guarantees || 'Sin especificar'}</p>
            </div>
          </div>

          <ul className="space-y-2">
            {items.map(({ rental, category, code, daily, late, suggested }) => {
              const added = penalties[rental.id];
              return (
                <li key={rental.id} className="rounded-2xl bg-eco-surface border border-black/[0.06] p-3">
                  <div className="flex items-center gap-2.5">
                    <span className="px-2.5 py-1 rounded-full bg-eco-dark text-white font-mono font-black text-xs shrink-0">{code}</span>
                    <span className="min-w-0 flex-1 text-sm font-bold leading-tight">{category?.name ?? 'Unidad'}</span>
                    <span className={`text-xs font-bold shrink-0 ${late > 0 ? 'text-[#991B1B]' : 'text-[#166534]'}`}>
                      {daily ? 'Por el día' : late > 0 ? `${late} min tarde` : 'A tiempo'}
                    </span>
                  </div>
                  {(suggested > 0 || added !== undefined) && (
                    <div className="mt-2.5 flex items-center gap-2">
                      <button
                        type="button"
                        aria-pressed={added !== undefined}
                        onClick={() => togglePenalty(rental.id, suggested)}
                        className={`flex-1 min-h-[44px] px-3 rounded-xl border text-xs font-bold transition-colors ${
                          added !== undefined
                            ? 'bg-[#991B1B] border-[#991B1B] text-white'
                            : 'bg-white border-[#FCA5A5] text-[#991B1B]'
                        }`}
                      >
                        {added !== undefined ? 'Recargo agregado' : `Agregar recargo ($${suggested.toLocaleString('es-AR')})`}
                      </button>
                      {added !== undefined && (
                        <input
                          type="number"
                          inputMode="numeric"
                          min="0"
                          step="100"
                          aria-label={`Recargo de ${code}`}
                          value={added}
                          onChange={(e) =>
                            setPenalties((cur) => ({ ...cur, [rental.id]: Math.max(0, Number(e.target.value) || 0) }))
                          }
                          className="w-28 min-h-[44px] bg-white border border-black/[0.12] rounded-xl px-2.5 text-right font-bold tabular-nums text-sm focus:outline-none focus:border-eco-dark"
                        />
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>

          {due > 0 && (
            <fieldset>
              <legend className="text-xs font-bold text-eco-creamDark mb-2">¿Cómo pagan el recargo?</legend>
              <div className="grid grid-cols-3 gap-2">
                {PAYMENT_OPTIONS.map(({ value, label, Icon }) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={paymentMethod === value}
                    onClick={() => setPaymentMethod(value)}
                    className={`min-h-[56px] flex flex-col items-center justify-center gap-1 rounded-xl border text-xs font-bold transition-colors ${
                      paymentMethod === value
                        ? 'bg-eco-dark border-eco-dark text-white'
                        : 'bg-white border-black/[0.08] text-eco-creamDark'
                    }`}
                  >
                    <Icon className="w-5 h-5" aria-hidden="true" />
                    {label}
                  </button>
                ))}
              </div>
            </fieldset>
          )}
        </div>

        <div className="p-4 bg-eco-cream border-t border-black/[0.06] sticky bottom-0">
          <button
            type="button"
            onClick={handleConfirm}
            className="w-full min-h-[56px] px-5 rounded-full bg-eco-dark hover:bg-eco-forestLight text-white font-black text-sm sm:text-base shadow-lg active:scale-[0.98] transition-all flex items-center justify-center gap-2"
          >
            <CheckCircle2 className="w-5 h-5 text-eco-accent" aria-hidden="true" />
            {due > 0 ? `Cobrar $${due.toLocaleString('es-AR')} y liberar los ${rentals.length}` : `Confirmar devolución (${rentals.length})`}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
