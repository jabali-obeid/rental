import React, { useEffect, useId, useRef, useState } from 'react';
import { IconTicket, IconClose, IconChevronLeft, IconPrice, IconMinus, IconPlus } from './EcoIcons';
import { Flame, Printer, Smartphone, Sailboat, Waves } from 'lucide-react';
import { DailyTicketCounters, PaymentMethod, QuickItemKey, TicketPrices } from '../types';
import {
  dataService,
  raftingTotal,
  lanchaTotal,
  type ParkTicketType,
  type RecentTicket,
  lanchaSena,
  LANCHA_PRICE_NINO,
  LANCHA_SENA_NINO,
  RAFTING_PRICE_CON_TRASLADO,
  RAFTING_PRICE_SIN_TRASLADO,
} from '../services/dataService';
import {
  isLanchaAutoPrint,
  loadLastLanchaTicket,
  printLanchaTicket,
  saveLastLanchaTicket,
  setLanchaAutoPrint,
  type LanchaTicket,
} from '../services/lanchaTicket';
import { soundService } from '../services/sound';
import { uiFeedback } from '../services/uiFeedback';
import { useDialogA11y } from '../hooks/useDialogA11y';
import { TicketCounterCard } from './TicketCounterCard';
import { PaymentChoice, PAYMENT_OPTIONS } from './PaymentChoice';
import { RecentTickets, confirmCancelTicket } from './RecentTickets';

interface TicketsDrawerProps {
  counters: DailyTicketCounters;
  prices: TicketPrices;
  onOpenPrices: () => void;
}

type ActivityLabel = 'Paseo en lancha' | 'Rafting';

/**
 * Número del primer ticket físico del día (bungee / palestra).
 * Con eso cada ticket queda numerado y al cerrar caja se anota inicio, último y cantidad en el Excel.
 */
const TicketStartInput: React.FC<{
  type: ParkTicketType;
  label: string;
  count: number;
  updatedAt?: string;
}> = ({ type, label, count, updatedAt }) => {
  const id = useId();
  const [value, setValue] = useState<string>(() => {
    const n = dataService.getTicketStartNumber(type);
    return n ? String(n) : '';
  });
  // Al cerrar caja el número se borra: reflejarlo en el campo
  useEffect(() => {
    const saved = dataService.getTicketStartNumber(type);
    setValue((cur) => (saved ? (cur === String(saved) ? cur : String(saved)) : ''));
  }, [type, updatedAt]);

  const start = Number(value);
  const hint = !start
    ? 'Número del primer ticket de hoy'
    : count === 0
      ? `Próximo: N°${start}`
      : `Último: N°${start + count - 1} · próximo N°${start + count}`;

  return (
    <div className="-mt-1 rounded-[20px] bg-white border border-black/[0.08] px-3.5 py-3 flex items-center gap-3">
      <label htmlFor={id} className="text-sm font-bold leading-tight flex-1 min-w-0">
        {label}
        <span className="block text-xs font-medium text-eco-creamDark">{hint}</span>
      </label>
      <input
        id={id}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        placeholder="Ej: 56"
        value={value}
        onChange={(e) => {
          const digits = e.target.value.replace(/\D/g, '').slice(0, 7);
          setValue(digits);
          dataService.setTicketStartNumber(type, digits ? Number(digits) : null);
        }}
        className="w-24 px-3 py-2.5 rounded-xl bg-eco-surface border-2 border-black/[0.08] focus:border-eco-dark focus:bg-white text-lg font-extrabold font-mono tabular-nums text-right placeholder:text-eco-creamMuted placeholder:font-medium placeholder:text-base focus:outline-none"
      />
    </div>
  );
};

const QUICK_ITEM_LABELS: Record<QuickItemKey, string> = {
  bungee: 'Bungee',
  palestra: 'Palestra',
  aguaCaliente: 'Agua Caliente',
  bolsaCelular: 'Funda',
};

