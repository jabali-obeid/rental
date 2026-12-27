import React, { useState, useId, useMemo } from 'react';
import { Category, Unit, PaymentMethod, CategoryPricingMode } from '../types';
import { dataService, newRentalGroupTag } from '../services/dataService';
import { soundService } from '../services/sound';
import { CategoryIcon } from './CategoryIcon';
import { CircularTimePicker } from './CircularTimePicker';
import { useDialogA11y } from '../hooks/useDialogA11y';
import { useLongPress } from '../hooks/useLongPress';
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

/** Una cosa del alquiler: cuántas, cuál y por cuánto tiempo. Puede haber varias en el mismo cobro. */
interface Item {
  categoryId: string;
  /** Unidad elegida a mano; vacío = la primera libre */
  unitId: string;
  quantity: number;
  durationMinutes: number;
  /** Monto escrito a mano; null = el de la tarifa */
  customPrice: number | null;
}

function newItem(cat?: Category): Item {
  return {
    categoryId: cat?.id || '',
    unitId: '',
    quantity: 1,
    durationMinutes: getDefaultDurationForCategory(cat),
    customPrice: null,
  };
}

function priceFor(cat: Category | undefined, durationMinutes: number, quantity: number, method: PaymentMethod): number {
  if (!cat) return 3500 * quantity;
  const isCash = method === 'efectivo';
  const rate30 = isCash ? (cat.cashRate30m ?? cat.defaultRate30m) : (cat.digitalRate30m ?? cat.defaultRate30m);
  const rate60 = isCash ? (cat.cashRate60m ?? cat.defaultRate60m) : (cat.digitalRate60m ?? cat.defaultRate60m);
  const mode = resolvePricingMode(cat);
  if (mode === 'daily') return rate60 * quantity;
  // Kayaks y SUP: tarifa lineal por hora sin descuento por más horas
  if (mode === 'hourly_linear') return Math.round((rate60 / 60) * durationMinutes) * quantity;
  if (durationMinutes === 30) return rate30 * quantity;
  if (durationMinutes === 60) return rate60 * quantity;
  return Math.round((rate30 / 30) * durationMinutes) * quantity;
}

/** Botón de categoría: un toque la elige; mantener el dedo la suma a lo que ya está elegido */
const CategoryButton: React.FC<
  React.ButtonHTMLAttributes<HTMLButtonElement> & { onLongPress: () => void }
