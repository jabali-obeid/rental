import React, { useState, useId, useMemo, useEffect } from 'react';
import { Category, Unit, PaymentMethod, CategoryPricingMode } from '../types';
import { dataService } from '../services/dataService';
import { soundService } from '../services/sound';
import { CategoryIcon } from './CategoryIcon';
import { CircularTimePicker } from './CircularTimePicker';
import { useDialogA11y } from '../hooks/useDialogA11y';
import { uiFeedback } from '../services/uiFeedback';
import {
  X,
  User,
  Phone,
  Banknote,
  Smartphone,
  CreditCard,
  ShieldCheck,
  Check,
  Minus,
  Plus,
  Sun
} from 'lucide-react';

function resolvePricingMode(cat?: Category): CategoryPricingMode {
  if (!cat) return 'standard';
  if (cat.pricingMode) return cat.pricingMode;
  const key = `${cat.id} ${cat.slug} ${cat.name}`.toLowerCase();
  if (['sombrilla', 'reposera', 'remo', 'chaleco'].some((k) => key.includes(k))) return 'daily';
  if (key.includes('kayak') || cat.slug === 'sup' || cat.id === 'c-sup') return 'hourly_linear';
  return 'standard';
}

function getDefaultDurationForCategory(cat?: Category): number {
  const mode = resolvePricingMode(cat);
  if (mode === 'hourly_linear') return 60;
  if (mode === 'daily') return 480;
  return 30;
}

interface Props {
  isOpen: boolean;
  onClose: () => void;
}