export const TicketsDrawer: React.FC<TicketsDrawerProps> = ({
  counters,
  prices,
  onOpenPrices,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  // +1 tocado: falta elegir cómo pagó (todavía no se sumó nada)
  const [choosingPaymentFor, setChoosingPaymentFor] = useState<QuickItemKey | null>(null);
  // −1 tocado: falta elegir cuál de los últimos se anula
  const [choosingTicketFor, setChoosingTicketFor] = useState<QuickItemKey | ActivityLabel | null>(null);
  // Medio de pago del cuadro de rafting / lancha
  const [activityPayment, setActivityPayment] = useState<PaymentMethod>('efectivo');
  const titleId = useId();
  // Cobro de actividad con monto libre (lancha / rafting): cuadro dentro del panel
  const [activitySale, setActivitySale] = useState<ActivityLabel | null>(null);
  const [activityAmount, setActivityAmount] = useState('');
  // La seña de la lancha se completa sola ($25.000 c/u) hasta que se escribe otra
  const [activityAmountEdited, setActivityAmountEdited] = useState(false);
  const [activityError, setActivityError] = useState<string | null>(null);
  const activityTitleId = useId();
  const activityAmountId = useId();
  // Rafting y lancha: cuántos pasajeros y el nombre de uno de ellos (+ traslado en rafting)
  const [raftingPax, setRaftingPax] = useState(1);
  const [raftingName, setRaftingName] = useState('');
  const [raftingTraslado, setRaftingTraslado] = useState<boolean | null>(null);
  // Lancha: chiquitos pagan la mitad
  const [lanchaNinos, setLanchaNinos] = useState(0);
  const [printLancha, setPrintLancha] = useState(isLanchaAutoPrint);
  // Si el último cobro se anuló o ya se cerró la caja, no se reimprime
  const lastLancha = isOpen ? loadLastLanchaTicket() : null;
  const reprintable =
    lastLancha && dataService.getCashMovements().some((m) => m.id === lastLancha.id) ? lastLancha : null;

  const raftingNameId = useId();
  const dialogRef = useDialogA11y(isOpen, () => {
    // Escape cierra primero el cuadro del monto, después el panel
    if (activitySale) closeActivitySale();
    else if (choosingPaymentFor) setChoosingPaymentFor(null);
    else if (choosingTicketFor) setChoosingTicketFor(null);
    else setIsOpen(false);
  });
  const swipeStartXRef = useRef<number | null>(null);

  // Al cerrar el panel no dejar un menú abierto para la próxima
  useEffect(() => {
    if (isOpen) return;
    setChoosingPaymentFor(null);
    setChoosingTicketFor(null);
  }, [isOpen]);

  const totalToday =
    counters.bungee + counters.palestra + counters.aguaCaliente + counters.bolsaCelular;
  const totalRevenueToday =
    counters.bungee * prices.bungee +
    counters.palestra * prices.palestra +
    counters.aguaCaliente * prices.aguaCaliente +
    counters.bolsaCelular * prices.bolsaCelular +
    // Señas de lancha y rafting: también se cobran desde este panel
    (['Paseo en lancha', 'Rafting'] as const).reduce(
      (sum, label) => sum + dataService.getRecentActivitySales(label, Infinity).reduce((n, t) => n + t.amount, 0),
      0
    );

  const handleEdgePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    swipeStartXRef.current = e.clientX;
  };

  const handleEdgePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (swipeStartXRef.current === null) return;
    const deltaX = e.clientX - swipeStartXRef.current;
    if (deltaX < -24) {
      swipeStartXRef.current = null;
      setIsOpen(true);
    }
  };

  const handleDrawerPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    swipeStartXRef.current = e.clientX;
  };

  const handleDrawerPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (swipeStartXRef.current === null) return;
    const deltaX = e.clientX - swipeStartXRef.current;
    if (deltaX > 48) {
      swipeStartXRef.current = null;
      setIsOpen(false);
    }
  };

  const handlePointerReset = () => {
    swipeStartXRef.current = null;
  };

  function closeActivitySale() {
    setActivitySale(null);
    setActivityAmount('');
    setActivityAmountEdited(false);
    setActivityError(null);
    setActivityPayment('efectivo');
    setRaftingPax(1);
    setRaftingName('');
    setRaftingTraslado(null);
    setLanchaNinos(0);
  }

  const openActivitySale = (label: ActivityLabel) => {
    closeActivitySale();
    setChoosingPaymentFor(null);
    setChoosingTicketFor(null);
    setActivitySale(label);
  };

  const isRaftingSale = activitySale === 'Rafting';
  const isLanchaSale = activitySale === 'Paseo en lancha';
  // Lancha: la seña se completa sola ($25.000 adulto, $12.500 chiquito) hasta que se escribe otra
  const parsedActivityAmount =
    isLanchaSale && !activityAmountEdited
      ? lanchaSena(raftingPax, lanchaNinos)
      : Number(activityAmount.replace(/\D/g, '')) || 0;
  const raftingTotalAmount = isLanchaSale
    ? lanchaTotal(raftingPax, lanchaNinos)
    : raftingTraslado === null
      ? 0
      : raftingTotal(raftingPax, raftingTraslado);
  const raftingResta = Math.max(0, raftingTotalAmount - parsedActivityAmount);

  const handleSubmitActivitySale = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activitySale) return;
    const name = raftingName.trim();
    if (isRaftingSale && raftingTraslado === null) {
      setActivityError('Elegí si va con traslado o sin traslado.');
      return;
    }
    if (!name) {
      setActivityError('Escribí el nombre de uno de los pasajeros.');
      return;
    }
    if (parsedActivityAmount <= 0) {
      setActivityError('Escribí cuánto se pagó.');
      return;
    }
    const sale = dataService.addActivitySale(
      activitySale,
      parsedActivityAmount,
      activityPayment,
      isRaftingSale
        ? { pax: raftingPax, nombre: name, traslado: raftingTraslado === true }
        : { pax: raftingPax, ninos: lanchaNinos, nombre: name }
    );
    if (isLanchaSale && sale) {
      const ticket: LanchaTicket = {
        id: sale.id,
        nombre: name,
        adultos: raftingPax,
        ninos: lanchaNinos,
        total: raftingTotalAmount,
        sena: parsedActivityAmount,
        paymentMethod: PAYMENT_OPTIONS.find((o) => o.value === activityPayment)?.label ?? activityPayment,
        createdAt: sale.createdAt,
      };
      saveLastLanchaTicket(ticket);
      if (printLancha) printLanchaTicket(ticket);
    }
    soundService.playCashRegister();
    const kids = isLanchaSale && lanchaNinos ? ` + ${lanchaNinos} ${lanchaNinos === 1 ? 'niño' : 'niños'}` : '';
    const who = ` · ${name} (${raftingPax} pax${kids})`;
    uiFeedback.toast(
      `${activitySale}${who} ($${parsedActivityAmount.toLocaleString('es-AR')}) sumado a caja.`,
      'success'
    );
    closeActivitySale();
  };

  const togglePaymentMenu = (item: QuickItemKey) => {
    setChoosingTicketFor(null);
    setChoosingPaymentFor((cur) => (cur === item ? null : item));
  };

  const toggleTicketMenu = (item: QuickItemKey) => {
    setChoosingPaymentFor(null);
    // Ventas sin cobro (precio en $0): no hay lista para elegir, se resta la última
    if (dataService.getRecentTickets(item).length === 0) {
      dataService.adjustTicketCounter(item, -1);
      return;
    }
    setChoosingTicketFor((cur) => (cur === item ? null : item));
  };

  const toggleActivityMenu = (label: ActivityLabel) => {
    setChoosingPaymentFor(null);
    setChoosingTicketFor((cur) => (cur === label ? null : label));
  };

  const confirmCancel = async (name: string, ticket: RecentTicket, cancel: () => void) => {
    setChoosingTicketFor(null);
    if (!(await confirmCancelTicket(name, ticket))) return;
    cancel();
    uiFeedback.toast(`${name} anulado.`, 'info');
  };

  const renderTicketMenu = (item: QuickItemKey, placement: 'arriba' | 'abajo') =>
    choosingTicketFor === item && (
      <RecentTickets
        itemLabel={QUICK_ITEM_LABELS[item]}
        tickets={dataService.getRecentTickets(item)}
        placement={placement}
        onChoose={(ticket) =>
          void confirmCancel(`${QUICK_ITEM_LABELS[item]} ${ticket.numero}`, ticket, () =>
            dataService.cancelTicket(ticket.id)
          )
        }
        onClose={() => setChoosingTicketFor(null)}
      />
    );

  const handleChoosePayment = (item: QuickItemKey, method: PaymentMethod, startNumber: number | null = null) => {
    setChoosingPaymentFor(null);
    // Primer ticket del día: queda anotado el N° del talonario (de ahí sale inicio y último en el Excel)
    if (startNumber && (item === 'bungee' || item === 'palestra')) dataService.setTicketStartNumber(item, startNumber);
    dataService.adjustTicketCounter(item, 1, method);
    soundService.playCashRegister();
    const methodLabel = PAYMENT_OPTIONS.find((o) => o.value === method)?.label ?? method;
    uiFeedback.toast(
      `+1 ${QUICK_ITEM_LABELS[item]} ($${prices[item].toLocaleString('es-AR')}) en ${methodLabel.toLowerCase()}.`,
      'success'
    );
  };

  const renderPaymentMenu = (item: QuickItemKey, placement: 'arriba' | 'abajo') =>
    choosingPaymentFor === item && (
      <PaymentChoice
        itemLabel={QUICK_ITEM_LABELS[item]}
        placement={placement}
        askStartNumber={(item === 'bungee' || item === 'palestra') && !dataService.getTicketStartNumber(item)}
        onClose={() => setChoosingPaymentFor(null)}
        onChoose={(method, startNumber) => handleChoosePayment(item, method, startNumber)}
      />
    );

  return (
    <>
      {/* Right-Edge Pull Tab (Tap or Swipe Right-to-Left to open) */}
      {!isOpen && (
        <button
          type="button"
          onClick={() => setIsOpen(true)}
          onPointerDown={handleEdgePointerDown}
          onPointerMove={handleEdgePointerMove}
          onPointerUp={handlePointerReset}
          onPointerCancel={handlePointerReset}
          aria-label="Abrir menú rápido de ventas y tickets"
          style={{ touchAction: 'pan-y' }}
          // Celular/tablet: píldora abajo a la derecha, sobre la barra, para no tapar las tarjetas.
          // Escritorio: pestaña en el borde derecho.
          className="fixed z-30 bg-eco-dark text-white border border-black/15 hover:bg-eco-forestLight active:scale-95 transition-all flex items-center gap-1.5 right-3 bottom-[calc(84px+env(safe-area-inset-bottom))] min-h-[44px] px-3.5 rounded-full shadow-[0_6px_18px_rgb(0,0,0,0.22)] lg:right-0 lg:bottom-auto lg:top-1/2 lg:-translate-y-1/2 lg:flex-col lg:min-h-0 lg:py-3 lg:pl-2.5 lg:pr-2 lg:rounded-none lg:rounded-l-2xl lg:border-r-0"
        >
          <IconChevronLeft className="w-4 h-4 text-eco-accent hidden lg:block" />
          <IconTicket className="w-4 h-4 text-eco-accent" />
          <span className="text-xs font-black tracking-wider uppercase lg:[writing-mode:vertical-rl] lg:rotate-180">
            Tickets
          </span>
          {totalToday > 0 && (
            <span className="px-1.5 py-0.5 rounded-full bg-eco-accent text-eco-dark text-xs font-black tabular-nums leading-none">
              {totalToday}
            </span>
          )}
        </button>
      )}

      {/* Backdrop */}
      <div
        aria-hidden={!isOpen}
        onClick={() => setIsOpen(false)}
        className={`fixed inset-0 z-40 bg-black/40 backdrop-blur-sm transition-opacity duration-300 ${
          isOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
      />

      {/* Right-to-Left Slide-Over Drawer */}
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-hidden={!isOpen}
        onPointerDown={handleDrawerPointerDown}
        onPointerMove={handleDrawerPointerMove}
        onPointerUp={handlePointerReset}
        onPointerCancel={handlePointerReset}
        className={`fixed inset-y-0 right-0 z-50 w-full max-w-sm bg-eco-cream border-l border-black/[0.08] shadow-2xl flex flex-col text-eco-dark transform transition-transform duration-300 ease-out focus:outline-none ${
          isOpen ? 'translate-x-0 pointer-events-auto' : 'translate-x-full pointer-events-none'
        }`}
      >
        {/* Drawer Header */}
        <div className="px-4 py-3.5 border-b border-black/[0.06] bg-white/95 backdrop-blur-md flex items-center justify-between gap-2 pt-safe">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-10 h-10 rounded-full bg-eco-dark text-eco-accent flex items-center justify-center shrink-0">
              <IconTicket className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 id={titleId} className="text-base font-black tracking-tight text-eco-dark truncate">
                  Tickets
                </h2>
                <span className="px-2 py-0.5 rounded-full bg-eco-accent text-eco-dark text-xs font-black tabular-nums">
                  {totalToday}
                </span>
              </div>
              <p className="text-xs text-eco-creamMuted truncate">
                Vendido hoy: <strong className="text-[#166534] font-mono">${totalRevenueToday.toLocaleString('es-AR')}</strong>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                setIsOpen(false);
                onOpenPrices();
              }}
              aria-label="Cambiar precios"
              title="Cambiar precios"
              className="min-h-[44px] px-3 rounded-full bg-eco-surface hover:bg-[#EAE4D3] border border-black/[0.08] text-eco-dark text-xs font-extrabold flex items-center gap-1 active:scale-95 transition-all"
            >
              <IconPrice className="w-3.5 h-3.5" />
              <span>Precios</span>
            </button>

            <button
              type="button"
              aria-label="Cerrar panel de ventas y tickets"
              onClick={() => setIsOpen(false)}
              className="w-11 h-11 rounded-full bg-eco-surface hover:bg-[#EAE4D3] border border-black/[0.08] text-eco-dark flex items-center justify-center active:scale-95 transition-all"
            >
              <IconClose className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Drawer Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4 pb-safe">
          {/* QUICK DIRECT SALES (NOT RENTALS) */}
          <div className="space-y-2.5">
            <div className="px-1 flex items-center justify-between">
              <span className="text-xs font-black uppercase tracking-wider text-eco-creamMuted">
                Ventas Rápidas (No Alquiler)
              </span>
              <span className="text-xs font-semibold text-[#166534]">Directo a Caja</span>
            </div>

            {/* Agua Caliente +1 ($2.000) */}
            <div className="rounded-[24px] bg-white border border-black/[0.08] p-3.5 shadow-[0_8px_24px_rgb(0,0,0,0.04)] space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-2xl bg-eco-accentSoft text-[#A3005F] flex items-center justify-center shrink-0">
                    <Flame className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-sm font-black text-eco-dark leading-tight">Agua Caliente</h3>
                    <p className="text-xs text-eco-creamMuted">
                      ${prices.aguaCaliente.toLocaleString('es-AR')} c/u · Hoy: <strong>{counters.aguaCaliente}</strong>{' '}
                      <span className="text-[#166534] font-mono font-bold">
                        (${(counters.aguaCaliente * prices.aguaCaliente).toLocaleString('es-AR')})
                      </span>
                    </p>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <div className="relative">
                  <button
                    type="button"
                    disabled={counters.aguaCaliente === 0}
                    onClick={() => toggleTicketMenu('aguaCaliente')}
                    aria-expanded={choosingTicketFor === 'aguaCaliente'}
                    aria-label="Anular una venta de Agua Caliente"
                    className="min-w-[48px] min-h-[46px] rounded-2xl bg-eco-surface hover:bg-[#EAE4D3] border border-black/[0.08] text-eco-dark font-black text-sm active:scale-95 transition-all flex items-center justify-center gap-1 disabled:opacity-35 disabled:pointer-events-none"
                  >
                    <IconMinus className="w-3.5 h-3.5" />
                    <span>1</span>
                  </button>
                  {renderTicketMenu('aguaCaliente', 'abajo')}
                </div>
                <div className="relative flex-1">
                  <button
                    type="button"
                    onClick={() => togglePaymentMenu('aguaCaliente')}
                    aria-expanded={choosingPaymentFor === 'aguaCaliente'}
                    className="w-full min-h-[46px] px-4 rounded-2xl bg-eco-accent hover:bg-eco-accentHover border border-black/[0.1] text-eco-dark font-black text-sm shadow-sm active:scale-95 transition-all flex items-center justify-center gap-1.5"
                  >
                    <span>Agua Caliente +1</span>
                    <span className="text-xs font-mono opacity-80">(${prices.aguaCaliente.toLocaleString('es-AR')})</span>
                  </button>
                  {renderPaymentMenu('aguaCaliente', 'abajo')}
                </div>
              </div>
            </div>

            {/* Funda ($10.000 - Venta no alquiler) */}
            <div className="rounded-[24px] bg-white border border-black/[0.08] p-3.5 shadow-[0_8px_24px_rgb(0,0,0,0.04)] space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-2xl bg-[#E0F2FE] text-[#0284C7] flex items-center justify-center shrink-0">
                    <Smartphone className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <h3 className="text-sm font-black text-eco-dark leading-tight">Funda</h3>
                      <span className="px-1.5 py-0.5 rounded-full bg-eco-surface text-xs font-bold uppercase text-eco-creamDark">
                        Venta
                      </span>
                    </div>
                    <p className="text-xs text-eco-creamMuted">
                      ${prices.bolsaCelular.toLocaleString('es-AR')} c/u · Hoy: <strong>{counters.bolsaCelular}</strong>{' '}
                      <span className="text-[#166534] font-mono font-bold">
                        (${(counters.bolsaCelular * prices.bolsaCelular).toLocaleString('es-AR')})
                      </span>
                    </p>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <div className="relative">
                  <button
                    type="button"
                    disabled={counters.bolsaCelular === 0}
                    onClick={() => toggleTicketMenu('bolsaCelular')}
                    aria-expanded={choosingTicketFor === 'bolsaCelular'}
                    aria-label="Anular una venta de Funda"
                    className="min-w-[48px] min-h-[46px] rounded-2xl bg-eco-surface hover:bg-[#EAE4D3] border border-black/[0.08] text-eco-dark font-black text-sm active:scale-95 transition-all flex items-center justify-center gap-1 disabled:opacity-35 disabled:pointer-events-none"
                  >
                    <IconMinus className="w-3.5 h-3.5" />
                    <span>1</span>
                  </button>
                  {renderTicketMenu('bolsaCelular', 'abajo')}
                </div>
                <div className="relative flex-1">
                  <button
                    type="button"
                    onClick={() => togglePaymentMenu('bolsaCelular')}
                    aria-expanded={choosingPaymentFor === 'bolsaCelular'}
                    className="w-full min-h-[46px] px-4 rounded-2xl bg-eco-dark hover:bg-eco-forestLight text-white font-black text-sm shadow-sm active:scale-95 transition-all flex items-center justify-center gap-1.5"
                  >
                    <IconPlus className="w-4 h-4 text-eco-accent" />
                    <span>Vender Funda (${prices.bolsaCelular.toLocaleString('es-AR')})</span>
                  </button>
                  {renderPaymentMenu('bolsaCelular', 'abajo')}
                </div>
              </div>
            </div>
          </div>

          {/* ACTIVIDADES CON MONTO LIBRE */}
          <div className="space-y-2.5">
            <div className="px-1 flex items-center justify-between">
              <span className="text-xs font-black uppercase tracking-wider text-eco-creamMuted">
                Actividades
              </span>
              <span className="text-xs font-semibold text-[#166534]">Ponés cuánto se pagó</span>
            </div>
            <div className="space-y-2">
              {(
                [
                  { label: 'Paseo en lancha', Icon: Sailboat },
                  { label: 'Rafting', Icon: Waves },
                ] as const
              ).map(({ label, Icon }) => {
                const recentSales = dataService.getRecentActivitySales(label);
                return (
                  <div key={label} className="flex items-center gap-2">
                    <div className="relative">
                      <button
                        type="button"
                        disabled={recentSales.length === 0}
                        onClick={() => toggleActivityMenu(label)}
                        aria-expanded={choosingTicketFor === label}
                        aria-label={`Anular un cobro de ${label}`}
                        className="min-w-[48px] min-h-[56px] rounded-2xl bg-eco-surface hover:bg-[#EAE4D3] border border-black/[0.08] text-eco-dark font-black text-sm active:scale-95 transition-all flex items-center justify-center gap-1 disabled:opacity-35 disabled:pointer-events-none"
                      >
                        <IconMinus className="w-3.5 h-3.5" />
                        <span>1</span>
                      </button>
                      {choosingTicketFor === label && (
                        <RecentTickets
                          itemLabel={label}
                          tickets={recentSales}
                          placement="abajo"
                          onChoose={(ticket) =>
                            void confirmCancel(`${label} de ${ticket.numero}`, ticket, () =>
                              void dataService.deleteCashMovement(ticket.id)
                            )
                          }
                          onClose={() => setChoosingTicketFor(null)}
                        />
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => openActivitySale(label)}
                      className="flex-1 min-h-[56px] px-3 rounded-2xl bg-white hover:bg-eco-surface border border-black/[0.08] shadow-[0_8px_24px_rgb(0,0,0,0.04)] text-eco-dark flex items-center gap-2.5 text-left active:scale-[0.98] transition-all"
                    >
                      <span className="w-8 h-8 rounded-xl bg-eco-dark text-eco-accent flex items-center justify-center shrink-0">
                        <Icon className="w-4 h-4" aria-hidden="true" />
                      </span>
                      <span className="text-sm font-black leading-tight">{label}</span>
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {reprintable && (
            <button
              type="button"
              onClick={() => printLanchaTicket(reprintable)}
              className="w-full min-h-[44px] px-4 rounded-2xl bg-white hover:bg-eco-surface border border-black/[0.08] text-eco-dark text-sm font-bold flex items-center justify-center gap-2"
            >
              <Printer className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span className="truncate">Reimprimir ticket de lancha · {reprintable.nombre}</span>
            </button>
          )}

          {/* TICKETS DE PARQUE: el bungee solo suma a la caja; la palestra lleva reloj de 10 min */}
          <div className="space-y-3 pt-1">
            <div className="px-1">
              <span className="text-xs font-black uppercase tracking-wider text-eco-creamMuted">
                Tickets de Parque
              </span>
            </div>

            <TicketCounterCard
              title="Bungee"
              subtitle="Se suma directo a la caja del día"
              count={counters.bungee}
              price={prices.bungee}
              onIncrement={() => togglePaymentMenu('bungee')}
              onDecrement={() => toggleTicketMenu('bungee')}
              isChoosingTicket={choosingTicketFor === 'bungee'}
              recentTickets={renderTicketMenu('bungee', 'arriba')}
              isChoosingPayment={choosingPaymentFor === 'bungee'}
            >
              {renderPaymentMenu('bungee', 'arriba')}
            </TicketCounterCard>

            <TicketStartInput
              type="bungee"
              label="Primer ticket de bungee"
              count={counters.bungee + (counters.anulados?.bungee ?? 0)}
              updatedAt={counters.updatedAt}
            />

            <TicketCounterCard
              title="Palestra"
              subtitle="Reloj de 10 min y se suma a la caja"
              count={counters.palestra}
              price={prices.palestra}
              onIncrement={() => togglePaymentMenu('palestra')}
              onDecrement={() => toggleTicketMenu('palestra')}
              isChoosingTicket={choosingTicketFor === 'palestra'}
              recentTickets={renderTicketMenu('palestra', 'arriba')}
              isChoosingPayment={choosingPaymentFor === 'palestra'}
            >
              {renderPaymentMenu('palestra', 'arriba')}
            </TicketCounterCard>

            <TicketStartInput
              type="palestra"
              label="Primer ticket de palestra"
              count={counters.palestra + (counters.anulados?.palestra ?? 0)}
              updatedAt={counters.updatedAt}
            />
          </div>
        </div>

        {/* Cuadro para el monto de la actividad (dentro del panel) */}
        {activitySale && (
          <div
            className="absolute inset-0 z-10 flex items-end sm:items-center justify-center p-3 bg-black/35 backdrop-blur-sm animate-in fade-in duration-150"
          >
            <form
              role="dialog"
              aria-modal="true"
              aria-labelledby={activityTitleId}
              onSubmit={handleSubmitActivitySale}
              className="w-full rounded-[24px] bg-white border border-black/[0.08] shadow-2xl p-4 space-y-3.5 mb-[env(safe-area-inset-bottom)]"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-9 h-9 rounded-xl bg-eco-dark text-eco-accent flex items-center justify-center shrink-0">
                    {activitySale === 'Rafting' ? (
                      <Waves className="w-4 h-4" aria-hidden="true" />
                    ) : (
                      <Sailboat className="w-4 h-4" aria-hidden="true" />
                    )}
                  </span>
                  <h3 id={activityTitleId} className="text-base font-black tracking-tight truncate">
                    {activitySale}
                  </h3>
                </div>
                <button
                  type="button"
                  aria-label="Cerrar"
                  onClick={closeActivitySale}
                  className="w-11 h-11 rounded-full bg-eco-surface hover:bg-[#EAE4D3] text-eco-dark flex items-center justify-center shrink-0"
                >
                  <IconClose className="w-4 h-4" />
                </button>
              </div>

              {isRaftingSale && (
                <div className="space-y-1.5">
                  <span id={`${raftingNameId}-traslado`} className="block text-sm font-bold">
                    ¿Con traslado?
                  </span>
                  <div
                    role="radiogroup"
                    aria-labelledby={`${raftingNameId}-traslado`}
                    className="grid grid-cols-2 gap-2"
                  >
                    {[
                      { value: true, label: 'Con traslado', price: RAFTING_PRICE_CON_TRASLADO },
                      { value: false, label: 'Sin traslado', price: RAFTING_PRICE_SIN_TRASLADO },
                    ].map((opt) => {
                      const selected = raftingTraslado === opt.value;
                      return (
                        <button
                          key={opt.label}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          onClick={() => {
                            setRaftingTraslado(opt.value);
                            setActivityError(null);
                          }}
                          className={`min-h-[52px] px-3 py-2 rounded-xl border-2 text-left transition-colors ${
                            selected
                              ? 'bg-eco-dark border-eco-dark text-white'
                              : 'bg-white border-black/[0.1] text-eco-dark hover:border-black/[0.25]'
                          }`}
                        >
                          <span className="block text-sm font-black leading-tight">{opt.label}</span>
                          <span className={`block text-xs font-mono ${selected ? 'text-eco-accent' : 'text-eco-creamDark'}`}>
                            ${opt.price.toLocaleString('es-AR')} c/u
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {activitySale && (
                <div className="grid grid-cols-[auto_1fr] gap-3 items-end">
                  <div className="space-y-1.5">
                    <span id={`${raftingNameId}-pax`} className="block text-sm font-bold">
                      {isLanchaSale ? 'Adultos' : 'Pasajeros'}
                    </span>
                    <div
                      role="group"
                      aria-labelledby={`${raftingNameId}-pax`}
                      className="flex items-center rounded-xl border-2 border-black/[0.1] bg-white"
                    >
                      <button
                        type="button"
                        aria-label={isLanchaSale ? 'Un adulto menos' : 'Un pasajero menos'}
                        disabled={raftingPax <= 1}
                        onClick={() => setRaftingPax((p) => Math.max(1, p - 1))}
                        className="w-11 h-[50px] flex items-center justify-center text-eco-dark disabled:opacity-30"
                      >
                        <IconMinus className="w-4 h-4" />
                      </button>
                      <span className="w-8 text-center text-xl font-extrabold font-mono tabular-nums" aria-live="polite">
                        {raftingPax}
                      </span>
                      <button
                        type="button"
                        aria-label={isLanchaSale ? 'Un adulto más' : 'Un pasajero más'}
                        onClick={() => setRaftingPax((p) => Math.min(30, p + 1))}
                        className="w-11 h-[50px] flex items-center justify-center text-eco-dark"
                      >
                        <IconPlus className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                  <div className="space-y-1.5 min-w-0">
                    <label htmlFor={raftingNameId} className="block text-sm font-bold">
                      Nombre de un pasajero
                    </label>
                    <input
                      id={raftingNameId}
                      type="text"
                      autoComplete="off"
                      autoCapitalize="words"
                      autoFocus
                      placeholder="Ej: Florencia"
                      value={raftingName}
                      onChange={(e) => {
                        setRaftingName(e.target.value);
                        setActivityError(null);
                      }}
                      className="w-full px-3.5 py-3 rounded-xl bg-white border-2 border-black/[0.1] focus:border-eco-dark text-base font-bold placeholder:text-eco-creamMuted placeholder:font-medium focus:outline-none"
                    />
                  </div>
                </div>
              )}

              {isLanchaSale && (
                <div className="flex items-center justify-between gap-3">
                  <span id={`${raftingNameId}-ninos`} className="text-sm font-bold leading-tight">
                    Chiquitos
                    <span className="block text-xs font-medium text-eco-creamDark">
                      ${LANCHA_PRICE_NINO.toLocaleString('es-AR')} c/u · seña ${LANCHA_SENA_NINO.toLocaleString('es-AR')}
                    </span>
                  </span>
                  <div
                    role="group"
                    aria-labelledby={`${raftingNameId}-ninos`}
                    className="flex items-center rounded-xl border-2 border-black/[0.1] bg-white shrink-0"
                  >
                    <button
                      type="button"
                      aria-label="Un chiquito menos"
                      disabled={lanchaNinos <= 0}
                      onClick={() => setLanchaNinos((n) => Math.max(0, n - 1))}
                      className="w-11 h-[46px] flex items-center justify-center text-eco-dark disabled:opacity-30"
                    >
                      <IconMinus className="w-4 h-4" />
                    </button>
                    <span className="w-8 text-center text-xl font-extrabold font-mono tabular-nums" aria-live="polite">
                      {lanchaNinos}
                    </span>
                    <button
                      type="button"
                      aria-label="Un chiquito más"
                      onClick={() => setLanchaNinos((n) => Math.min(30, n + 1))}
                      className="w-11 h-[46px] flex items-center justify-center text-eco-dark"
                    >
                      <IconPlus className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}

              <div className="space-y-1.5">
                <label htmlFor={activityAmountId} className="block text-sm font-bold">
                  ¿Cuánto te dejaron de seña?
                </label>
                <div className="relative">
                  <span className="absolute left-4 top-1/2 -translate-y-1/2 text-lg font-extrabold text-eco-creamDark">
                    $
                  </span>
                  <input
                    id={activityAmountId}
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    placeholder="0"
                    value={parsedActivityAmount ? parsedActivityAmount.toLocaleString('es-AR') : ''}
                    onChange={(e) => {
                      setActivityAmount(e.target.value);
                      setActivityAmountEdited(true);
                      setActivityError(null);
                    }}
                    className="w-full pl-9 pr-4 py-3.5 rounded-xl bg-white border-2 border-black/[0.1] focus:border-eco-dark text-xl font-extrabold font-mono tabular-nums placeholder:text-eco-creamMuted focus:outline-none"
                  />
                </div>
                <div role="radiogroup" aria-label="Cómo pagó la seña" className="grid grid-cols-3 gap-1.5 pt-1">
                  {PAYMENT_OPTIONS.map((opt) => {
                    const selected = activityPayment === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => setActivityPayment(opt.value)}
                        className={`min-h-[44px] px-1 rounded-xl border-2 text-xs font-bold transition-colors ${
                          selected
                            ? 'bg-eco-dark border-eco-dark text-white'
                            : 'bg-white border-black/[0.1] text-eco-dark hover:border-black/[0.25]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
                {(isLanchaSale || raftingTraslado !== null) && (
                  <dl className="mt-2 grid grid-cols-3 gap-1.5 text-center">
                    <div className="rounded-xl bg-eco-surface px-2 py-2">
                      <dt className="text-xs text-eco-creamDark">Total</dt>
                      <dd className="text-sm font-extrabold font-mono tabular-nums">
                        ${raftingTotalAmount.toLocaleString('es-AR')}
                      </dd>
                    </div>
                    <div className="rounded-xl bg-eco-surface px-2 py-2">
                      <dt className="text-xs text-eco-creamDark">Seña</dt>
                      <dd className="text-sm font-extrabold font-mono tabular-nums">
                        ${parsedActivityAmount.toLocaleString('es-AR')}
                      </dd>
                    </div>
                    <div className="rounded-xl bg-eco-accent/30 px-2 py-2">
                      <dt className="text-xs text-eco-creamDark">Resta</dt>
                      <dd className="text-sm font-extrabold font-mono tabular-nums">
                        ${raftingResta.toLocaleString('es-AR')}
                      </dd>
                    </div>
                  </dl>
                )}
              </div>

              {isLanchaSale && (
                <label className="flex items-center gap-3 min-h-[44px] px-1 text-sm font-bold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={printLancha}
                    onChange={(e) => {
                      setPrintLancha(e.target.checked);
                      setLanchaAutoPrint(e.target.checked);
                    }}
                    className="w-5 h-5 accent-[#1C1C1C] shrink-0"
                  />
                  <span className="leading-tight">
                    Imprimir ticket para el cliente
                    <span className="block text-xs font-medium text-eco-creamDark">Con lo que le resta pagar en la lancha</span>
                  </span>
                </label>
              )}

              {activityError && (
                <p
                  role="alert"
                  className="p-2.5 rounded-xl bg-[#FEE2E2] border border-[#FCA5A5] text-[#991B1B] text-sm font-bold"
                >
                  {activityError}
                </p>
              )}

              <button
                type="submit"
                className="w-full min-h-[52px] px-4 rounded-2xl bg-eco-dark hover:bg-eco-forestLight text-white font-black text-sm shadow-md flex items-center justify-center gap-1.5 active:scale-[0.99] transition-all"
              >
                <IconPlus className="w-4 h-4 text-eco-accent" />
                <span>
                  Sumar a caja{parsedActivityAmount ? ` ($${parsedActivityAmount.toLocaleString('es-AR')})` : ''}
                </span>
              </button>
            </form>
          </div>
        )}
      </div>
    </>
  );
};
