import React, { useState, useEffect, useId } from 'react';
import { Rental, Category, Unit, PaymentMethod } from '../types';
import { dataService } from '../services/dataService';
import { rentalClock } from '../services/rentalPause';
import { soundService } from '../services/sound';
import { calculateRentalPenalty, isDailyRental } from '../hooks/useRentalTimer';
import { useDialogA11y } from '../hooks/useDialogA11y';
import {
  X,
  AlertTriangle,
  CreditCard,
  Banknote,
  Smartphone,
  CheckCircle2,
  Check,
  Clock,
} from 'lucide-react';

interface Props {
  rental: Rental | null;
  category?: Category;
  unit?: Unit;
  isOpen: boolean;
  onClose: () => void;
}

const PAYMENT_LABEL: Record<PaymentMethod, string> = {
  efectivo: 'Efectivo',
  transferencia: 'Transferencia',
  tarjeta: 'Tarjeta',
  mixto: 'Mixto',
};

const PAYMENT_OPTIONS: { id: PaymentMethod; label: string; Icon: typeof Banknote }[] = [
  { id: 'efectivo', label: 'Efectivo', Icon: Banknote },
  { id: 'transferencia', label: 'Transferencia', Icon: Smartphone },
  { id: 'tarjeta', label: 'Tarjeta', Icon: CreditCard },
];