export const NewRentalModal: React.FC<Props> = ({ isOpen, onClose }) => {
  const titleId = useId();
  const customPriceInputId = useId();
  const customerNameId = useId();
  const customerPhoneId = useId();
  const guaranteeItemId = useId();

  const dialogRef = useDialogA11y(isOpen, onClose);

  const categories = dataService.getCategories();
  const units = dataService.getUnits();

  // Selected Category
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>(categories[0]?.id || '');

  // Calculate stock per category
  const categoryStock = useMemo(() => {
    const stockMap: Record<string, Unit[]> = {};
    categories.forEach((cat) => {
      stockMap[cat.id] = units.filter((u) => u.categoryId === cat.id && u.status === 'disponible');
    });
    return stockMap;
  }, [categories, units]);

  // Selected Unit & Quantity
  const availableUnitsForSelected = categoryStock[selectedCategoryId] || [];
  const [selectedUnitId, setSelectedUnitId] = useState<string>('');
  const [quantity, setQuantity] = useState<number>(1);

  const maxQuantity = Math.max(1, availableUnitsForSelected.length);
  const safeQuantity = Math.min(quantity, maxQuantity);

  const activeUnitId = selectedUnitId && availableUnitsForSelected.some(u => u.id === selectedUnitId)
    ? selectedUnitId
    : (availableUnitsForSelected[0]?.id || '');

  const selectedUnitIds = useMemo(() => {
    if (!activeUnitId) return [];
    const ordered = [
      ...availableUnitsForSelected.filter((u) => u.id === activeUnitId),
      ...availableUnitsForSelected.filter((u) => u.id !== activeUnitId),
    ];
    return ordered.slice(0, safeQuantity).map((u) => u.id);
  }, [activeUnitId, availableUnitsForSelected, safeQuantity]);

  // Duration (auto-defaults to 60m for Kayaks/SUP, 480m for Daily, 30m for others)
  const [durationMinutes, setDurationMinutes] = useState<number>(() =>
    getDefaultDurationForCategory(categories[0])
  );

  const activeCategory = categories.find((c) => c.id === selectedCategoryId) || categories[0];
  const activePricingMode = resolvePricingMode(activeCategory);
  const isHourlyLinear = activePricingMode === 'hourly_linear';
  const isDailyCategory = activePricingMode === 'daily';
  const requiresDni = Boolean(activeCategory?.requiresDni || isDailyCategory);

  // Payment
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('efectivo');

  // Price Calculation according to paymentMethod (Cash vs Digital rates) * quantity
  const suggestedPrice = useMemo(() => {
    if (!activeCategory) return 3500 * safeQuantity;
    const isCash = paymentMethod === 'efectivo';
    const rate30 = isCash
      ? (activeCategory.cashRate30m ?? activeCategory.defaultRate30m)
      : (activeCategory.digitalRate30m ?? activeCategory.defaultRate30m);
    const rate60 = isCash
      ? (activeCategory.cashRate60m ?? activeCategory.defaultRate60m)
      : (activeCategory.digitalRate60m ?? activeCategory.defaultRate60m);

    if (isDailyCategory) {
      return rate60 * safeQuantity;
    }

    if (isHourlyLinear) {
      // Kayaks y SUP: tarifa lineal por hora sin descuento por más horas
      const unitRate = Math.round((rate60 / 60) * durationMinutes);
      return unitRate * safeQuantity;
    }

    const unitRate =
      durationMinutes === 30
        ? rate30
        : durationMinutes === 60
        ? rate60
        : Math.round((rate30 / 30) * durationMinutes);

    return unitRate * safeQuantity;
  }, [activeCategory, durationMinutes, paymentMethod, safeQuantity, isDailyCategory, isHourlyLinear]);

  const [customPrice, setCustomPrice] = useState<number | null>(null);
  const finalPrice = customPrice !== null ? customPrice : suggestedPrice;

  const handleSelectPaymentMethod = (method: PaymentMethod) => {
    setPaymentMethod(method);
    // Reset custom price so price switches automatically to that method's rate
    setCustomPrice(null);
  };

  // Reset custom price when duration, category or quantity changes
  useEffect(() => {
    setCustomPrice(null);
  }, [selectedCategoryId, durationMinutes, safeQuantity]);

  // Customer & Guarantee info
  const [customerName, setCustomerName] = useState<string>('');
  const [customerPhone, setCustomerPhone] = useState<string>('');
  const [guaranteeItem, setGuaranteeItem] = useState<string>('');

  const handleStartRental = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeUnitId) {
      uiFeedback.toast('Por favor selecciona una unidad disponible.', 'error');
      return;
    }
    if (!customerName.trim()) {
      uiFeedback.toast('Ingresa el nombre del cliente.', 'error');
      return;
    }
    if (!guaranteeItem.trim()) {
      uiFeedback.toast(
        requiresDni ? 'Ingresá el DNI dejado en garantía.' : 'Indica qué dejó en garantía.',
        'error'
      );
      return;
    }

    const now = new Date();
    const effectiveDuration = isDailyCategory ? 480 : durationMinutes;
    const expectedEnd = new Date(now.getTime() + effectiveDuration * 60 * 1000);
    const normalizedGuarantee =
      requiresDni && !guaranteeItem.toLowerCase().includes('dni')
        ? `DNI ${guaranteeItem.trim()}`
        : guaranteeItem.trim();

    dataService.startBatchRentals(
      selectedUnitIds,
      {
        categoryId: selectedCategoryId,
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim(),
        startTime: now.toISOString(),
        durationMinutes: effectiveDuration,
        expectedEndTime: expectedEnd.toISOString(),
        docType: requiresDni ? 'DNI' : 'Otro',
        docLocker: normalizedGuarantee,
        basePrice: finalPrice,
        penaltyPrice: 0,
        discount: 0,
        totalPrice: finalPrice,
        paymentMethod,
        notes: isDailyCategory ? '[ALQUILER_DIA]' : undefined,
      },
      finalPrice
    );

    soundService.playSuccess();
    onClose();

    setCustomerName('');
    setCustomerPhone('');
    setGuaranteeItem('');
    setCustomPrice(null);
    setQuantity(1);
  };

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/40 backdrop-blur-sm animate-in fade-in duration-200"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="w-full max-w-lg max-h-[94vh] overflow-y-auto rounded-t-[28px] sm:rounded-[28px] bg-white border border-black/[0.08] shadow-2xl flex flex-col text-eco-dark focus:outline-none"
      >
        {/* Header */}
        <div className="sticky top-0 bg-eco-cream/95 backdrop-blur-md px-5 py-4 border-b border-black/[0.06] flex items-center justify-between z-10">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-full bg-eco-dark text-eco-accent flex items-center justify-center font-black">
              🌿
            </div>
            <div>
              <h2 id={titleId} className="text-base font-extrabold text-eco-dark leading-none">Nuevo Alquiler</h2>
              <p className="text-xs text-eco-creamMuted mt-0.5">Asignación express Eco Aventura</p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Cerrar"
            onClick={onClose}
            className="p-2 rounded-full text-eco-creamMuted hover:text-eco-dark hover:bg-white active:scale-95 transition-all"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleStartRental} className="p-5 space-y-4">
          {/* STEP 1: CATEGORY SELECTOR */}
          <div>
            <label className="text-xs font-bold uppercase tracking-wider text-eco-creamMuted block mb-2">
              1. Seleccionar Categoría
            </label>
            <div className="grid grid-cols-2 gap-2.5">
              {categories.map((cat) => {
                const stock = categoryStock[cat.id]?.length || 0;
                const isSelected = selectedCategoryId === cat.id;
                const hasStock = stock > 0;

                return (
                  <button
                    key={cat.id}
                    type="button"
                    disabled={!hasStock}
                    onClick={() => {
                      setSelectedCategoryId(cat.id);
                      setSelectedUnitId('');
                      setQuantity(1);
                      setDurationMinutes(getDefaultDurationForCategory(cat));
                      setCustomPrice(null);
                    }}
                    className={`relative p-3.5 rounded-2xl border text-left transition-all flex flex-col justify-between ${
                      !hasStock
                        ? 'opacity-40 cursor-not-allowed bg-eco-surface border-black/[0.05]'
                        : isSelected
                        ? 'bg-eco-dark border-eco-dark text-white shadow-lg ring-2 ring-eco-accent'
                        : 'bg-eco-surface border-black/[0.06] hover:bg-[#EAE4D3] text-eco-dark'
                    }`}
                  >
                    <div className="flex items-start justify-between">
                      <div
                        className={`w-8 h-8 rounded-full flex items-center justify-center ${
                          isSelected ? 'bg-eco-accent text-eco-dark' : 'bg-white border border-black/[0.06] text-eco-dark'
                        }`}
                      >
                        <CategoryIcon name={cat.icon} className="w-4 h-4" />
                      </div>
                      <span
                        className={`text-xs font-bold px-2.5 py-0.5 rounded-full ${
                          hasStock
                            ? isSelected
                              ? 'bg-eco-accent text-eco-dark'
                              : 'bg-[#DCFCE7] text-[#166534] border border-[#86EFAC]'
                            : 'bg-[#FEE2E2] text-[#991B1B] border border-[#FCA5A5]'
                        }`}
                      >
                        {hasStock ? `${stock} disp.` : 'Sin Stock'}
                      </span>
                    </div>

                    <div className="mt-2.5">
                      <div className={`text-xs font-extrabold leading-tight line-clamp-2 ${isSelected ? 'text-white' : 'text-eco-dark'}`}>{cat.name}</div>
                      {resolvePricingMode(cat) === 'daily' ? (
                        <div className={`text-xs flex items-center justify-between gap-1 mt-0.5 ${isSelected ? 'text-white/80' : 'text-eco-creamDark'}`}>
                          <span className="font-bold">${(cat.cashRate60m ?? cat.defaultRate60m).toLocaleString()} / día</span>
                          <span className="font-bold">Pide DNI</span>
                        </div>
                      ) : resolvePricingMode(cat) === 'hourly_linear' ? (
                        <div className={`text-xs flex items-center justify-between gap-1 mt-0.5 ${isSelected ? 'text-white/80' : 'text-eco-creamDark'}`}>
                          <span className="font-bold">1 hora: ${(cat.cashRate60m ?? cat.defaultRate60m).toLocaleString()}</span>
                          <span className="font-semibold opacity-80">x hora</span>
                        </div>
                      ) : (
                        <div className={`text-xs flex items-center justify-between gap-1 mt-0.5 ${isSelected ? 'text-white/80' : 'text-eco-creamDark'}`}>
                          <span className="font-bold">Ef: ${(cat.cashRate30m ?? cat.defaultRate30m).toLocaleString()}</span>
                          <span className="font-bold">Dig: ${(cat.digitalRate30m ?? cat.defaultRate30m).toLocaleString()}</span>
                        </div>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* STEP 2: AVAILABLE UNIT CHIPS + QUANTITY STEPPER */}
          <div>
            <div className="flex items-center justify-between gap-2 mb-2">
              <label className="text-xs font-bold uppercase tracking-wider text-eco-creamMuted">
                2. Unidad Disponible ({availableUnitsForSelected.length})
              </label>

              {availableUnitsForSelected.length > 0 && (
                <div className="flex items-center gap-1.5 bg-eco-surface border border-black/[0.08] rounded-full p-1">
                  <span className="text-xs font-bold uppercase tracking-wider text-eco-creamDark pl-2 pr-0.5">
                    Cant.
                  </span>
                  <button
                    type="button"
                    aria-label="Restar cantidad de unidades"
                    disabled={safeQuantity <= 1}
                    onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                    className="w-7 h-7 rounded-full bg-white hover:bg-[#EAE4D3] border border-black/[0.08] text-eco-dark flex items-center justify-center active:scale-95 disabled:opacity-35"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <span className="min-w-[1.25rem] text-center text-xs font-black font-mono text-eco-dark tabular-nums">
                    {safeQuantity}
                  </span>
                  <button
                    type="button"
                    aria-label="Sumar cantidad de unidades"
                    disabled={safeQuantity >= maxQuantity}
                    onClick={() => setQuantity((q) => Math.min(maxQuantity, q + 1))}
                    className="w-7 h-7 rounded-full bg-eco-accent hover:bg-eco-accentHover border border-black/[0.08] text-eco-dark flex items-center justify-center active:scale-95 disabled:opacity-35"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>

            {availableUnitsForSelected.length === 0 ? (
              <div className="p-3 rounded-2xl bg-eco-surface border border-black/[0.06] text-center text-xs text-eco-creamMuted">
                No hay unidades disponibles en esta categoría.
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                {availableUnitsForSelected.map((u) => {
                  const isUnitSelected = selectedUnitIds.includes(u.id);
                  return (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() => setSelectedUnitId(u.id)}
                      className={`px-3.5 py-2 rounded-full text-xs font-mono font-bold transition-all flex items-center gap-1.5 ${
                        isUnitSelected
                          ? 'bg-eco-dark text-white shadow-md scale-105'
                          : 'bg-eco-surface text-eco-dark border border-black/[0.06] hover:bg-[#EAE4D3]'
                      }`}
                    >
                      {isUnitSelected && <Check className="w-3.5 h-3.5 stroke-[3] text-eco-accent" />}
                      <span>{u.codeNumber}</span>
                      <span className="text-xs opacity-75 font-sans font-normal truncate max-w-[80px]">
                        ({u.name.split(' ')[0]})
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* STEP 3: CIRCULAR TIME PICKER OR DAILY MODE */}
          <div>
            <label className="text-xs font-bold uppercase tracking-wider text-eco-creamMuted block mb-2">
              3. Duración del Alquiler
            </label>
            {isDailyCategory ? (
              <div className="rounded-3xl bg-eco-surface border border-black/[0.06] p-4 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-2xl bg-eco-dark text-eco-accent flex items-center justify-center shrink-0">
                    <Sun className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="text-sm font-black text-eco-dark">Alquiler por Día Completo</div>
                    <p className="text-xs text-eco-creamMuted">
                      Tarifa fija diaria sin reloj de mora. Recordá solicitar el DNI en garantía.
                    </p>
                  </div>
                </div>
                <span className="px-3 py-1 rounded-full bg-eco-accent text-eco-dark font-mono font-black text-xs shrink-0">
                  POR DÍA
                </span>
              </div>
            ) : (
              <div className="space-y-1.5">
                <CircularTimePicker
                  value={durationMinutes}
                  presets={isHourlyLinear ? [60, 120, 180] : [15, 30, 60]}
                  max={isHourlyLinear ? 360 : 180}
                  onChange={(minutes) => {
                    setDurationMinutes(minutes);
                    setCustomPrice(null);
                  }}
                />
                {isHourlyLinear && (
                  <p className="text-xs text-eco-creamMuted px-1">
                    Servicio por hora (sin descuento por horas adicionales):{' '}
                    <strong className="text-eco-dark">
                      ${(activeCategory?.cashRate60m ?? activeCategory?.defaultRate60m ?? 25000).toLocaleString()} / hora
                    </strong>
                  </p>
                )}
              </div>
            )}
          </div>

          {/* STEP 4: SIMPLE GUARANTEE (NAME & WHAT THEY LEFT) */}
          <div className="rounded-2xl bg-eco-surface border border-black/[0.06] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-eco-dark flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-eco-leaf" />
                <span>4. Garantía y Cliente</span>
              </span>
              <span className="text-xs bg-[#DCFCE7] text-[#166534] px-2 py-0.5 rounded-full font-bold">Requerido</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label htmlFor={customerNameId} className="text-xs font-semibold text-eco-creamDark block mb-1">
                  Nombre *
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-eco-creamMuted absolute left-3 top-2.5" />
                  <input
                    id={customerNameId}
                    type="text"
                    required
                    placeholder="Ej: Marcelo Fernández"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    className="w-full bg-white border border-black/[0.08] rounded-xl pl-9 pr-3 py-2 text-xs font-bold text-eco-dark placeholder-eco-creamMuted focus:outline-none focus:border-eco-dark"
                  />
                </div>
              </div>

              <div>
                <label htmlFor={guaranteeItemId} className="text-xs font-semibold text-eco-creamDark block mb-1">
                  {requiresDni ? 'DNI en garantía *' : '¿Qué dejó? *'}
                </label>
                <input
                  id={guaranteeItemId}
                  type="text"
                  required
                  placeholder={requiresDni ? 'Ej: DNI 38.456.789' : 'Ej: DNI, Llaves, Celular...'}
                  value={guaranteeItem}
                  onChange={(e) => setGuaranteeItem(e.target.value)}
                  className="w-full bg-white border border-black/[0.08] rounded-xl px-3 py-2 text-xs font-bold text-eco-dark placeholder-eco-creamMuted focus:outline-none focus:border-eco-dark"
                />
              </div>
            </div>

            <div>
              <label htmlFor={customerPhoneId} className="text-xs font-semibold text-eco-creamDark block mb-1">
                Teléfono de Contacto (Opcional)
              </label>
              <div className="relative">
                <Phone className="w-4 h-4 text-eco-creamMuted absolute left-3 top-2.5" />
                <input
                  id={customerPhoneId}
                  type="tel"
                  placeholder="Ej: 11 5566-7788"
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(e.target.value)}
                  className="w-full bg-white border border-black/[0.08] rounded-xl pl-9 pr-3 py-2 text-xs text-eco-dark placeholder-eco-creamMuted focus:outline-none focus:border-eco-dark"
                />
              </div>
            </div>
          </div>

          {/* STEP 6: PAYMENT METHOD & TOTAL AMOUNT */}
          <div className="rounded-2xl bg-eco-surface border border-black/[0.06] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-eco-creamMuted block">
                  6. Método de Cobro y Tarifa
                </span>
                <span className="text-xs font-bold text-[#166534] flex items-center gap-1 mt-0.5">
                  {paymentMethod === 'efectivo' ? '💵 Tarifa Efectivo aplicada' : '📲 Tarifa Transferencia / Tarjeta aplicada'}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-xs text-eco-creamDark">Monto:</span>
                <span className="text-xs text-eco-dark font-bold">$</span>
                <label htmlFor={customPriceInputId} className="sr-only">Monto a cobrar</label>
                <input
                  id={customPriceInputId}
                  type="number"
                  step="100"
                  value={finalPrice}
                  onChange={(e) => setCustomPrice(Number(e.target.value) || 0)}
                  className="w-24 bg-white border border-black/[0.08] rounded-xl px-2.5 py-1 text-right font-black text-eco-dark text-sm focus:outline-none focus:border-eco-dark"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => handleSelectPaymentMethod('efectivo')}
                className={`py-2.5 px-2 rounded-full text-xs font-bold border transition-all flex items-center justify-center gap-1.5 ${
                  paymentMethod === 'efectivo'
                    ? 'bg-eco-dark border-eco-dark text-white shadow-sm'
                    : 'bg-white border-black/[0.06] text-eco-creamDark hover:text-eco-dark'
                }`}
              >
                <Banknote className={`w-4 h-4 ${paymentMethod === 'efectivo' ? 'text-eco-accent' : 'text-eco-leaf'}`} />
                <span>Efectivo</span>
              </button>

              <button
                type="button"
                onClick={() => handleSelectPaymentMethod('transferencia')}
                className={`py-2.5 px-2 rounded-full text-xs font-bold border transition-all flex items-center justify-center gap-1.5 ${
                  paymentMethod === 'transferencia'
                    ? 'bg-eco-dark border-eco-dark text-white shadow-sm'
                    : 'bg-white border-black/[0.06] text-eco-creamDark hover:text-eco-dark'
                }`}
              >
                <Smartphone className={`w-4 h-4 ${paymentMethod === 'transferencia' ? 'text-eco-accent' : 'text-eco-dark'}`} />
                <span>Transfer.</span>
              </button>

              <button
                type="button"
                onClick={() => handleSelectPaymentMethod('tarjeta')}
                className={`py-2.5 px-2 rounded-full text-xs font-bold border transition-all flex items-center justify-center gap-1.5 ${
                  paymentMethod === 'tarjeta'
                    ? 'bg-eco-dark border-eco-dark text-white shadow-sm'
                    : 'bg-white border-black/[0.06] text-eco-creamDark hover:text-eco-dark'
                }`}
              >
                <CreditCard className={`w-4 h-4 ${paymentMethod === 'tarjeta' ? 'text-eco-accent' : 'text-eco-dark'}`} />
                <span>Tarjeta</span>
              </button>
            </div>
          </div>

          {/* Bottom Sticky Action */}
          <div className="pt-2 space-y-1.5">
            <button
              type="submit"
              disabled={availableUnitsForSelected.length === 0}
              className={`w-full py-4 px-5 rounded-full font-black text-sm sm:text-base shadow-lg flex items-center justify-center gap-2 transition-all active:scale-98 ${
                availableUnitsForSelected.length === 0
                  ? 'bg-eco-surface text-eco-creamMuted border border-black/[0.06] cursor-not-allowed'
                  : 'bg-eco-dark hover:bg-eco-forestLight text-white'
              }`}
            >
              <Check className="w-5 h-5 stroke-[3] text-eco-accent" />
              <span>
                {isDailyCategory
                  ? 'COBRAR Y REGISTRAR ALQUILER POR DÍA'
                  : `COBRAR Y DEJAR LISTO PARA INICIAR (${durationMinutes} MIN)`}
              </span>
            </button>
            <p className="text-xs text-center text-eco-creamMuted">
              {isDailyCategory
                ? 'Se registrará en el panel sin reloj de mora hasta que devuelvan la unidad y retiren el DNI.'
                : `El reloj quedará pausado en ${durationMinutes}:00 hasta que el encargado presione "INICIAR" al entregar la unidad.`}
            </p>
          </div>
        </form>
      </div>
    </div>
  );
};