> = ({ onLongPress, ...props }) => <button type="button" {...useLongPress(onLongPress)} {...props} />;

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

  // Lo que se lleva el cliente. Siempre hay al menos una cosa; las demás se suman.
  const [items, setItems] = useState<Item[]>(() => [newItem(categories[0])]);
  /** La que se está configurando (unidad, cantidad y tiempo) */
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>(categories[0]?.id || '');
  /** Con varias cosas, un toque suma en vez de reemplazar */
  const [several, setSeveral] = useState(false);

  // Calculate stock per category
  const categoryStock = useMemo(() => {
    const stockMap: Record<string, Unit[]> = {};
    categories.forEach((cat) => {
      stockMap[cat.id] = units.filter((u) => u.categoryId === cat.id && u.status === 'disponible');
    });
    return stockMap;
  }, [categories, units]);

  // Payment
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('efectivo');

  // Cada cosa con sus unidades libres y su precio
  const lines = items.map((item) => {
    const category = categories.find((c) => c.id === item.categoryId);
    const available = categoryStock[item.categoryId] || [];
    const quantity = Math.min(item.quantity, Math.max(1, available.length));
    const first = available.find((u) => u.id === item.unitId) ?? available[0];
    const unitIds = first
      ? [first, ...available.filter((u) => u.id !== first.id)].slice(0, quantity).map((u) => u.id)
      : [];
    return {
      item,
      category,
      available,
      quantity,
      unitIds,
      isDaily: resolvePricingMode(category) === 'daily',
      price: item.customPrice ?? priceFor(category, item.durationMinutes, quantity, paymentMethod),
    };
  });
  const active = lines.find((l) => l.item.categoryId === selectedCategoryId) ?? lines[0];
  const activeCategory = active.category;
  const availableUnitsForSelected = active.available;
  const selectedUnitIds = active.unitIds;
  const safeQuantity = active.quantity;
  const maxQuantity = Math.max(1, availableUnitsForSelected.length);
  const durationMinutes = active.item.durationMinutes;
  const isDailyCategory = active.isDaily;
  const isHourlyLinear = resolvePricingMode(activeCategory) === 'hourly_linear';
  const requiresDni = lines.some((l) => l.category?.requiresDni || l.isDaily);
  const total = lines.reduce((sum, l) => sum + l.price, 0);
  const isMulti = lines.length > 1;
  const outOfStock = lines.find((l) => l.unitIds.length === 0);
  const onlyDaily = lines.every((l) => l.isDaily);

  // Al cambiar cantidad o tiempo el monto vuelve al de la tarifa
  const updateItem = (categoryId: string, patch: Partial<Item>) =>
    setItems((cur) =>
      cur.map((i) => (i.categoryId === categoryId ? { ...i, customPrice: null, ...patch } : i))
    );

  const addItem = (cat: Category) => {
    setSeveral(true);
    setItems((cur) => (cur.some((i) => i.categoryId === cat.id) ? cur : [...cur, newItem(cat)]));
    setSelectedCategoryId(cat.id);
  };

  const removeItem = (categoryId: string) => {
    const rest = items.filter((i) => i.categoryId !== categoryId);
    if (rest.length === 0) return;
    setItems(rest);
    if (selectedCategoryId === categoryId) setSelectedCategoryId(rest[0].categoryId);
  };

  const pickCategory = (cat: Category) => {
    if (several || isMulti) {
      // Tocar una ya elegida la saca (siempre queda al menos una)
      if (items.some((i) => i.categoryId === cat.id)) removeItem(cat.id);
      else addItem(cat);
      return;
    }
    setItems([newItem(cat)]);
    setSelectedCategoryId(cat.id);
  };

  const handleSelectPaymentMethod = (method: PaymentMethod) => {
    setPaymentMethod(method);
    // El precio pasa solo a la tarifa de ese medio de pago
    setItems((cur) => cur.map((i) => ({ ...i, customPrice: null })));
  };

  // Customer & Guarantee info
  const [customerName, setCustomerName] = useState<string>('');
  const [customerPhone, setCustomerPhone] = useState<string>('');
  const [guaranteeItem, setGuaranteeItem] = useState<string>('');

  const handleStartRental = (e: React.FormEvent) => {
    e.preventDefault();
    if (outOfStock) {
      uiFeedback.toast(`No quedan unidades libres de ${outOfStock.category?.name ?? 'esa categoría'}.`, 'error');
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
    const normalizedGuarantee =
      requiresDni && !guaranteeItem.toLowerCase().includes('dni')
        ? `DNI ${guaranteeItem.trim()}`
        : guaranteeItem.trim();

    // Lo que se cobra junto queda en una sola tarjeta. Si es todo por el día, sigue como burbujas.
    const groupTag = isMulti && !onlyDaily ? newRentalGroupTag() : '';
    lines.forEach((line) => {
      const minutes = line.isDaily ? 480 : line.item.durationMinutes;
      dataService.startBatchRentals(
        line.unitIds,
        {
          categoryId: line.item.categoryId,
          customerName: customerName.trim(),
          customerPhone: customerPhone.trim(),
          startTime: now.toISOString(),
          durationMinutes: minutes,
          expectedEndTime: new Date(now.getTime() + minutes * 60 * 1000).toISOString(),
          docType: requiresDni ? 'DNI' : 'Otro',
          docLocker: normalizedGuarantee,
          basePrice: line.price,
          penaltyPrice: 0,
          discount: 0,
          totalPrice: line.price,
          paymentMethod,
          notes: [line.isDaily ? '[ALQUILER_DIA]' : '', groupTag].filter(Boolean).join(' ') || undefined,
        },
        line.price
      );
    });

    soundService.playSuccess();
    onClose();

    setCustomerName('');
    setCustomerPhone('');
    setGuaranteeItem('');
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
            <div className="flex items-center justify-between gap-2 mb-2">
              <span className="text-xs font-bold uppercase tracking-wider text-eco-creamMuted">
                1. ¿Qué se lleva?
              </span>
              <button
                type="button"
                aria-pressed={several || isMulti}
                disabled={isMulti}
                onClick={() => setSeveral((v) => !v)}
                className={`min-h-[36px] px-3.5 rounded-full border text-xs font-bold flex items-center gap-1.5 transition-colors ${
                  several || isMulti
                    ? 'bg-eco-accent border-black/15 text-eco-dark'
                    : 'bg-white border-black/10 text-eco-dark hover:bg-eco-surface'
                }`}
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                Varias cosas
              </button>
            </div>
            <p className="text-xs text-eco-creamDark mb-2">
              {several || isMulti
                ? 'Tocá todo lo que se lleva: se cobra junto. Si tocás una elegida, se saca.'
                : 'Si se lleva más de una, mantené el dedo sobre las otras para sumarlas.'}
            </p>
            <div className="grid grid-cols-2 gap-2.5">
              {categories.map((cat) => {
                const stock = categoryStock[cat.id]?.length || 0;
                const line = lines.find((l) => l.item.categoryId === cat.id);
                const isSelected = Boolean(line);
                const hasStock = stock > 0;

                return (
                  <CategoryButton
                    key={cat.id}
                    aria-pressed={isSelected}
                    disabled={!hasStock && !isSelected}
                    onLongPress={() => addItem(cat)}
                    onClick={() => pickCategory(cat)}
                    className={`relative select-none [-webkit-touch-callout:none] p-3.5 rounded-2xl border text-left transition-all flex flex-col justify-between ${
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
                        {isMulti && line ? `Lleva ${line.quantity}` : hasStock ? `${stock} disp.` : 'Sin Stock'}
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
                  </CategoryButton>
                );
              })}
            </div>
          </div>

          {/* Con varias cosas: cuál se está configurando abajo */}
          {isMulti && (
            <div role="group" aria-label="Qué estás configurando" className="flex flex-wrap gap-2">
              {lines.map((l) => {
                const isActive = l === active;
                return (
                  <button
                    key={l.item.categoryId}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => setSelectedCategoryId(l.item.categoryId)}
                    className={`min-h-[44px] px-3.5 rounded-full border text-xs font-bold flex items-center gap-1.5 ${
                      isActive ? 'bg-eco-accent border-eco-dark text-eco-dark' : 'bg-white border-black/10 text-eco-creamDark'
                    }`}
                  >
                    <CategoryIcon name={l.category?.icon ?? 'Bike'} className="w-4 h-4" />
                    {l.quantity > 1 ? `${l.quantity} × ` : ''}
                    {l.category?.name} · {l.isDaily ? 'día' : `${l.item.durationMinutes} min`}
                  </button>
                );
              })}
            </div>
          )}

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
                    onClick={() => updateItem(active.item.categoryId, { quantity: Math.max(1, safeQuantity - 1) })}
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
                    onClick={() => updateItem(active.item.categoryId, { quantity: Math.min(maxQuantity, safeQuantity + 1) })}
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
                      onClick={() => updateItem(active.item.categoryId, { unitId: u.id, customPrice: active.item.customPrice })}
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
                  key={active.item.categoryId}
                  value={durationMinutes}
                  presets={isHourlyLinear ? [60, 120, 180] : [15, 30, 60]}
                  max={isHourlyLinear ? 360 : 180}
                  onChange={(minutes) => updateItem(active.item.categoryId, { durationMinutes: minutes })}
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
                  5. Método de Cobro y Tarifa
                </span>
                <span className="text-xs font-bold text-[#166534] flex items-center gap-1 mt-0.5">
                  {paymentMethod === 'efectivo' ? '💵 Tarifa Efectivo aplicada' : '📲 Tarifa Transferencia / Tarjeta aplicada'}
                </span>
              </div>
              {!isMulti && (
                <div className="flex items-center gap-1.5">
                  <span className="text-xs text-eco-creamDark">Monto:</span>
                  <span className="text-xs text-eco-dark font-bold">$</span>
                  <label htmlFor={customPriceInputId} className="sr-only">Monto a cobrar</label>
                  <input
                    id={customPriceInputId}
                    type="number"
                    step="100"
                    value={active.price}
                    onChange={(e) => updateItem(active.item.categoryId, { customPrice: Number(e.target.value) || 0 })}
                    className="w-24 bg-white border border-black/[0.08] rounded-xl px-2.5 py-1 text-right font-black text-eco-dark text-sm focus:outline-none focus:border-eco-dark"
                  />
                </div>
              )}
            </div>

            {isMulti && (
              <div>
                <ul className="space-y-1.5">
                  {lines.map((l) => (
                    <li key={l.item.categoryId} className="flex items-center gap-2 bg-white rounded-xl border border-black/[0.06] pl-3 pr-1 py-1">
                      <span className="min-w-0 flex-1 text-xs">
                        <span className="block font-bold text-eco-dark leading-tight">
                          {l.quantity > 1 ? `${l.quantity} × ` : ''}{l.category?.name}
                        </span>
                        <span className="text-eco-creamDark">{l.isDaily ? 'Por el día' : `${l.item.durationMinutes} min`}</span>
                      </span>
                      <span className="text-xs font-bold">$</span>
                      <input
                        type="number"
                        step="100"
                        inputMode="numeric"
                        aria-label={`Monto de ${l.category?.name}`}
                        value={l.price}
                        onChange={(e) => updateItem(l.item.categoryId, { customPrice: Number(e.target.value) || 0 })}
                        className="w-20 bg-eco-surface border border-black/[0.08] rounded-lg px-2 py-1.5 text-right font-black text-sm tabular-nums focus:outline-none focus:border-eco-dark"
                      />
                      <button
                        type="button"
                        aria-label={`Sacar ${l.category?.name}`}
                        onClick={() => removeItem(l.item.categoryId)}
                        className="w-11 h-11 shrink-0 rounded-full flex items-center justify-center text-eco-creamDark hover:text-[#991B1B] hover:bg-[#FEE2E2]"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </li>
                  ))}
                </ul>
                <div className="flex items-baseline justify-between px-1 pt-2.5">
                  <span className="text-sm font-bold">Total</span>
                  <span className="text-2xl font-black tabular-nums">${total.toLocaleString('es-AR')}</span>
                </div>
              </div>
            )}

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
              disabled={Boolean(outOfStock)}
              className={`w-full py-4 px-5 rounded-full font-black text-sm sm:text-base shadow-lg flex items-center justify-center gap-2 transition-all active:scale-98 ${
                outOfStock
                  ? 'bg-eco-surface text-eco-creamMuted border border-black/[0.06] cursor-not-allowed'
                  : 'bg-eco-dark hover:bg-eco-forestLight text-white'
              }`}
            >
              <Check className="w-5 h-5 stroke-[3] text-eco-accent" />
              <span>
                {isMulti
                  ? `COBRAR $${total.toLocaleString('es-AR')} (${lines.reduce((n, l) => n + l.quantity, 0)} UNIDADES)`
                  : isDailyCategory
                  ? 'COBRAR Y REGISTRAR ALQUILER POR DÍA'
                  : `COBRAR Y DEJAR LISTO PARA INICIAR (${durationMinutes} MIN)`}
              </span>
            </button>
            <p className="text-xs text-center text-eco-creamMuted">
              {isMulti
                ? onlyDaily
                  ? 'Un solo cobro para todo. Quedan en el panel hasta que las devuelvan.'
                  : 'Un solo cobro para todo. Quedan juntos en una tarjeta para iniciarlos cuando salgan.'
                : isDailyCategory
                ? 'Se registrará en el panel sin reloj de mora hasta que devuelvan la unidad y retiren el DNI.'
                : `El reloj quedará pausado en ${durationMinutes}:00 hasta que el encargado presione "INICIAR" al entregar la unidad.`}
            </p>
          </div>
        </form>
      </div>
    </div>
  );
};