export const FinishRentalModal: React.FC<Props> = ({
  rental,
  category,
  unit,
  isOpen,
  onClose,
}) => {
  const titleId = useId();
  const dialogRef = useDialogA11y(isOpen && Boolean(rental), onClose);

  // Reloj propio: la demora sigue corriendo mientras el diálogo está abierto
  const [now, setNow] = useState<number>(() => Date.now());
  useEffect(() => {
    if (!isOpen) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 15000);
    return () => window.clearInterval(id);
  }, [isOpen]);

  const expectedEnd = rental ? new Date(rental.expectedEndTime).getTime() : now;
  // En pausa la demora no sigue sumando
  const diffMs = expectedEnd - (rental ? rentalClock(rental, now) : now);
  const isDaily = rental ? isDailyRental(rental, category) : false;
  const isOverdue = Boolean(rental) && !isDaily && diffMs < 0;
  const overdueMinutes = isOverdue ? Math.floor(Math.abs(diffMs) / 60000) : 0;
  const { suggestedPenalty: defaultPenalty, penaltyLabel } =
    rental && isOverdue
      ? calculateRentalPenalty(rental, overdueMinutes, category)
      : { suggestedPenalty: 0, penaltyLabel: '' };

  const [penaltyPrice, setPenaltyPrice] = useState<number>(defaultPenalty);
  const [penaltyEdited, setPenaltyEdited] = useState<boolean>(false);
  const [applyPenalty, setApplyPenalty] = useState<boolean>(false);
  const [discount, setDiscount] = useState<number>(0);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(rental?.paymentMethod || 'efectivo');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  // Al abrir otro alquiler, todo vuelve a cero: el recargo solo se cobra si se lo agrega a mano
  useEffect(() => {
    if (!rental) return;
    setApplyPenalty(false);
    setPenaltyEdited(false);
    setDiscount(0);
    setPaymentMethod(rental.paymentMethod === 'mixto' ? 'efectivo' : rental.paymentMethod || 'efectivo');
  }, [rental?.id]);

  // El sugerido acompaña al reloj hasta que alguien escribe un monto propio
  useEffect(() => {
    if (!penaltyEdited) setPenaltyPrice(defaultPenalty);
  }, [defaultPenalty, penaltyEdited]);

  if (!isOpen || !rental) return null;

  const appliedPenalty = applyPenalty ? penaltyPrice : 0;
  const appliedDiscount = applyPenalty ? Math.min(discount, penaltyPrice) : 0;
  const dueNow = Math.max(0, appliedPenalty - appliedDiscount);
  const basePaymentLabel = PAYMENT_LABEL[rental.paymentMethod] || 'Efectivo';

  const handleConfirmFinish = () => {
    setIsSubmitting(true);
    try {
      dataService.finishRental(rental.id, {
        penaltyPrice: dueNow,
        discount: appliedDiscount,
        totalFinalPrice: rental.basePrice + dueNow,
        paymentMethod,
      });
      soundService.playCashRegister();
      onClose();
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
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
        {/* Header */}
        <div className="sticky top-0 bg-eco-cream/95 backdrop-blur-md px-5 py-4 border-b border-black/[0.06] flex items-center justify-between z-10">
          <div>
            <div className="flex items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-full bg-eco-dark text-white font-mono font-bold text-xs">
                {unit?.codeNumber || 'Unidad'}
              </span>
              <h2 id={titleId} className="text-base font-extrabold text-eco-dark">Finalizar alquiler</h2>
            </div>
            <p className="text-xs text-eco-creamMuted mt-0.5">
              Cliente: <span className="text-eco-dark font-semibold">{rental.customerName}</span>
            </p>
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
          {/* Garantía: lo primero que se ve */}
          <div className="rounded-2xl bg-eco-accent border border-black/10 p-4">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-eco-dark text-eco-accent shrink-0">
                <AlertTriangle className="w-6 h-6 stroke-[2.5]" aria-hidden="true" />
              </div>
              <div className="space-y-1.5 min-w-0">
                <h3 className="text-sm font-black uppercase tracking-wide text-eco-dark">
                  Devolver la garantía
                </h3>
                <p className="text-sm text-eco-dark">
                  <span className="font-semibold">{rental.customerName}</span> dejó:{' '}
                  <span className="font-black">{rental.docLocker || 'sin especificar'}</span>
                </p>
              </div>
            </div>
          </div>

          {/* Liquidación */}
          <section aria-labelledby={`${titleId}-liq`} className="rounded-2xl bg-eco-surface border border-black/[0.06] p-4 space-y-3">
            <h3 id={`${titleId}-liq`} className="text-xs font-bold uppercase tracking-wider text-eco-creamDark">
              Liquidación
            </h3>

            <div className="flex items-center justify-between gap-3 text-sm text-eco-creamDark">
              <span>
                Ya cobrado al iniciar
                <span className="block text-xs">
                  {isDaily ? 'Día completo' : `${rental.durationMinutes} min`} · {basePaymentLabel}
                </span>
              </span>
              <span className="font-semibold tabular-nums">${rental.basePrice.toLocaleString('es-AR')}</span>
            </div>

            {isOverdue ? (
              <div className="pt-3 border-t border-black/[0.06] space-y-3">
                <div className="flex items-center gap-2 text-sm font-bold text-[#991B1B]">
                  <Clock className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>
                    Devolvió {overdueMinutes} min tarde
                    {penaltyLabel ? <span className="font-medium"> · {penaltyLabel}</span> : null}
                  </span>
                </div>

                {defaultPenalty > 0 || applyPenalty ? (
                  <button
                    type="button"
                    aria-pressed={applyPenalty}
                    onClick={() => setApplyPenalty((v) => !v)}
                    className={`w-full min-h-[52px] flex items-center gap-3 rounded-xl border px-3.5 py-2 text-sm font-bold transition-colors active:scale-[0.99] ${
                      applyPenalty
                        ? 'bg-[#991B1B] border-[#991B1B] text-white'
                        : 'bg-white border-[#FCA5A5] text-[#991B1B] hover:bg-[#FEE2E2]'
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <span
                        aria-hidden="true"
                        className={`flex h-5 w-5 items-center justify-center rounded-md border-2 ${
                          applyPenalty ? 'bg-white border-white text-[#991B1B]' : 'border-[#991B1B]'
                        }`}
                      >
                        {applyPenalty && <Check className="h-3.5 w-3.5 stroke-[3]" />}
                      </span>
                      <span className="text-left leading-tight">
                        {applyPenalty ? 'Recargo por mora agregado' : 'Agregar recargo por mora'}
                        {!applyPenalty && (
                          <span className="block text-xs font-semibold tabular-nums">
                            Sugerido: ${defaultPenalty.toLocaleString('es-AR')}
                          </span>
                        )}
                      </span>
                    </span>
                  </button>
                ) : (
                  <p className="text-xs text-[#92400E]">Dentro de los primeros 10 min de tolerancia: no corresponde recargo.</p>
                )}

                {applyPenalty && (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-3 text-sm">
                      <label htmlFor="penalty-input" className="text-[#991B1B] font-medium">
                        Monto del recargo
                        <span className="block text-xs text-eco-creamDark font-normal">Redondeado a billetes en circulación</span>
                      </label>
                      <div className="flex items-center gap-1.5 w-32 shrink-0">
                        <span className="text-[#991B1B] font-bold">$</span>
                        <input
                          id="penalty-input"
                          type="number"
                          inputMode="numeric"
                          min="0"
                          step="100"
                          value={penaltyPrice}
                          onChange={(e) => {
                            setPenaltyEdited(true);
                            setPenaltyPrice(Math.max(0, Number(e.target.value) || 0));
                          }}
                          className="w-full bg-white border border-black/[0.12] rounded-xl px-2.5 py-2 text-right text-eco-dark font-bold tabular-nums focus:outline-none focus:border-rose-500 focus:ring-2 focus:ring-rose-200 text-sm"
                        />
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-3 text-sm">
                      <label htmlFor="discount-input" className="text-eco-creamDark">Descuento sobre la mora</label>
                      <div className="flex items-center gap-1.5 w-32 shrink-0">
                        <span className="text-eco-creamDark font-bold whitespace-nowrap">−$</span>
                        <input
                          id="discount-input"
                          type="number"
                          inputMode="numeric"
                          min="0"
                          max={penaltyPrice}
                          step="100"
                          value={discount}
                          onChange={(e) => setDiscount(Math.max(0, Number(e.target.value) || 0))}
                          className="w-full bg-white border border-black/[0.12] rounded-xl px-2.5 py-2 text-right text-[#166534] font-bold tabular-nums focus:outline-none focus:border-eco-dark focus:ring-2 focus:ring-black/10 text-sm"
                        />
                      </div>
                    </div>
                    {discount > penaltyPrice && (
                      <p className="text-xs text-[#92400E]">El descuento no puede superar la mora: se aplica ${penaltyPrice.toLocaleString('es-AR')}.</p>
                    )}

                    {dueNow > 0 && (
                      <fieldset className="space-y-2">
                        <legend className="text-xs font-bold uppercase tracking-wider text-eco-creamDark mb-2">
                          ¿Cómo paga la mora?
                        </legend>
                        <div className="grid grid-cols-3 gap-2">
                          {PAYMENT_OPTIONS.map(({ id, label, Icon }) => {
                            const active = paymentMethod === id;
                            return (
                              <button
                                key={id}
                                type="button"
                                aria-pressed={active}
                                onClick={() => setPaymentMethod(id)}
                                className={`min-h-[56px] flex flex-col items-center justify-center gap-1 p-2.5 rounded-xl border text-xs font-bold transition-colors ${
                                  active
                                    ? 'bg-eco-dark border-eco-dark text-white'
                                    : 'bg-white border-black/[0.08] text-eco-creamDark hover:text-eco-dark'
                                }`}
                              >
                                <Icon className={`w-5 h-5 ${active ? 'text-eco-accent' : ''}`} aria-hidden="true" />
                                {label}
                              </button>
                            );
                          })}
                        </div>
                      </fieldset>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <p className="pt-3 border-t border-black/[0.06] text-sm text-[#166534] font-semibold flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                {isDaily ? 'Alquiler por día: sin mora.' : 'Devolvió a tiempo: sin mora.'}
              </p>
            )}

            <div className="pt-3 border-t border-black/[0.08] flex items-baseline justify-between gap-3">
              <span className="text-sm font-bold text-eco-dark uppercase tracking-wider">A cobrar ahora</span>
              {dueNow > 0 ? (
                <span className="text-3xl font-black text-eco-dark tracking-tight tabular-nums">
                  ${dueNow.toLocaleString('es-AR')}
                </span>
              ) : (
                <span className="text-lg font-black text-[#166534]">Nada</span>
              )}
            </div>
          </section>
        </div>

        {/* Confirmación */}
        <div className="p-4 bg-eco-cream border-t border-black/[0.06] sticky bottom-0">
          <button
            type="button"
            onClick={handleConfirmFinish}
            disabled={isSubmitting}
            className="w-full min-h-[56px] py-4 px-5 rounded-full bg-eco-dark hover:bg-eco-forestLight text-white font-black text-sm sm:text-base shadow-lg active:scale-[0.98] transition-all flex items-center justify-center gap-2 disabled:opacity-60"
          >
            <CheckCircle2 className="w-5 h-5 stroke-[2.5] text-eco-accent" aria-hidden="true" />
            <span>
              {dueNow > 0
                ? `COBRAR $${dueNow.toLocaleString('es-AR')} DE MORA Y LIBERAR`
                : 'CONFIRMAR DEVOLUCIÓN Y LIBERAR'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
