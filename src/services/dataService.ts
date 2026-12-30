import { Category, Unit, Rental, CashMovement, CashShiftSummary, RentalCategoryBreakdownItem, UnitStatus, DailyClosing, Reservation, PaymentMethod, DailyTicketCounters, TicketPrices, QuickItemKey } from '../types';
import { getSupabase, isSupabaseConfigured } from './supabaseClient';
import { withPause, withoutPause } from './rentalPause';
import { googleSheetsService, inferSheetNameFromText, resolveSheetTarget } from './googleSheetsService';
import {
  STORAGE_KEY_CATEGORIES,
  STORAGE_KEY_UNITS,
  STORAGE_KEY_RENTALS,
  STORAGE_KEY_CASH,
  STORAGE_KEY_CLOSINGS,
  STORAGE_KEY_RESERVATIONS,
  STORAGE_KEY_DELETED_CASH,
  STORAGE_KEY_PENDING_CASH,
  STORAGE_KEY_LAST_CLOSING_AT,
  STORAGE_KEY_TICKET_COUNTERS,
  STORAGE_KEY_TICKET_PRICES,
  DEFAULT_TICKET_PRICES,
  INITIAL_CATEGORIES,
  INITIAL_UNITS,
  INITIAL_RENTALS,
} from './seedData';

/** Número del primer ticket físico del día de bungee y palestra (se borra al cerrar caja) */
export type ParkTicketType = 'bungee' | 'palestra';
// Reservas compartidas entre dispositivos: cada reserva es una fila de app_settings
// con clave 'reserva:<id>' y el JSON de la reserva como valor.
const RESERVA_PREFIX = 'reserva:';
const STORAGE_KEY_PENDING_RESERVATIONS = 'rentflow_data_pending_reservation_ids';
const STORAGE_KEY_RESERVATIONS_MIGRATED = 'rentflow_data_reservations_en_nube';
// Precios compartidos entre dispositivos: una fila de app_settings con clave 'precios'
// (tarifas de cada categoría + precios de bungee, palestra, agua caliente y fundas).
const PRECIOS_KEY = 'precios';
const STORAGE_KEY_PENDING_PRICES = 'rentflow_data_precios_pendientes';

const PRICE_FIELDS = [
  'defaultRate30m',
  'defaultRate60m',
  'cashRate30m',
  'cashRate60m',
  'digitalRate30m',
  'digitalRate60m',
  'penaltyRate10Min',
  'penaltyRatePerMin',
] as const;
type PriceField = (typeof PRICE_FIELDS)[number];
type CategoryPrices = Partial<Record<PriceField, number>>;
interface SharedPrices {
  categorias: Record<string, CategoryPrices>;
  tickets: TicketPrices;
  updatedAt: string;
}

// Numeración de tickets del día compartida entre dispositivos. Cuántos se vendieron sale de los
// cobros de la caja (ya compartida); acá va lo que la caja no sabe, una fila de app_settings por dato:
// 'ticket:inicio:<tipo>' (primer número del talonario) y 'ticket:anulado:<id>' (número gastado).
const TICKET_PREFIX = 'ticket:';
const STORAGE_KEY_TICKET_DAY = 'rentflow_data_ticket_day';
const STORAGE_KEY_PENDING_TICKET_DAY = 'rentflow_data_pending_ticket_day';
/** `at` decide: gana lo más nuevo, y lo anterior al último cierre de caja no cuenta */
interface TicketDayEntry {
  tipo: QuickItemKey;
  /** Solo en 'inicio': el número, o null si se borró */
  numero?: number | null;
  at: string;
}

/** Claves viejas, cuando el número inicial quedaba solo en el aparato */
const LEGACY_TICKET_START: Record<ParkTicketType, string> = {
  bungee: 'rentflow_bungee_start_v1',
  palestra: 'rentflow_palestra_start_v1',
};

/** Precio del rafting por persona */
export const RAFTING_PRICE_CON_TRASLADO = 120000;
export const RAFTING_PRICE_SIN_TRASLADO = 85000;

/** Precio del paseo en lancha por persona */
export const LANCHA_PRICE = 65000;
/** Seña del paseo en lancha por persona (el resto se le paga al de la lancha) */
export const LANCHA_SENA = 25000;
/** Chiquitos: pagan la mitad (paseo $32.500, seña $12.500) */
export const LANCHA_PRICE_NINO = 32500;
export const LANCHA_SENA_NINO = 12500;

export function lanchaTotal(adultos: number, ninos = 0): number {
  return Math.max(0, Math.round(adultos)) * LANCHA_PRICE + Math.max(0, Math.round(ninos)) * LANCHA_PRICE_NINO;
}

export function lanchaSena(adultos: number, ninos = 0): number {
  return Math.max(0, Math.round(adultos)) * LANCHA_SENA + Math.max(0, Math.round(ninos)) * LANCHA_SENA_NINO;
}

export function raftingTotal(pax: number, traslado: boolean): number {
  return Math.max(0, Math.round(pax)) * (traslado ? RAFTING_PRICE_CON_TRASLADO : RAFTING_PRICE_SIN_TRASLADO);
}

/** Ticket o venta rápida de hoy, para elegir cuál anular */
export interface RecentTicket {
  /** Id del cobro en la caja; en los vehículos, el del alquiler */
  id: string;
  numero: string;
  createdAt: string;
  paymentMethod: PaymentMethod;
  amount: number;
  /** Solo en lo que tiene turno o reloj */
  estado?: 'espera' | 'curso' | 'terminado';
}

const CATALOG_ORDER = new Map(INITIAL_CATEGORIES.map((c, i) => [c.id, i]));

const QUICK_ITEM_CATEGORIES: Record<QuickItemKey, string[]> = {
  bungee: ['Bungee'],
  palestra: ['Palestra'],
  aguaCaliente: ['Agua Caliente'],
  bolsaCelular: ['Funda', 'Bolsa para Celular'],
};

/** "Ticket Bungee #4 ($15.000)" -> 4 */
function ticketNumberOf(movement: CashMovement): number | null {
  const match = movement.description.match(/#(\d+)/);
  return match ? Number(match[1]) : null;
}

class DataService {
  private listeners: Set<() => void> = new Set();
  private broadcastChannel: BroadcastChannel | null = null;
  private realtimeChannel: any = null;
  private isSyncing = false;
  private isClosingCash = false;
  private lastSyncTime: Date | null = null;
  private pollIntervalId: any = null;

  constructor() {
    this.ensureInitialized();
    this.migrateLegacyTicketDay();
    this.initBroadcastChannel();
    this.setupWindowListeners();
    this.initRealtimeSync();
  }

  private ensureInitialized() {
    const DATA_VERSION = 'v5_eco_tarifas_oficiales_2026';
    const currentVersion = localStorage.getItem('rentflow_data_version');

    if (currentVersion !== DATA_VERSION) {
      // Overwrite categories with official default rates
      localStorage.setItem(STORAGE_KEY_CATEGORIES, JSON.stringify(INITIAL_CATEGORIES));

      // Reset all units to 'disponible' and unlinked
      const existingUnitsStr = localStorage.getItem(STORAGE_KEY_UNITS);
      let unitsToStore = INITIAL_UNITS;
      if (existingUnitsStr) {
        try {
          const parsed = JSON.parse(existingUnitsStr) as Unit[];
          unitsToStore = parsed.map((u) => ({
            ...u,
            status: 'disponible' as UnitStatus,
            currentRentalId: null,
          }));
        } catch {
          unitsToStore = INITIAL_UNITS;
        }
      }
      localStorage.setItem(STORAGE_KEY_UNITS, JSON.stringify(unitsToStore));

      // Clean rentals and cash completely for ready-to-use production
      localStorage.setItem(STORAGE_KEY_RENTALS, JSON.stringify([]));
      localStorage.setItem(STORAGE_KEY_CASH, JSON.stringify([]));
      if (!localStorage.getItem(STORAGE_KEY_CLOSINGS)) {
        localStorage.setItem(STORAGE_KEY_CLOSINGS, JSON.stringify([]));
      }
      localStorage.setItem('rentflow_data_version', DATA_VERSION);
    } else {
      if (!localStorage.getItem(STORAGE_KEY_CATEGORIES)) {
        localStorage.setItem(STORAGE_KEY_CATEGORIES, JSON.stringify(INITIAL_CATEGORIES));
      } else if (!localStorage.getItem('rentflow_rates_v3')) {
        try {
          const raw = localStorage.getItem(STORAGE_KEY_CATEGORIES);
          const cats: Category[] = raw ? JSON.parse(raw) : [];
          const updated = cats.map((c) => {
            if (c.id === 'c-carritos-simples' || c.slug === 'carritos-simples') {
              return { ...c, defaultRate30m: 20000, cashRate30m: 20000, digitalRate30m: 22000 };
            }
            if (c.id === 'c-kayaks-simples' || c.slug === 'kayaks-simples') {
              return { ...c, defaultRate60m: 25000, cashRate60m: 25000, digitalRate60m: 25000 };
            }
            if (c.id === 'c-kayaks-dobles' || c.slug === 'kayaks-dobles') {
              return { ...c, defaultRate60m: 45000, cashRate60m: 45000, digitalRate60m: 45000 };
            }
            return c;
          });
          localStorage.setItem(STORAGE_KEY_CATEGORIES, JSON.stringify(updated));
          localStorage.setItem('rentflow_rates_v3', '1');
        } catch {}
      }
      if (!localStorage.getItem(STORAGE_KEY_UNITS)) {
        localStorage.setItem(STORAGE_KEY_UNITS, JSON.stringify(INITIAL_UNITS));
      }
      if (!localStorage.getItem(STORAGE_KEY_RENTALS)) {
        localStorage.setItem(STORAGE_KEY_RENTALS, JSON.stringify([]));
      }
      if (!localStorage.getItem(STORAGE_KEY_CASH)) {
        localStorage.setItem(STORAGE_KEY_CASH, JSON.stringify([]));
      }
      if (!localStorage.getItem(STORAGE_KEY_CLOSINGS)) {
        localStorage.setItem(STORAGE_KEY_CLOSINGS, JSON.stringify([]));
      }
    }

    this.ensureDefaultCatalogPresent();
  }

  /**
   * Ensures newly added official categories (SUP, Sombrilla, Reposera) and their stock units
   * exist alongside existing data without wiping active rentals or history, and ensures
   * pricingMode / requiresDni metadata are populated on existing categories.
   */
  private ensureDefaultCatalogPresent(pushMissingToCloud = false): void {
    try {
      const rawCats = localStorage.getItem(STORAGE_KEY_CATEGORIES);
      const cats: Category[] = rawCats ? JSON.parse(rawCats) : [];
      const catIdMap = new Map(INITIAL_CATEGORIES.map((c) => [c.id, c]));
      const existingCatIds = new Set(cats.map((c) => c.id));
      let catsChanged = false;
      const newCatsToPush: Category[] = [];

      const mergedCats = cats.map((c) => {
        const ref = catIdMap.get(c.id);
        if (!ref) return c;
        const needsPricingMode = ref.pricingMode && c.pricingMode !== ref.pricingMode;
        const needsDni = ref.requiresDni !== undefined && c.requiresDni !== ref.requiresDni;
        if (needsPricingMode || needsDni) {
          catsChanged = true;
          return {
            ...c,
            pricingMode: ref.pricingMode ?? c.pricingMode,
            requiresDni: ref.requiresDni ?? c.requiresDni,
          };
        }
        return c;
      });

      INITIAL_CATEGORIES.forEach((defaultCat) => {
        if (!existingCatIds.has(defaultCat.id)) {
          mergedCats.push(defaultCat);
          newCatsToPush.push(defaultCat);
          catsChanged = true;
        }
      });

      if (catsChanged) {
        localStorage.setItem(STORAGE_KEY_CATEGORIES, JSON.stringify(mergedCats));
      }

      // Add missing stock units ONLY for newly introduced catalog categories (SUP, Sombrilla, Reposera)
      const newCategoryIds = new Set(['c-kayaks-triples', 'c-sup', 'c-sombrilla', 'c-reposera', 'c-remo', 'c-chaleco']);
      const rawUnits = localStorage.getItem(STORAGE_KEY_UNITS);
      const units: Unit[] = rawUnits ? JSON.parse(rawUnits) : [];
      const existingUnitIds = new Set(units.map((u) => u.id));
      const existingCategoryHasUnits = new Set(units.map((u) => u.categoryId));
      const newUnitsToPush: Unit[] = [];
      let unitsChanged = false;

      INITIAL_UNITS.forEach((defaultUnit) => {
        if (
          newCategoryIds.has(defaultUnit.categoryId) &&
          !existingUnitIds.has(defaultUnit.id) &&
          !existingCategoryHasUnits.has(defaultUnit.categoryId)
        ) {
          units.push(defaultUnit);
          newUnitsToPush.push(defaultUnit);
          unitsChanged = true;
        }
      });

      if (unitsChanged) {
        localStorage.setItem(STORAGE_KEY_UNITS, JSON.stringify(units));
      }

      if (pushMissingToCloud && (newCatsToPush.length > 0 || newUnitsToPush.length > 0)) {
        const supabase = getSupabase();
        if (supabase) {
          void (async () => {
            try {
              for (const cat of newCatsToPush) {
                await supabase.from('categories').upsert({
                  id: cat.id,
                  name: cat.name,
                  slug: cat.slug,
                  icon: cat.icon,
                  color: cat.color,
                  default_rate_30m: cat.defaultRate30m,
                  default_rate_60m: cat.defaultRate60m,
                  penalty_rate_10min: cat.penaltyRate10Min,
                  penalty_rate_per_min: cat.penaltyRatePerMin ?? 0,
                  is_active: cat.isActive,
                });
              }
              for (const unit of newUnitsToPush) {
                await this.pushUnitToSupabase(unit);
              }
            } catch (e) {
              console.warn('Supabase catalog merge sync warning:', e);
            }
          })();
        }
      }
    } catch {
      // ignore migration errors
    }
  }

  // Cross-Tab Instant Sync (Same Device / Browser)
  private initBroadcastChannel() {
    if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
      try {
        this.broadcastChannel = new BroadcastChannel('rentflow_multi_tab_sync');
        this.broadcastChannel.onmessage = (event) => {
          if (event.data?.type === 'SYNC_NOTIFICATION') {
            this.notify(true);
          }
        };
      } catch (e) {
        console.warn('BroadcastChannel not initialized:', e);
      }
    }
  }

  private postLocalBroadcast() {
    try {
      this.broadcastChannel?.postMessage({ type: 'SYNC_NOTIFICATION', timestamp: Date.now() });
    } catch {}
  }

  // Window Focus, Visibility & Fallback Polling Listeners
  private setupWindowListeners() {
    if (typeof window === 'undefined') return;

    window.addEventListener('storage', (e) => {
      if (e.key && e.key.startsWith('rentflow_data_')) {
        this.notify(true);
      }
    });

    window.addEventListener('focus', () => {
      this.syncFromSupabase();
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        this.syncFromSupabase();
      }
    });

    // Auto-poll every 10 seconds to keep devices 100% in sync even if sockets reconnect
    if (this.pollIntervalId) clearInterval(this.pollIntervalId);
    this.pollIntervalId = setInterval(() => {
      if (isSupabaseConfigured()) {
        this.syncFromSupabase(true);
      }
    }, 10000);
  }

  // Supabase Multi-Device Realtime Subscriptions
  public initRealtimeSync(): void {
    const supabase = getSupabase();
    if (!supabase) return;

    if (this.realtimeChannel) {
      try {
        supabase.removeChannel(this.realtimeChannel);
      } catch {}
      this.realtimeChannel = null;
    }

    try {
      this.realtimeChannel = supabase
        .channel('rentflow_realtime_stream')
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'units' },
          () => {
            this.syncFromSupabase();
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'rentals' },
          () => {
            this.syncFromSupabase();
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'cash_movements' },
          () => {
            this.syncFromSupabase();
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'daily_closings' },
          () => {
            this.syncFromSupabase();
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'categories' },
          () => {
            this.syncFromSupabase();
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'app_settings' },
          (payload: any) => {
            const key = payload?.new?.key || payload?.old?.key || '';
            if (
              !key ||
              key === PRECIOS_KEY ||
              String(key).startsWith(RESERVA_PREFIX) ||
              String(key).startsWith(TICKET_PREFIX)
            ) {
              this.syncFromSupabase();
            }
          }
        )
        .subscribe((status) => {
          if (status === 'SUBSCRIBED') {
            console.log('Rentflow Realtime: Conexión multi-dispositivo activa.');
          }
        });

      // Immediate background fetch from Supabase
      this.syncFromSupabase();
    } catch (e) {
      console.warn('Realtime subscription error:', e);
    }
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify(skipBroadcast = false) {
    if (!skipBroadcast) {
      this.postLocalBroadcast();
    }
    this.listeners.forEach((fn) => {
      try { fn(); } catch (e) { console.error(e); }
    });
  }

  // Categories
  public getCategories(): Category[] {
    const raw = localStorage.getItem(STORAGE_KEY_CATEGORIES);
    if (!raw) return INITIAL_CATEGORIES;
    // La nube las devuelve en cualquier orden: siempre el del catálogo, y al final las agregadas a mano
    const position = (c: Category) => CATALOG_ORDER.get(c.id) ?? CATALOG_ORDER.size;
    return (JSON.parse(raw) as Category[]).sort((a, b) => position(a) - position(b));
  }

  public updateCategory(categoryId: string, updates: Partial<Category>): void {
    const categories = this.getCategories().map((c) => {
      if (c.id === categoryId) {
        return { ...c, ...updates };
      }
      return c;
    });
    localStorage.setItem(STORAGE_KEY_CATEGORIES, JSON.stringify(categories));
    if (PRICE_FIELDS.some((f) => f in updates)) this.schedulePricesPush();
    this.notify();
  }

  public addCategory(cat: Omit<Category, 'id'>): Category {
    const categories = this.getCategories();
    const newCat: Category = {
      ...cat,
      id: 'c-' + Date.now(),
    };
    categories.push(newCat);
    localStorage.setItem(STORAGE_KEY_CATEGORIES, JSON.stringify(categories));
    this.notify();
    return newCat;
  }

  // Units
  public getUnits(): Unit[] {
    const raw = localStorage.getItem(STORAGE_KEY_UNITS);
    return raw ? JSON.parse(raw) : INITIAL_UNITS;
  }

  public updateUnitStatus(unitId: string, status: UnitStatus, notes?: string): void {
    let updatedUnit: Unit | undefined;
    const units = this.getUnits().map((u) => {
      if (u.id === unitId) {
        updatedUnit = { ...u, status, notes: notes !== undefined ? notes : u.notes };
        return updatedUnit;
      }
      return u;
    });
    localStorage.setItem(STORAGE_KEY_UNITS, JSON.stringify(units));
    if (updatedUnit) this.pushUnitToSupabase(updatedUnit);
    this.notify();
  }

  public addUnit(unit: Omit<Unit, 'id' | 'currentRentalId'>): Unit {
    const units = this.getUnits();
    const newUnit: Unit = {
      ...unit,
      id: 'u-' + Date.now(),
      currentRentalId: null,
    };
    units.push(newUnit);
    localStorage.setItem(STORAGE_KEY_UNITS, JSON.stringify(units));
    this.pushUnitToSupabase(newUnit);
    this.notify();
    return newUnit;
  }

  public deleteUnit(unitId: string): void {
    const units = this.getUnits().filter((u) => u.id !== unitId);
    localStorage.setItem(STORAGE_KEY_UNITS, JSON.stringify(units));
    this.deleteUnitFromSupabase(unitId);
    this.notify();
  }

  // Rentals
  public getRentals(): Rental[] {
    const raw = localStorage.getItem(STORAGE_KEY_RENTALS);
    const rentals: Rental[] = raw ? JSON.parse(raw) : INITIAL_RENTALS;
    // El bungee ya no lleva tarjeta ni reloj: las que quedaron de versiones anteriores no se muestran
    // (su cobro sigue en la caja)
    return rentals.filter((r) => r.categoryId !== 'c-bungee');
  }

  public getActiveRentals(): Rental[] {
    return this.getRentals().filter((r) => r.status === 'activo');
  }

  public startRental(
    newRentalData: Omit<Rental, 'id' | 'createdAt' | 'status'>,
    options?: { skipSheetsSync?: boolean }
  ): Rental {
    const rentals = this.getRentals();
    const units = this.getUnits();

    const id = 'r-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
    const isDaily = Boolean(newRentalData.notes?.includes('[ALQUILER_DIA]'));
    const initialNotes = isDaily
      ? newRentalData.notes
      : newRentalData.notes
      ? `[ESPERANDO_INICIO] ${newRentalData.notes}`
      : '[ESPERANDO_INICIO]';
    const rental: Rental = {
      ...newRentalData,
      id,
      status: 'activo',
      notes: initialNotes,
      createdAt: new Date().toISOString(),
    };

    rentals.unshift(rental);
    localStorage.setItem(STORAGE_KEY_RENTALS, JSON.stringify(rentals));

    // Update Unit status to 'alquilado'
    const updatedUnits = units.map((u) => {
      if (u.id === rental.unitId) {
        return { ...u, status: 'alquilado' as UnitStatus, currentRentalId: id };
      }
      return u;
    });
    localStorage.setItem(STORAGE_KEY_UNITS, JSON.stringify(updatedUnits));

    // Register initial cash payment
    const rentalCategory = this.getCategories().find((c) => c.id === rental.categoryId);
    const rentalCategoryName = rentalCategory?.name || 'Alquiler';
    const durationDesc = isDaily ? 'Día completo' : `${rental.durationMinutes}m`;
    const initialPayment = this.addCashMovement(
      {
        type: 'ingreso_alquiler',
        category: rentalCategoryName,
        amount: rental.basePrice,
        paymentMethod: rental.paymentMethod,
        rentalId: id,
        description: `Alquiler ${this.getUnitCode(rental.unitId)} - ${rental.customerName} (${durationDesc})`,
        registeredBy: 'Operador',
      },
      { deferPush: true }
    );

    // El cobro referencia al alquiler (FK rental_id -> rentals.id): el alquiler tiene que existir
    // en Supabase antes de subir el cobro, o Supabase lo rechaza y la caja lo pierde al sincronizar.
    this.pushRentalToSupabase(rental).then(() => this.pushCashToSupabase(initialPayment));
    if (!options?.skipSheetsSync) {
      googleSheetsService.syncRentalCreate(rental, rentalCategory);
    }
    this.notify();
    return rental;
  }

  public startBatchRentals(
    unitIds: string[],
    baseData: Omit<Rental, 'id' | 'createdAt' | 'status' | 'unitId'>,
    totalBatchPrice: number
  ): Rental[] {
    if (unitIds.length <= 1) {
      const single = this.startRental({
        ...baseData,
        unitId: unitIds[0],
        basePrice: totalBatchPrice,
        totalPrice: totalBatchPrice,
      });
      return [single];
    }

    const qty = unitIds.length;
    const perUnit = Math.floor(totalBatchPrice / qty);
    const remainder = totalBatchPrice - perUnit * qty;

    const created: Rental[] = [];
    unitIds.forEach((unitId, idx) => {
      const unitPrice = idx === 0 ? perUnit + remainder : perUnit;
      const batchNote = idx === 0 ? `[BATCH_TOTAL:${totalBatchPrice}]` : `[BATCH_MEMBER]`;
      const combinedNotes = baseData.notes ? `${batchNote} ${baseData.notes}` : batchNote;
      const r = this.startRental(
        {
          ...baseData,
          notes: combinedNotes,
          unitId,
          basePrice: unitPrice,
          totalPrice: unitPrice,
        },
        { skipSheetsSync: true }
      );
      created.push(r);
    });

    const category = this.getCategories().find((c) => c.id === baseData.categoryId);
    googleSheetsService.syncRentalCreate(created[0], category, qty, totalBatchPrice);
    return created;
  }

  /** Desarma un grupo: cada cosa vuelve a su tarjeta. No cambia cobros, tiempos ni filas del Excel. */
  public ungroupRentals(rentalIds: string[]): void {
    const changed: Rental[] = [];
    const rentals = this.getRentals().map((r) => {
      if (!rentalIds.includes(r.id) || r.status !== 'activo') return r;
      const next = { ...r, notes: (r.notes || '').replace(GROUP_TAG, '').trim() || undefined };
      changed.push(next);
      return next;
    });
    localStorage.setItem(STORAGE_KEY_RENTALS, JSON.stringify(rentals));
    changed.forEach((r) => void this.pushRentalToSupabase(r));
    this.notify();
  }

  public launchRentalTimer(rentalId: string): void {
    let updatedRental: Rental | undefined;
    const now = new Date();
    const rentals = this.getRentals().map((r) => {
      if (r.id === rentalId) {
        const expectedEnd = new Date(now.getTime() + r.durationMinutes * 60 * 1000);
        const cleanNotes = (r.notes || '').replace('[ESPERANDO_INICIO]', '').trim();
        updatedRental = {
          ...r,
          startTime: now.toISOString(),
          expectedEndTime: expectedEnd.toISOString(),
          notes: cleanNotes || undefined,
        };
        return updatedRental;
      }
      return r;
    });
    localStorage.setItem(STORAGE_KEY_RENTALS, JSON.stringify(rentals));
    if (updatedRental) {
      this.pushRentalToSupabase(updatedRental);
      const cat = this.getCategories().find((c) => c.id === updatedRental!.categoryId);
      googleSheetsService.syncRentalUpdateTimes(updatedRental, cat);
    }
    this.notify();
  }

  /** Para el reloj de los que están corriendo */
  public pauseRentals(rentalIds: string[]): void {
    const now = Date.now();
    this.changeClock(rentalIds, (r) => withPause(r, now), false);
  }

  /** Sigue el reloj donde había quedado: el vencimiento se corre lo que duró la pausa */
  public resumeRentals(rentalIds: string[]): void {
    const now = Date.now();
    this.changeClock(rentalIds, (r) => withoutPause(r, now), true);
  }

  private changeClock(rentalIds: string[], change: (r: Rental) => Rental, updateSheet: boolean): void {
    const changed: Rental[] = [];
    const rentals = this.getRentals().map((r) => {
      if (!rentalIds.includes(r.id) || r.status !== 'activo') return r;
      const next = change(r);
      if (next !== r) changed.push(next);
      return next;
    });
    if (changed.length === 0) return;
    localStorage.setItem(STORAGE_KEY_RENTALS, JSON.stringify(rentals));
    const categories = this.getCategories();
    changed.forEach((r) => {
      void this.pushRentalToSupabase(r);
      if (updateSheet) googleSheetsService.syncRentalUpdateTimes(r, categories.find((c) => c.id === r.categoryId));
    });
    this.notify();
  }

  public extendRental(rentalId: string, extraMinutes: number): void {
    let updatedRental: Rental | undefined;
    const rentals = this.getRentals().map((r) => {
      if (r.id === rentalId) {
        const expectedDate = new Date(r.expectedEndTime);
        const newExpected = new Date(expectedDate.getTime() + extraMinutes * 60 * 1000);
        updatedRental = {
          ...r,
          durationMinutes: r.durationMinutes + extraMinutes,
          expectedEndTime: newExpected.toISOString(),
        };
        return updatedRental;
      }
      return r;
    });
    localStorage.setItem(STORAGE_KEY_RENTALS, JSON.stringify(rentals));
    if (updatedRental) {
      this.pushRentalToSupabase(updatedRental);
      const cat = this.getCategories().find((c) => c.id === updatedRental!.categoryId);
      googleSheetsService.syncRentalUpdateTimes(updatedRental, cat);
    }
    this.notify();
  }

  public finishRental(
    rentalId: string,
    params: {
      penaltyPrice?: number;
      discount?: number;
      totalFinalPrice?: number;
      paymentMethod?: Rental['paymentMethod'];
    }
  ): void {
    const rentals = this.getRentals();
    const units = this.getUnits();
    const target = rentals.find((r) => r.id === rentalId);
    if (!target) return;

    const penaltyPrice = params.penaltyPrice ?? target.penaltyPrice;
    const discount = params.discount ?? target.discount;
    const totalFinal = params.totalFinalPrice ?? (target.basePrice + penaltyPrice - discount);
    const paymentMethod = params.paymentMethod ?? target.paymentMethod;

    let updatedRental: Rental | undefined;
    const updatedRentals = rentals.map((r) => {
      if (r.id === rentalId) {
        updatedRental = {
          // Si estaba en pausa, el vencimiento queda corrido lo que duró
          ...withoutPause(r, Date.now()),
          status: 'finalizado' as const,
          actualEndTime: new Date().toISOString(),
          penaltyPrice,
          discount,
          totalPrice: totalFinal,
          // El método de pago del alquiler es el del cobro inicial; el de la mora va en su movimiento de caja
          paymentMethod: r.paymentMethod,
        };
        return updatedRental;
      }
      return r;
    });
    localStorage.setItem(STORAGE_KEY_RENTALS, JSON.stringify(updatedRentals));

    // Release unit to 'disponible'
    let freedUnit: Unit | undefined;
    const updatedUnits = units.map((u) => {
      if (u.id === target.unitId) {
        freedUnit = { ...u, status: 'disponible' as UnitStatus, currentRentalId: null };
        return freedUnit;
      }
      return u;
    });
    localStorage.setItem(STORAGE_KEY_UNITS, JSON.stringify(updatedUnits));
    if (freedUnit) this.pushUnitToSupabase(freedUnit);

    // If there was a penalty surcharge, record cash movement
    if (penaltyPrice > 0) {
      this.addCashMovement({
        type: 'ingreso_recargo',
        category: 'Recargo por mora',
        amount: penaltyPrice,
        paymentMethod,
        rentalId,
        description: `Recargo demora ${this.getUnitCode(target.unitId)} - ${target.customerName}`,
        registeredBy: 'Operador',
      });
    }

    if (updatedRental) {
      this.pushRentalToSupabase(updatedRental);
      const cat = this.getCategories().find((c) => c.id === updatedRental!.categoryId);
      googleSheetsService.syncRentalFinish(
        { ...updatedRental, paymentMethod: this.getSheetPaymentMethod(updatedRental) },
        cat
      );
    }
    this.notify();
  }

  public cancelRental(rentalId: string): void {
    const rentals = this.getRentals();
    const target = rentals.find((r) => r.id === rentalId);
    if (!target) return;

    // Los tickets de parque comparten id con su cobro: hay que sacar también la plata y el contador
    if (isParkTicketRental(target) && this.cancelTicket(rentalId)) return;

    // Se miran antes de tocar nada: después del cambio ya no figuran
    const reservationPayment = this.getReservationPayment(target);
    const batchBefore = this.getBatchRentals(target);

    let updatedRental: Rental | undefined;
    const updatedRentals = rentals.map((r) => {
      if (r.id === rentalId) {
        updatedRental = { ...r, status: 'cancelado' as const };
        return updatedRental;
      }
      return r;
    });
    localStorage.setItem(STORAGE_KEY_RENTALS, JSON.stringify(updatedRentals));

    // Release unit
    let freedUnit: Unit | undefined;
    const updatedUnits = this.getUnits().map((u) => {
      if (u.id === target.unitId) {
        freedUnit = { ...u, status: 'disponible' as UnitStatus, currentRentalId: null };
        return freedUnit;
      }
      return u;
    });
    localStorage.setItem(STORAGE_KEY_UNITS, JSON.stringify(updatedUnits));
    if (freedUnit) this.pushUnitToSupabase(freedUnit);

    // Remove any cash movements linked to the cancelled rental so it doesn't stay in cash
    const rawCash = localStorage.getItem(STORAGE_KEY_CASH);
    const currentMovements: CashMovement[] = rawCash ? JSON.parse(rawCash) : [];
    const removedIds: string[] = [];
    const filteredMovements = currentMovements.filter((m) => {
      const isLinked =
        m.rentalId === rentalId ||
        m.id === 'c-mv-' + rentalId ||
        m.id === 'c-mv-penalty-' + rentalId;
      if (isLinked) {
        removedIds.push(m.id);
        return false;
      }
      return true;
    });
    if (removedIds.length > 0) {
      localStorage.setItem(STORAGE_KEY_CASH, JSON.stringify(filteredMovements));
    }

    try {
      const deletedIdsRaw = localStorage.getItem(STORAGE_KEY_DELETED_CASH);
      const deletedIds: string[] = deletedIdsRaw ? JSON.parse(deletedIdsRaw) : [];
      const toMark = [...removedIds, 'c-mv-' + rentalId, 'c-mv-penalty-' + rentalId];
      let changed = false;
      toMark.forEach((id) => {
        if (!deletedIds.includes(id)) {
          deletedIds.push(id);
          changed = true;
        }
      });
      if (changed) {
        localStorage.setItem(STORAGE_KEY_DELETED_CASH, JSON.stringify(deletedIds));
      }
    } catch {
      // ignore
    }

    const supabase = getSupabase();
    if (supabase) {
      void (async () => {
        try {
          await supabase.from('cash_movements').delete().eq('rental_id', rentalId);
          if (removedIds.length > 0) {
            await supabase.from('cash_movements').delete().in('id', removedIds);
          }
        } catch (e) {
          console.warn('Supabase cancel rental cash cleanup warning:', e);
        }
      })();
    }

    if (updatedRental) {
      this.pushRentalToSupabase(updatedRental);
      if (batchBefore.length > 1) {
        this.rewriteBatchRow(target, batchBefore);
      } else {
        const cat = this.getCategories().find((c) => c.id === updatedRental!.categoryId);
        googleSheetsService.syncRentalCancel(updatedRental, cat);
      }
    }
    // El cobro de una reserva no está enlazado al alquiler: hay que sacarlo aparte
    if (reservationPayment) void this.deleteCashMovement(reservationPayment.id);
    this.notify();
  }

  /** Cobro anticipado de un alquiler que salió de una reserva */
  private getReservationPayment(rental: Rental): CashMovement | undefined {
    if (!rental.notes?.includes('Despachado de reserva anticipada')) return undefined;
    const prefix = `Reserva ${this.getUnitCode(rental.unitId)} - ${rental.customerName} (`;
    return this.getCashMovements().find(
      (m) => m.category === 'Reserva Anticipada' && m.description.startsWith(prefix)
    );
  }

  /**
   * Se anuló un vehículo de un grupo: el grupo comparte una sola fila del Excel, así que
   * se borra y se vuelve a anotar con los que quedan.
   */
  private rewriteBatchRow(cancelled: Rental, batch: Rental[]): void {
    const oldLead = batch.find((r) => r.notes?.includes('[BATCH_TOTAL:')) ?? batch[0];
    const remaining = batch.filter((r) => r.id !== cancelled.id);
    const newLeadId = remaining.some((r) => r.id === oldLead.id) ? oldLead.id : remaining[0].id;
    const total = remaining.reduce((sum, r) => sum + r.basePrice, 0);

    let newLead: Rental | undefined;
    const rentals = this.getRentals().map((r) => {
      if (r.id !== newLeadId) return r;
      newLead = {
        ...r,
        notes: (r.notes || '').replace(/\[BATCH_(TOTAL:\d+|MEMBER)\]/, `[BATCH_TOTAL:${total}]`),
      };
      return newLead;
    });
    if (!newLead) return;
    localStorage.setItem(STORAGE_KEY_RENTALS, JSON.stringify(rentals));
    this.pushRentalToSupabase(newLead);

    const category = this.getCategories().find((c) => c.id === newLead!.categoryId);
    const row = { ...newLead, paymentMethod: this.getSheetPaymentMethod(newLead) };
    googleSheetsService.syncRentalCancel(oldLead, category);
    googleSheetsService.syncRentalCreate(row, category, remaining.length, total);
    if (row.status === 'finalizado') googleSheetsService.syncRentalFinish(row, category);
  }

  /** Últimos vehículos que están en pista, del más nuevo al más viejo, para elegir cuál anular */
  public getRecentVehicleRentals(limit = 5): RecentTicket[] {
    const movements = this.getCashMovements();
    return this.getActiveRentals()
      .filter((r) => !isParkTicketRental(r))
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, limit)
      .map((r) => {
        const payments = movements.filter((m) => m.rentalId === r.id);
        const reservation = this.getReservationPayment(r);
        if (reservation) payments.push(reservation);
        return {
          id: r.id,
          numero: `${this.getUnitCode(r.unitId)} · ${r.customerName}`,
          createdAt: r.createdAt,
          paymentMethod: payments[0]?.paymentMethod ?? r.paymentMethod,
          amount: payments.reduce((sum, m) => sum + m.amount, 0),
          estado: r.notes?.includes('[ESPERANDO_INICIO]') ? ('espera' as const) : ('curso' as const),
        };
      });
  }

  // Cash Movements
  public getCashMovements(): CashMovement[] {
    const raw = localStorage.getItem(STORAGE_KEY_CASH);
    let movements: CashMovement[] = raw ? JSON.parse(raw) : [];

    // Purgar únicamente movimientos fantasma legados (generados por la vieja auto-recuperación)
    // Nunca auto-crear movimientos sintéticos desde rentals: todo movimiento se registra explícitamente al cobrar.
    const rentals = this.getRentals();
    const closings = this.getDailyClosings();
    const archivedRentalIds = new Set<string>();
    let latestClosingMs = 0;

    const storedLastClose = localStorage.getItem(STORAGE_KEY_LAST_CLOSING_AT);
    if (storedLastClose) {
      const parsedMs = new Date(storedLastClose).getTime();
      if (!Number.isNaN(parsedMs)) latestClosingMs = parsedMs;
    }

    closings.forEach((c) => {
      const closedMs = new Date(c.closedAt).getTime();
      if (!Number.isNaN(closedMs) && closedMs > latestClosingMs) {
        latestClosingMs = closedMs;
      }
      c.rentalsSnapshot?.forEach((r) => archivedRentalIds.add(r.id));
      c.movementsSnapshot?.forEach((m) => {
        if (m.rentalId) archivedRentalIds.add(m.rentalId);
      });
    });

    const rentalsById = new Map(rentals.map((r) => [r.id, r]));
    const deletedIdsRaw = localStorage.getItem(STORAGE_KEY_DELETED_CASH);
    const deletedIds: Set<string> = new Set(deletedIdsRaw ? JSON.parse(deletedIdsRaw) : []);
    let hasChanges = false;

    const cleanedMovements = movements.filter((m) => {
      if (deletedIds.has(m.id)) {
        hasChanges = true;
        return false;
      }

      // Si es un movimiento sintético legado (id === 'c-mv-' + rentalId), eliminarlo siempre si está cancelado,
      // archivado, anterior al último cierre o huérfano.
      if (m.rentalId) {
        const isLegacyAutoRecovered =
          m.id === 'c-mv-' + m.rentalId || m.id === 'c-mv-penalty-' + m.rentalId;
        const linkedRental = rentalsById.get(m.rentalId);

        if (isLegacyAutoRecovered) {
          if (
            !linkedRental ||
            linkedRental.status === 'cancelado' ||
            archivedRentalIds.has(m.rentalId)
          ) {
            hasChanges = true;
            return false;
          }
          if (latestClosingMs > 0) {
            const refTime = new Date(linkedRental.createdAt || m.createdAt).getTime();
            if (!Number.isNaN(refTime) && refTime <= latestClosingMs) {
              hasChanges = true;
              return false;
            }
          }
        }
      }

      if (latestClosingMs > 0 && m.createdAt) {
        const mvMs = new Date(m.createdAt).getTime();
        if (!Number.isNaN(mvMs) && mvMs <= latestClosingMs) {
          hasChanges = true;
          return false;
        }
      }

      return true;
    });

    if (hasChanges) {
      movements = cleanedMovements;
      localStorage.setItem(STORAGE_KEY_CASH, JSON.stringify(movements));
    }

    return cleanedMovements;
  }

  // Reservations
  public getReservations(): Reservation[] {
    const raw = localStorage.getItem(STORAGE_KEY_RESERVATIONS);
    return raw ? JSON.parse(raw) : [];
  }

  public getPendingReservationForUnit(unitId: string): Reservation | undefined {
    return this.getReservations().find((res) => res.unitId === unitId && res.status === 'pendiente');
  }

  public createReservation(data: Omit<Reservation, 'id' | 'createdAt' | 'status'>): Reservation {
    const reservations = this.getReservations();
    const id = 'res-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
    const reservation: Reservation = {
      ...data,
      id,
      status: 'pendiente',
      createdAt: new Date().toISOString(),
    };

    reservations.unshift(reservation);
    localStorage.setItem(STORAGE_KEY_RESERVATIONS, JSON.stringify(reservations));
    this.pushReservationToSupabase(reservation);

    // Cobro anticipado: Registrar inmediatamente en la caja del día
    this.addCashMovement({
      type: 'ingreso_alquiler',
      category: 'Reserva Anticipada',
      amount: reservation.totalPrice,
      paymentMethod: reservation.paymentMethod,
      rentalId: null,
      description: `Reserva ${this.getUnitCode(reservation.unitId)} - ${reservation.customerName} (${reservation.durationMinutes}m)`,
      registeredBy: 'Operador',
    });

    this.notify();
    return reservation;
  }

  public dispatchReservation(reservationId: string): Rental | null {
    const reservations = this.getReservations();
    const target = reservations.find((r) => r.id === reservationId);
    if (!target) return null;

    // Actualizar estado de la reserva
    const updatedReservations = reservations.map((r) =>
      r.id === reservationId ? { ...r, status: 'despachado' as const, dispatchedAt: new Date().toISOString() } : r
    );
    localStorage.setItem(STORAGE_KEY_RESERVATIONS, JSON.stringify(updatedReservations));
    const dispatched = updatedReservations.find((r) => r.id === reservationId);
    if (dispatched) this.pushReservationToSupabase(dispatched);

    // Iniciar alquiler oficial (el cobro ya se computó en caja al reservar)
    const rentals = this.getRentals();
    const units = this.getUnits();
    const now = new Date();
    const expectedEnd = new Date(now.getTime() + target.durationMinutes * 60 * 1000);
    const rentalId = 'r-' + Date.now();

    const rental: Rental = {
      id: rentalId,
      unitId: target.unitId,
      categoryId: target.categoryId,
      customerName: target.customerName,
      customerPhone: target.customerPhone,
      startTime: now.toISOString(),
      durationMinutes: target.durationMinutes,
      expectedEndTime: expectedEnd.toISOString(),
      status: 'activo',
      docType: target.docType,
      docLocker: target.docLocker,
      basePrice: target.basePrice,
      penaltyPrice: 0,
      discount: 0,
      totalPrice: target.totalPrice,
      paymentMethod: target.paymentMethod,
      notes: `[ESPERANDO_INICIO] Despachado de reserva anticipada #${target.id.slice(-6)}`,
      createdAt: now.toISOString(),
    };

    rentals.unshift(rental);
    localStorage.setItem(STORAGE_KEY_RENTALS, JSON.stringify(rentals));

    // Marcar unidad alquilada
    const updatedUnits = units.map((u) => {
      if (u.id === target.unitId) {
        return { ...u, status: 'alquilado' as UnitStatus, currentRentalId: rentalId };
      }
      return u;
    });
    localStorage.setItem(STORAGE_KEY_UNITS, JSON.stringify(updatedUnits));

    this.pushRentalToSupabase(rental);
    const rentalCategory = this.getCategories().find((c) => c.id === rental.categoryId);
    googleSheetsService.syncRentalCreate(rental, rentalCategory);
    this.notify();
    return rental;
  }

  public cancelReservation(reservationId: string): void {
    const reservations = this.getReservations().map((r) =>
      r.id === reservationId ? { ...r, status: 'cancelado' as const } : r
    );
    localStorage.setItem(STORAGE_KEY_RESERVATIONS, JSON.stringify(reservations));
    const cancelled = reservations.find((r) => r.id === reservationId);
    if (cancelled) this.pushReservationToSupabase(cancelled);
    this.notify();
  }

  public addCashMovement(
    data: Omit<CashMovement, 'id' | 'createdAt'>,
    options?: { deferPush?: boolean }
  ): CashMovement {
    const movements = this.getCashMovements();
    const item: CashMovement = {
      ...data,
      id: 'c-mv-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      createdAt: new Date().toISOString(),
    };
    movements.unshift(item);
    localStorage.setItem(STORAGE_KEY_CASH, JSON.stringify(movements));
    if (isSupabaseConfigured()) this.markCashPending(item.id);
    if (!options?.deferPush) this.pushCashToSupabase(item);
    this.notify();
    return item;
  }

  // Movimientos guardados localmente cuya subida a Supabase todavía no se confirmó.
  // La sincronización los conserva y reintenta en vez de borrarlos.
  private getPendingCashIds(): Set<string> {
    const raw = localStorage.getItem(STORAGE_KEY_PENDING_CASH);
    return new Set(raw ? JSON.parse(raw) : []);
  }

  private markCashPending(id: string): void {
    const ids = this.getPendingCashIds();
    ids.add(id);
    localStorage.setItem(STORAGE_KEY_PENDING_CASH, JSON.stringify([...ids]));
  }

  private clearCashPending(id: string): void {
    const ids = this.getPendingCashIds();
    if (ids.delete(id)) {
      localStorage.setItem(STORAGE_KEY_PENDING_CASH, JSON.stringify([...ids]));
    }
  }

  public async deleteCashMovement(movementId: string): Promise<void> {
    const currentMovements = this.getCashMovements();
    const target = currentMovements.find((m) => m.id === movementId);
    if (target) this.keepCancelledNumber(target);
    const movements = currentMovements.filter((m) => m.id !== movementId);
    localStorage.setItem(STORAGE_KEY_CASH, JSON.stringify(movements));

    // Record movement id (and linked auto-recovery id) as deleted so sync does not restore it
    try {
      const deletedIdsRaw = localStorage.getItem(STORAGE_KEY_DELETED_CASH);
      const deletedIds: string[] = deletedIdsRaw ? JSON.parse(deletedIdsRaw) : [];
      const idsToBlacklist = [movementId];
      if (target?.rentalId) {
        if (target.type === 'ingreso_recargo') {
          idsToBlacklist.push('c-mv-penalty-' + target.rentalId);
        } else {
          idsToBlacklist.push('c-mv-' + target.rentalId);
        }
      }
      let changed = false;
      idsToBlacklist.forEach((id) => {
        if (!deletedIds.includes(id)) {
          deletedIds.push(id);
          changed = true;
        }
      });
      if (changed) {
        localStorage.setItem(STORAGE_KEY_DELETED_CASH, JSON.stringify(deletedIds));
      }
    } catch {
      // ignore
    }

    // Borrar la fila correspondiente directamente del Excel (Google Sheets) sin dejarla como "eliminado"
    if (target) {
      if (target.rentalId) {
        const rentals = this.getRentals();
        const linkedRental = rentals.find((r) => r.id === target.rentalId);
        const cat = linkedRental
          ? this.getCategories().find((c) => c.id === linkedRental.categoryId)
          : undefined;
        const sheetHint = inferSheetNameFromText(`${target.category} ${target.description}`);
        googleSheetsService.syncRentalDelete(target.rentalId, cat, sheetHint);

        // Si el alquiler vinculado ya finalizó o estaba cancelado, eliminarlo también para que no quede huérfano
        if (linkedRental && linkedRental.status !== 'activo') {
          const remainingRentals = rentals.filter((r) => r.id !== linkedRental.id);
          localStorage.setItem(STORAGE_KEY_RENTALS, JSON.stringify(remainingRentals));
          const sb = getSupabase();
          if (sb) {
            void (async () => {
              try {
                await sb.from('rentals').delete().eq('id', linkedRental.id);
              } catch {
                // ignore
              }
            })();
          }
        }
      } else if (target.type === 'ingreso_alquiler') {
        // Tickets rápidos (Bungee / Palestra) y ventas rápidas (Agua Caliente / Bolsa Celular)
        googleSheetsService.syncQuickSaleDelete(target.id);
      }
    }

    const supabase = getSupabase();
    if (supabase) {
      try {
        const { error } = await supabase.from('cash_movements').delete().eq('id', movementId);
        if (error) {
          console.error('❌ Error de Supabase al eliminar movimiento:', error);
        }
      } catch (e) {
        console.warn('Supabase delete cash movement warning:', e);
      }
    }

    this.notify();
  }

  public async updateCashMovementPaymentMethod(movementId: string, newMethod: PaymentMethod): Promise<void> {
    let updatedItem: CashMovement | undefined;
    const movements = this.getCashMovements().map((m) => {
      if (m.id === movementId) {
        updatedItem = { ...m, paymentMethod: newMethod };
        return updatedItem;
      }
      return m;
    });

    localStorage.setItem(STORAGE_KEY_CASH, JSON.stringify(movements));

    if (updatedItem) {
      this.applyPaymentMethodToRental(updatedItem);
      await this.pushCashToSupabase(updatedItem);
    }

    this.notify();
  }

  /** Lleva el medio de pago corregido en la caja al alquiler y a su fila del Excel */
  private applyPaymentMethodToRental(movement: CashMovement): void {
    // La mora y los gastos no tienen fila propia en la planilla de alquileres
    if (movement.type !== 'ingreso_alquiler') return;

    // Los tickets de parque usan el mismo id para el cobro y para la tarjeta
    const rentalId = movement.rentalId || movement.id;
    let rental: Rental | undefined;
    const rentals = this.getRentals().map((r) => {
      if (r.id !== rentalId) return r;
      rental = { ...r, paymentMethod: movement.paymentMethod };
      return rental;
    });

    if (!rental) {
      googleSheetsService.syncPaymentMethod({
        id: rentalId,
        sheetName: inferSheetNameFromText(`${movement.category} ${movement.description}`),
        paymentMethod: movement.paymentMethod,
        amount: movement.amount,
      });
      return;
    }

    localStorage.setItem(STORAGE_KEY_RENTALS, JSON.stringify(rentals));
    // Solo esta columna: subir el alquiler entero podría pisar una devolución hecha en otro aparato
    const supabase = getSupabase();
    if (supabase && movement.rentalId) {
      void supabase
        .from('rentals')
        .update({ payment_method: movement.paymentMethod })
        .eq('id', rentalId)
        .then(({ error }) => {
          if (error) console.warn('Supabase rental payment method warning:', error);
        });
    }

    const group = this.getBatchRentals(rental);
    const rowRental = group.find((r) => r.notes?.includes('[BATCH_TOTAL:')) ?? rental;
    const category = this.getCategories().find((c) => c.id === rowRental.categoryId);
    googleSheetsService.syncPaymentMethod({
      id: rowRental.id,
      sheetName: resolveSheetTarget(category, rowRental).sheetName,
      paymentMethod: this.getSheetPaymentMethod(rowRental),
      amount: movement.amount,
    });
  }

  /** Vehículos que salieron juntos: en el Excel comparten una sola fila */
  public getBatchRentals(rental: Rental): Rental[] {
    const isBatch = (r: Rental) => /\[BATCH_(TOTAL:|MEMBER\])/.test(r.notes || '');
    if (!isBatch(rental)) return [rental];
    const createdAt = new Date(rental.createdAt).getTime();
    return this.getRentals().filter(
      (r) =>
        isBatch(r) &&
        r.status !== 'cancelado' &&
        r.customerName === rental.customerName &&
        r.categoryId === rental.categoryId &&
        Math.abs(new Date(r.createdAt).getTime() - createdAt) < 3000
    );
  }

  /** Medio de pago para la fila del Excel: si el grupo pagó parte en efectivo, va como mixto */
  private getSheetPaymentMethod(rental: Rental): PaymentMethod {
    const methods = new Set(this.getBatchRentals(rental).map((r) => r.paymentMethod));
    if (methods.size <= 1) return rental.paymentMethod;
    return methods.has('efectivo') || methods.has('mixto') ? 'mixto' : 'transferencia';
  }


  public getRentalBreakdownByCategory(
    movementsToAnalyze?: CashMovement[],
    rentalsToAnalyze?: Rental[]
  ): RentalCategoryBreakdownItem[] {
    const movements = movementsToAnalyze ?? this.getCashMovements();
    const rentals = rentalsToAnalyze ?? this.getRentals();
    const categories = this.getCategories();
    const units = this.getUnits();

    const breakdownMap = new Map<string, RentalCategoryBreakdownItem>();

    // Initialize map with all active categories in order so the user sees every category clearly
    categories.forEach((cat) => {
      breakdownMap.set(cat.id, {
        categoryId: cat.id,
        categoryName: cat.name,
        count: 0,
        totalAmount: 0,
        color: cat.color || '#2ea06e',
      });
    });

    movements.forEach((mv) => {
      if (mv.type !== 'ingreso_alquiler') return;
      const service = this.resolveMovementService(mv, rentals, categories, units);
      const existing = breakdownMap.get(service.id) || {
        categoryId: service.id,
        categoryName: service.name,
        count: 0,
        totalAmount: 0,
        color: service.color,
      };
      existing.count += 1;
      existing.totalAmount += mv.amount;
      breakdownMap.set(service.id, existing);
    });

    return Array.from(breakdownMap.values());
  }

  /** A qué servicio corresponde un cobro (categoría del alquiler, o el nombre de la venta rápida) */
  private resolveMovementService(
    mv: CashMovement,
    rentals: Rental[],
    categories: Category[],
    units: Unit[]
  ): { id: string; name: string; color: string } {
    let matchedCategory: Category | undefined;

    // 1. Por el alquiler vinculado
    if (mv.rentalId) {
      const rental = rentals.find((r) => r.id === mv.rentalId);
      if (rental) matchedCategory = categories.find((c) => c.id === rental.categoryId);
    }

    // 2. Por el código de unidad en la descripción (p. ej. "Alquiler MP-01 - ...")
    if (!matchedCategory && mv.description) {
      const matchedUnit = units.find((u) => mv.description.includes(u.codeNumber));
      if (matchedUnit) matchedCategory = categories.find((c) => c.id === matchedUnit.categoryId);
    }

    // 3. Por el nombre de la categoría
    if (!matchedCategory && mv.category) {
      matchedCategory = categories.find((c) => c.name.toLowerCase() === mv.category.toLowerCase());
    }

    if (matchedCategory) {
      return { id: matchedCategory.id, name: matchedCategory.name, color: matchedCategory.color || '#2ea06e' };
    }
    const label = mv.category && mv.category !== 'Alquiler' ? mv.category : 'Otros';
    return { id: 'cat-extra-' + label.toLowerCase().replace(/\s+/g, '-'), name: label, color: '#10b981' };
  }

  public getCashShiftSummary(): CashShiftSummary {
    const movements = this.getCashMovements();
    let totalEfectivo = 0;
    let totalTransferencia = 0;
    let totalTarjeta = 0;
    let totalIngresos = 0;
    let totalEgresos = 0;
    let countAlquileres = 0;

    movements.forEach((mv) => {
      const isIngreso = mv.type === 'ingreso_alquiler' || mv.type === 'ingreso_recargo' || mv.type === 'apertura_caja';
      const isEgreso = mv.type === 'egreso_gasto' || mv.type === 'cierre_caja';

      if (isIngreso) {
        totalIngresos += mv.amount;
        if (mv.type === 'ingreso_alquiler') countAlquileres++;
        if (mv.paymentMethod === 'efectivo') totalEfectivo += mv.amount;
        else if (mv.paymentMethod === 'transferencia') totalTransferencia += mv.amount;
        else if (mv.paymentMethod === 'tarjeta') totalTarjeta += mv.amount;
      } else if (isEgreso) {
        totalEgresos += mv.amount;
        if (mv.paymentMethod === 'efectivo') totalEfectivo -= mv.amount;
        else if (mv.paymentMethod === 'transferencia') totalTransferencia -= mv.amount;
      }
    });

    return {
      totalEfectivo,
      totalTransferencia,
      totalTarjeta,
      totalIngresos,
      totalEgresos,
      balanceNeto: totalIngresos - totalEgresos,
      countAlquileres,
      rentalsByCategory: this.getRentalBreakdownByCategory(movements),
    };
  }

  private syncClosingToSheet(closing: DailyClosing, summary: CashShiftSummary, countedCash?: number): void {
    try {
      const pad = (n: number) => String(n).padStart(2, '0');
      const d = new Date(closing.closedAt);
      const hhmm = (iso: string) => {
        const t = new Date(iso);
        return `${pad(t.getHours())}:${pad(t.getMinutes())}`;
      };
      const norm = (v: string) => v.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      const byCategory = summary.rentalsByCategory || [];
      const carritos = byCategory
        .filter((c) => norm(`${c.categoryId} ${c.categoryName}`).includes('carrito'))
        .reduce((acc, c) => acc + c.count, 0);
      const tipoLabel: Record<string, string> = {
        ingreso_alquiler: 'Venta',
        ingreso_recargo: 'Recargo',
        egreso_gasto: 'Gasto',
        apertura_caja: 'Apertura',
        cierre_caja: 'Retiro',
      };
      const medioLabel: Record<string, string> = {
        efectivo: 'Efectivo',
        transferencia: 'Transferencia',
        tarjeta: 'Tarjeta',
        mixto: 'Mixto',
      };
      const hasCount = typeof countedCash === 'number' && Number.isFinite(countedCash);
      const movimientos = [...closing.movementsSnapshot]
        .sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''))
        .map((m) => ({
          hora: m.createdAt ? hhmm(m.createdAt) : '',
          tipo: tipoLabel[m.type] || m.type,
          concepto: [m.category, m.description].filter(Boolean).join(' · '),
          medio: medioLabel[m.paymentMethod] || m.paymentMethod,
          monto: m.type.startsWith('egreso') || m.type === 'cierre_caja' ? -m.amount : m.amount,
        }));

      // Cada servicio por separado (carritos, kayak, bungee, palestra, agua caliente, rafting...)
      const rentalsAll = [...this.getRentals(), ...(closing.rentalsSnapshot || [])];
      const categoriesAll = this.getCategories();
      const unitsAll = this.getUnits();
      const serviceMap = new Map<
        string,
        { servicio: string; cantidad: number; efectivo: number; transferencia: number; tarjeta: number; total: number }
      >();
      closing.movementsSnapshot.forEach((m) => {
        if (m.type !== 'ingreso_alquiler' && m.type !== 'ingreso_recargo') return;
        const name =
          m.type === 'ingreso_recargo'
            ? 'Recargos por demora'
            : this.resolveMovementService(m, rentalsAll, categoriesAll, unitsAll).name;
        const row = serviceMap.get(name) || {
          servicio: name,
          cantidad: 0,
          efectivo: 0,
          transferencia: 0,
          tarjeta: 0,
          total: 0,
        };
        row.cantidad += 1;
        row.total += m.amount;
        if (m.paymentMethod === 'efectivo') row.efectivo += m.amount;
        else if (m.paymentMethod === 'transferencia') row.transferencia += m.amount;
        else if (m.paymentMethod === 'tarjeta') row.tarjeta += m.amount;
        serviceMap.set(name, row);
      });
      const servicios = [...serviceMap.values()].sort((a, b) => b.total - a.total);

      googleSheetsService.syncDailyClosing({
        closingId: closing.id,
        fecha: `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`,
        hora: hhmm(closing.closedAt),
        operador: closing.closedBy,
        alquileres: summary.countAlquileres,
        carritos,
        detalleAlquileres: byCategory
          .filter((c) => c.count > 0)
          .map((c) => `${c.categoryName} x${c.count}`)
          .join(', '),
        ventas: movimientos.filter((m) => m.tipo === 'Venta' || m.tipo === 'Recargo').length,
        efectivo: closing.totalEfectivo,
        transferencia: closing.totalTransferencia,
        tarjeta: closing.totalTarjeta,
        totalIngresos: closing.totalIngresos,
        gastos: closing.totalEgresos,
        neto: closing.balanceNeto,
        contado: hasCount ? countedCash! : null,
        diferencia: hasCount ? countedCash! - closing.totalEfectivo : null,
        notas: closing.notes || '',
        servicios,
        movimientos,
      });
    } catch (e) {
      console.warn('No se pudo anotar el cierre en la planilla:', e);
    }
  }

  // Daily Closings & Sales History
  public getDailyClosings(): DailyClosing[] {
    const raw = localStorage.getItem(STORAGE_KEY_CLOSINGS);
    return raw ? JSON.parse(raw) : [];
  }

  public async deleteDailyClosing(closingId: string): Promise<void> {
    const closings = this.getDailyClosings().filter((c) => c.id !== closingId);
    localStorage.setItem(STORAGE_KEY_CLOSINGS, JSON.stringify(closings));

    const supabase = getSupabase();
    if (supabase) {
      try {
        const { error } = await supabase.from('daily_closings').delete().eq('id', closingId);
        if (error) {
          console.error('❌ Error de Supabase al borrar cierre diario:', error);
        }
      } catch (e) {
        console.warn('Supabase delete daily closing warning:', e);
      }
    }

    this.notify();
  }

  public async deleteMovementFromClosing(closingId: string, movementId: string): Promise<DailyClosing | null> {
    const closings = this.getDailyClosings();
    const targetIdx = closings.findIndex((c) => c.id === closingId);
    if (targetIdx === -1) return null;

    const closing = closings[targetIdx];
    const newMovements = (closing.movementsSnapshot || []).filter(
      (m, idx) => (m.id ? m.id !== movementId : String(idx) !== movementId)
    );

    // Recalcular métricas del cierre archivado
    let totalEfectivo = 0;
    let totalTransferencia = 0;
    let totalTarjeta = 0;
    let totalIngresos = 0;
    let totalEgresos = 0;
    let countAlquileres = 0;

    newMovements.forEach((mv) => {
      const isIngreso = mv.type === 'ingreso_alquiler' || mv.type === 'ingreso_recargo' || mv.type === 'apertura_caja';
      const isEgreso = mv.type === 'egreso_gasto' || mv.type === 'cierre_caja';

      if (isIngreso) {
        totalIngresos += mv.amount;
        if (mv.type === 'ingreso_alquiler') countAlquileres++;
        if (mv.paymentMethod === 'efectivo') totalEfectivo += mv.amount;
        else if (mv.paymentMethod === 'transferencia') totalTransferencia += mv.amount;
        else if (mv.paymentMethod === 'tarjeta') totalTarjeta += mv.amount;
      } else if (isEgreso) {
        totalEgresos += mv.amount;
      }
    });

    const updatedClosing: DailyClosing = {
      ...closing,
      movementsSnapshot: newMovements,
      totalRentals: countAlquileres,
      totalEfectivo,
      totalTransferencia,
      totalTarjeta,
      totalIngresos,
      totalEgresos,
      balanceNeto: totalIngresos - totalEgresos,
    };

    closings[targetIdx] = updatedClosing;
    localStorage.setItem(STORAGE_KEY_CLOSINGS, JSON.stringify(closings));

    // Persistir cierre actualizado en Supabase
    await this.pushDailyClosingToSupabase(updatedClosing);

    this.notify();
    return updatedClosing;
  }


  public async closeDailyCash(
    operatorName: string = 'Operador',
    notes?: string,
    countedCash?: number
  ): Promise<DailyClosing> {
    this.isClosingCash = true;
    try {
      const summary = this.getCashShiftSummary();
      const movements = this.getCashMovements();
      const rentals = this.getRentals();
      const finishedRentals = rentals.filter((r) => r.status === 'finalizado');
      const nonActiveRentals = rentals.filter((r) => r.status !== 'activo');

      const now = new Date();
      const dateLabel = now.toLocaleDateString('es-AR', {
        weekday: 'long',
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      });

      const closing: DailyClosing = {
        id: 'close-' + now.getTime(),
        closedAt: now.toISOString(),
        closedBy: operatorName || 'Operador',
        dateLabel,
        totalRentals: summary.countAlquileres,
        totalEfectivo: summary.totalEfectivo,
        totalTransferencia: summary.totalTransferencia,
        totalTarjeta: summary.totalTarjeta,
        totalIngresos: summary.totalIngresos,
        totalEgresos: summary.totalEgresos,
        balanceNeto: summary.balanceNeto,
        notes: notes || undefined,
        movementsSnapshot: [...movements],
        rentalsSnapshot: [...finishedRentals],
        createdAt: now.toISOString(),
      };

      // 0. Anotar el cierre en la planilla de Google (pestañas CIERRES y CIERRES DETALLE)
      this.syncClosingToSheet(closing, summary, countedCash);

      // Los tickets se cuentan de la caja: anotarlos antes de guardar el cierre, que la deja en cero
      this.syncTicketDayClose('bungee', now, movements);
      this.syncTicketDayClose('palestra', now, movements);
      const ticketDayKeys = Object.keys(this.getTicketDay());

      // 1. Guardar en historial de cierres local
      const closings = this.getDailyClosings();
      closings.unshift(closing);
      localStorage.setItem(STORAGE_KEY_CLOSINGS, JSON.stringify(closings));

      // 2. Limpiar actividades del día en local (caja a cero)
      localStorage.setItem(STORAGE_KEY_CASH, JSON.stringify([]));
      localStorage.setItem(STORAGE_KEY_LAST_CLOSING_AT, closing.closedAt);
      localStorage.removeItem(STORAGE_KEY_DELETED_CASH);
      this.clearTicketDay();

      // Mantener solo los alquileres que aún estén activos en curso para no cortar servicios.
      // Los tickets de bungee / palestra son del día: se van con el cierre aunque sigan "activos".
      const activeRentals = rentals.filter((r) => r.status === 'activo' && !isParkTicketRental(r));
      localStorage.setItem(STORAGE_KEY_RENTALS, JSON.stringify(activeRentals));

      // 3. Sincronizar Cierre con Supabase
      await this.pushDailyClosingToSupabase(closing);

      // 4. Limpiar en Supabase los movimientos de caja archivados y alquileres finalizados/cancelados
      const supabase = getSupabase();
      if (supabase) {
        try {
          if (movements.length > 0) {
            const mIds = movements.map((m) => m.id);
            await supabase.from('cash_movements').delete().in('id', mIds);
          }
          // Borrar cualquier movimiento previo al cierre (con margen de 5 min por desfase horario entre tablet/servidor)
          const safeUpperIso = new Date(now.getTime() + 5 * 60 * 1000).toISOString();
          await supabase.from('cash_movements').delete().lte('created_at', safeUpperIso);

          if (nonActiveRentals.length > 0) {
            const rIds = nonActiveRentals.map((r) => r.id);
            await supabase.from('rentals').delete().in('id', rIds);
          }
          // Borrar todos los alquileres finalizados o cancelados en Supabase para que nunca reaparezcan
          await supabase.from('rentals').delete().in('status', ['finalizado', 'cancelado']);
          // La numeración de tickets del día que se cerró
          if (ticketDayKeys.length > 0) {
            await supabase.from('app_settings').delete().in('key', ticketDayKeys);
          }
        } catch (e) {
          console.warn('Error limpiando movimientos archivados en Supabase:', e);
        }
      }

      this.notify();
      return closing;
    } finally {
      this.isClosingCash = false;
    }
  }

  public async resetToCleanState(): Promise<void> {
    const existingRentals = this.getRentals();
    const existingCash = this.getCashMovements();
    const existingClosings = this.getDailyClosings();
    const cleanUnits = this.getUnits().map((u) => ({
      ...u,
      status: 'disponible' as UnitStatus,
      currentRentalId: null,
    }));

    localStorage.setItem(STORAGE_KEY_UNITS, JSON.stringify(cleanUnits));
    localStorage.setItem(STORAGE_KEY_RENTALS, JSON.stringify([]));
    localStorage.setItem(STORAGE_KEY_CASH, JSON.stringify([]));
    localStorage.setItem(STORAGE_KEY_CLOSINGS, JSON.stringify([]));
    localStorage.setItem(STORAGE_KEY_RESERVATIONS, JSON.stringify([]));
    localStorage.removeItem(STORAGE_KEY_PENDING_RESERVATIONS);
    localStorage.removeItem(STORAGE_KEY_DELETED_CASH);
    this.clearTicketDay();
    this.notify();

    // Limpiar también en Supabase para que la sincronización en la nube no vuelva a traer el historial viejo
    const supabase = getSupabase();
    if (supabase) {
      try {
        // Liberar unidades primero
        for (const u of cleanUnits) {
          await supabase
            .from('units')
            .update({ status: 'disponible', current_rental_id: null })
            .eq('id', u.id);
        }

        // Borrar todos los movimientos de caja
        if (existingCash.length > 0) {
          await supabase.from('cash_movements').delete().in('id', existingCash.map((c) => c.id));
        }
        await supabase.from('cash_movements').delete().neq('id', '__none__');

        // Borrar todos los alquileres históricos y activos
        if (existingRentals.length > 0) {
          await supabase.from('rentals').delete().in('id', existingRentals.map((r) => r.id));
        }
        await supabase.from('rentals').delete().neq('id', '__none__');

        // Borrar todos los cierres diarios archivados
        if (existingClosings.length > 0) {
          await supabase.from('daily_closings').delete().in('id', existingClosings.map((c) => c.id));
        }
        await supabase.from('daily_closings').delete().neq('id', '__none__');

        // Borrar las reservas
        await supabase.from('app_settings').delete().like('key', `${RESERVA_PREFIX}%`);
        await supabase.from('app_settings').delete().like('key', `${TICKET_PREFIX}%`);
      } catch (e) {
        console.warn('Error limpiando historial en Supabase:', e);
      }
    }

    this.notify();
  }

  public resetToDefaultDemo(): void {
    this.resetToCleanState();
  }

  // Reservas pendientes de subir (creadas o cambiadas sin confirmación de Supabase)
  private getPendingReservationIds(): Set<string> {
    const raw = localStorage.getItem(STORAGE_KEY_PENDING_RESERVATIONS);
    return new Set(raw ? JSON.parse(raw) : []);
  }

  private setReservationPending(id: string, pending: boolean): void {
    const ids = this.getPendingReservationIds();
    if (pending) ids.add(id);
    else ids.delete(id);
    localStorage.setItem(STORAGE_KEY_PENDING_RESERVATIONS, JSON.stringify([...ids]));
  }

  private async pushReservationToSupabase(reservation: Reservation): Promise<void> {
    if (!isSupabaseConfigured()) return;
    this.setReservationPending(reservation.id, true);
    const supabase = getSupabase();
    if (!supabase) return;
    try {
      const { error } = await supabase.from('app_settings').upsert({
        key: RESERVA_PREFIX + reservation.id,
        value: JSON.stringify(reservation),
        updated_at: new Date().toISOString(),
      });
      if (error) {
        console.error('Error de Supabase al guardar la reserva:', error);
      } else {
        this.setReservationPending(reservation.id, false);
      }
    } catch (e) {
      console.warn('Supabase reservation sync warning:', e);
    }
  }

  // Numeración de tickets del día compartida entre dispositivos
  private ticketDayPushTimer: ReturnType<typeof setTimeout> | null = null;

  /** Lo de hoy: lo anterior al último cierre de caja ya no cuenta */
  private getTicketDay(): Record<string, TicketDayEntry> {
    const raw = localStorage.getItem(STORAGE_KEY_TICKET_DAY);
    const all: Record<string, TicketDayEntry> = raw ? JSON.parse(raw) : {};
    const lastClose = localStorage.getItem(STORAGE_KEY_LAST_CLOSING_AT);
    const closeMs = (lastClose && new Date(lastClose).getTime()) || 0;
    return Object.fromEntries(Object.entries(all).filter(([, e]) => new Date(e.at).getTime() > closeMs));
  }

  private getPendingTicketDayKeys(): Set<string> {
    const raw = localStorage.getItem(STORAGE_KEY_PENDING_TICKET_DAY);
    return new Set(raw ? JSON.parse(raw) : []);
  }

  private setTicketDayEntry(key: string, entry: TicketDayEntry): void {
    localStorage.setItem(STORAGE_KEY_TICKET_DAY, JSON.stringify({ ...this.getTicketDay(), [key]: entry }));
    if (!isSupabaseConfigured()) return;
    const pending = this.getPendingTicketDayKeys().add(key);
    localStorage.setItem(STORAGE_KEY_PENDING_TICKET_DAY, JSON.stringify([...pending]));
    // El número se escribe dígito a dígito: subir recién cuando se deja de tipear
    if (this.ticketDayPushTimer) clearTimeout(this.ticketDayPushTimer);
    this.ticketDayPushTimer = setTimeout(() => {
      this.ticketDayPushTimer = null;
      void this.pushTicketDayToSupabase();
    }, 500);
  }

  private async pushTicketDayToSupabase(): Promise<void> {
    const supabase = getSupabase();
    if (!supabase) return;
    const day = this.getTicketDay();
    const sent = [...this.getPendingTicketDayKeys()].filter((key) => day[key]);
    try {
      if (sent.length > 0) {
        const { error } = await supabase.from('app_settings').upsert(
          sent.map((key) => ({ key, value: JSON.stringify(day[key]), updated_at: new Date().toISOString() }))
        );
        if (error) {
          console.error('Error de Supabase al guardar la numeración de tickets:', error);
          return;
        }
      }
      // Sigue pendiente solo lo que cambió mientras se subía
      const now = this.getTicketDay();
      const left = [...this.getPendingTicketDayKeys()].filter((key) => now[key] && now[key].at !== day[key]?.at);
      localStorage.setItem(STORAGE_KEY_PENDING_TICKET_DAY, JSON.stringify(left));
    } catch (e) {
      console.warn('Supabase ticket day sync warning:', e);
    }
  }

  /** Junta lo de la nube con lo de este aparato; en cada dato gana el más nuevo. */
  private mergeTicketDay(rows: { key: string; value: string }[]): void {
    const merged = this.getTicketDay();
    rows.forEach((row) => {
      try {
        const remote = JSON.parse(row.value) as TicketDayEntry;
        const local = merged[row.key];
        if (!local || new Date(remote.at).getTime() > new Date(local.at).getTime()) merged[row.key] = remote;
      } catch {
        // fila ilegible: se ignora
      }
    });
    localStorage.setItem(STORAGE_KEY_TICKET_DAY, JSON.stringify(merged));
  }

  private clearTicketDay(): void {
    localStorage.removeItem(STORAGE_KEY_TICKET_DAY);
    localStorage.removeItem(STORAGE_KEY_PENDING_TICKET_DAY);
  }

  /** Pasa a la nube el número inicial y los anulados que habían quedado solo en este aparato */
  private migrateLegacyTicketDay(): void {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_TICKET_COUNTERS);
      const old: Partial<DailyTicketCounters> & { updatedAt?: string } = raw ? JSON.parse(raw) : {};
      const at = old.updatedAt;
      if (at) {
        (Object.keys(LEGACY_TICKET_START) as ParkTicketType[]).forEach((tipo) => {
          const numero = Number(localStorage.getItem(LEGACY_TICKET_START[tipo]));
          // Sin ventas de hoy puede ser un número de otro día
          if (numero > 0 && (old[tipo] ?? 0) > 0) this.setTicketDayEntry(`${TICKET_PREFIX}inicio:${tipo}`, { tipo, numero, at });
        });
        (Object.keys(QUICK_ITEM_CATEGORIES) as QuickItemKey[]).forEach((tipo) => {
          for (let i = 0; i < (old.anulados?.[tipo] ?? 0); i++) {
            this.setTicketDayEntry(`${TICKET_PREFIX}anulado:${tipo}-${new Date(at).getTime()}-${i}`, { tipo, at });
          }
        });
      }
    } catch {
      // datos viejos ilegibles: se descartan
    }
    localStorage.removeItem(STORAGE_KEY_TICKET_COUNTERS);
    Object.values(LEGACY_TICKET_START).forEach((key) => localStorage.removeItem(key));
  }

  // Precios compartidos entre dispositivos
  private pricesPushTimer: ReturnType<typeof setTimeout> | null = null;

  private buildSharedPrices(): SharedPrices {
    const categorias: Record<string, CategoryPrices> = {};
    this.getCategories().forEach((c) => {
      const prices: CategoryPrices = {};
      PRICE_FIELDS.forEach((f) => {
        const v = c[f];
        if (typeof v === 'number') prices[f] = v;
      });
      categorias[c.id] = prices;
    });
    return { categorias, tickets: this.getTicketPrices(), updatedAt: new Date().toISOString() };
  }

  /** ¿Este aparato tiene precios distintos de los de fábrica? */
  private hasCustomPrices(): boolean {
    if (localStorage.getItem(STORAGE_KEY_TICKET_PRICES)) {
      const t = this.getTicketPrices();
      const keys = Object.keys(DEFAULT_TICKET_PRICES) as (keyof TicketPrices)[];
      if (keys.some((k) => t[k] !== DEFAULT_TICKET_PRICES[k])) return true;
    }
    const defaults = new Map(INITIAL_CATEGORIES.map((c) => [c.id, c]));
    return this.getCategories().some((c) => {
      const ref = defaults.get(c.id);
      return !ref || PRICE_FIELDS.some((f) => (c[f] ?? null) !== (ref[f] ?? null));
    });
  }

  private schedulePricesPush(): void {
    if (!isSupabaseConfigured()) return;
    localStorage.setItem(STORAGE_KEY_PENDING_PRICES, '1');
    // Junta en una sola subida los cambios de varias categorías guardadas a la vez
    if (this.pricesPushTimer) clearTimeout(this.pricesPushTimer);
    this.pricesPushTimer = setTimeout(() => {
      this.pricesPushTimer = null;
      void this.pushPricesToSupabase();
    }, 300);
  }

  private async pushPricesToSupabase(): Promise<void> {
    const supabase = getSupabase();
    if (!supabase) return;
    try {
      const { error } = await supabase.from('app_settings').upsert({
        key: PRECIOS_KEY,
        value: JSON.stringify(this.buildSharedPrices()),
        updated_at: new Date().toISOString(),
      });
      if (error) {
        console.error('Error de Supabase al guardar los precios:', error);
      } else {
        localStorage.removeItem(STORAGE_KEY_PENDING_PRICES);
      }
    } catch (e) {
      console.warn('Supabase prices sync warning:', e);
    }
  }

  /** Aplica los precios de la nube a este aparato. Devuelve true si algo cambió. */
  private applySharedPrices(raw: string): boolean {
    let shared: Partial<SharedPrices>;
    try {
      shared = JSON.parse(raw);
    } catch {
      return false;
    }
    let changed = false;

    const remoteCats = shared.categorias;
    if (remoteCats) {
      let catsChanged = false;
      const categories = this.getCategories().map((c) => {
        const remote = remoteCats[c.id];
        if (!remote) return c;
        const next: Category = { ...c };
        PRICE_FIELDS.forEach((f) => {
          const v = remote[f];
          if (typeof v === 'number' && next[f] !== v) {
            next[f] = v;
            catsChanged = true;
          }
        });
        return next;
      });
      if (catsChanged) {
        localStorage.setItem(STORAGE_KEY_CATEGORIES, JSON.stringify(categories));
        changed = true;
      }
    }

    if (shared.tickets) {
      const current = JSON.stringify(this.getTicketPrices());
      const next = JSON.stringify({ ...DEFAULT_TICKET_PRICES, ...shared.tickets });
      if (current !== next) {
        localStorage.setItem(STORAGE_KEY_TICKET_PRICES, next);
        changed = true;
      }
    }
    return changed;
  }

  // Supabase Cloud Sync Methods (Non-blocking, local-first)
  private async pushUnitToSupabase(unit: Unit): Promise<void> {
    const supabase = getSupabase();
    if (!supabase) return;
    try {
      await supabase.from('units').upsert({
        id: unit.id,
        category_id: unit.categoryId,
        code_number: unit.codeNumber,
        name: unit.name,
        status: unit.status,
        current_rental_id: unit.currentRentalId || null,
        notes: unit.notes || null,
      });
    } catch (e) {
      console.warn('Supabase unit sync warning:', e);
    }
  }

  private async deleteUnitFromSupabase(unitId: string): Promise<void> {
    const supabase = getSupabase();
    if (!supabase) return;
    try {
      await supabase.from('units').delete().eq('id', unitId);
    } catch (e) {
      console.warn('Supabase unit delete warning:', e);
    }
  }

  private async pushRentalToSupabase(rental: Rental): Promise<void> {
    const supabase = getSupabase();
    if (!supabase) return;
    try {
      await supabase.from('rentals').upsert({
        id: rental.id,
        unit_id: rental.unitId,
        category_id: rental.categoryId,
        customer_name: rental.customerName,
        customer_phone: rental.customerPhone || null,
        start_time: rental.startTime,
        duration_minutes: rental.durationMinutes,
        expected_end_time: rental.expectedEndTime,
        actual_end_time: rental.actualEndTime || null,
        status: rental.status,
        doc_type: rental.docType,
        doc_locker: rental.docLocker,
        doc_photo_url: rental.docPhotoUrl || null,
        base_price: rental.basePrice,
        penalty_price: rental.penaltyPrice,
        discount: rental.discount,
        total_price: rental.totalPrice,
        payment_method: rental.paymentMethod,
        notes: rental.notes || null,
        created_at: rental.createdAt,
      });

      await supabase.from('units').update({
        status: rental.status === 'activo' ? 'alquilado' : 'disponible',
        current_rental_id: rental.status === 'activo' ? rental.id : null,
      }).eq('id', rental.unitId);
    } catch (e) {
      console.warn('Supabase rental sync warning:', e);
    }
  }

  private async pushCashToSupabase(cash: CashMovement): Promise<void> {
    const supabase = getSupabase();
    if (!supabase) return;
    try {
      const { error } = await supabase.from('cash_movements').upsert({
        id: cash.id,
        type: cash.type,
        category: cash.category,
        amount: cash.amount,
        payment_method: cash.paymentMethod,
        rental_id: cash.rentalId || null,
        description: cash.description,
        registered_by: cash.registeredBy,
        created_at: cash.createdAt,
      }, { onConflict: 'id' });
      if (error) {
        console.error('❌ Error de Supabase al guardar movimiento en cash_movements:', error);
      } else {
        this.clearCashPending(cash.id);
      }
    } catch (e) {
      console.warn('Supabase cash sync warning:', e);
    }
  }

  private async pushDailyClosingToSupabase(closing: DailyClosing): Promise<void> {
    const supabase = getSupabase();
    if (!supabase) return;
    try {
      const { error } = await supabase.from('daily_closings').upsert({
        id: closing.id,
        closed_at: closing.closedAt,
        closed_by: closing.closedBy,
        date_label: closing.dateLabel,
        total_rentals: closing.totalRentals,
        total_efectivo: closing.totalEfectivo,
        total_transferencia: closing.totalTransferencia,
        total_tarjeta: closing.totalTarjeta,
        total_ingresos: closing.totalIngresos,
        total_egresos: closing.totalEgresos,
        balance_neto: closing.balanceNeto,
        notes: closing.notes || null,
        movements_snapshot: closing.movementsSnapshot,
        rentals_snapshot: closing.rentalsSnapshot,
        created_at: closing.createdAt,
      });
      if (error) {
        console.error('❌ Error de Supabase al guardar en daily_closings:', error);
      }
    } catch (e) {
      console.warn('Error subiendo cierre a Supabase:', e);
    }
  }

  public async syncFromSupabase(silent = false): Promise<boolean> {
    const supabase = getSupabase();
    if (!supabase || this.isSyncing || this.isClosingCash) return false;
    this.isSyncing = true;
    // Copia de los precios de este aparato antes de que la tabla categories los pise
    const localPrices = this.buildSharedPrices();
    const localHasCustomPrices = this.hasCustomPrices();
    const ticketsBefore = this.ticketFingerprint();
    try {
      const [unitsRes, rentalsRes, cashRes, closingsRes, categoriesRes, reservasRes, preciosRes, ticketsRes] = await Promise.all([
        supabase.from('units').select('*'),
        supabase.from('rentals').select('*').order('created_at', { ascending: false }),
        supabase.from('cash_movements').select('*').order('created_at', { ascending: false }),
        supabase.from('daily_closings').select('*').order('closed_at', { ascending: false }),
        supabase.from('categories').select('*'),
        supabase.from('app_settings').select('key, value').like('key', `${RESERVA_PREFIX}%`),
        supabase.from('app_settings').select('value').eq('key', PRECIOS_KEY).maybeSingle(),
        supabase.from('app_settings').select('key, value').like('key', `${TICKET_PREFIX}%`),
      ]);

      if (cashRes.error) {
        console.error('❌ Error consultando cash_movements en Supabase:', cashRes.error);
      }
      if (closingsRes.error) {
        console.error('❌ Error consultando daily_closings en Supabase:', closingsRes.error);
      }

      let hasChanges = false;

      if (unitsRes.data && unitsRes.data.length > 0) {
        const remoteUnits: Unit[] = unitsRes.data.map((u: any) => ({
          id: u.id,
          categoryId: u.category_id,
          codeNumber: u.code_number,
          name: u.name,
          status: u.status,
          currentRentalId: u.current_rental_id || null,
          notes: u.notes || undefined,
        }));
        localStorage.setItem(STORAGE_KEY_UNITS, JSON.stringify(remoteUnits));
        hasChanges = true;
      }

      if (rentalsRes.data) {
        const remoteRentals: Rental[] = rentalsRes.data.map((r: any) => ({
          id: r.id,
          unitId: r.unit_id,
          categoryId: r.category_id,
          customerName: r.customer_name,
          customerPhone: r.customer_phone || undefined,
          startTime: r.start_time,
          durationMinutes: r.duration_minutes,
          expectedEndTime: r.expected_end_time,
          actualEndTime: r.actual_end_time || undefined,
          status: r.status,
          docType: r.doc_type,
          docLocker: r.doc_locker,
          docPhotoUrl: r.doc_photo_url || undefined,
          basePrice: Number(r.base_price),
          penaltyPrice: Number(r.penalty_price),
          discount: Number(r.discount),
          totalPrice: Number(r.total_price),
          paymentMethod: r.payment_method,
          notes: r.notes || undefined,
          createdAt: r.created_at,
        }));

        // Preserve local park ticket timers (Bungee/Palestra) that aren't in remote rentals
        const remoteIds = new Set(remoteRentals.map((r) => r.id));
        const localTicketRentals = this.getRentals().filter(
          (r) =>
            !remoteIds.has(r.id) &&
            r.status === 'activo' &&
            (r.id.startsWith('r-ticket-') || r.notes?.includes('[TICKET_PARQUE]'))
        );

        localStorage.setItem(
          STORAGE_KEY_RENTALS,
          JSON.stringify([...localTicketRentals, ...remoteRentals])
        );
        hasChanges = true;
      }

      if (cashRes.data && !cashRes.error) {
        const deletedIdsRaw = localStorage.getItem(STORAGE_KEY_DELETED_CASH);
        const deletedIds: Set<string> = new Set(deletedIdsRaw ? JSON.parse(deletedIdsRaw) : []);
        const storedLastClose = localStorage.getItem(STORAGE_KEY_LAST_CLOSING_AT);
        let latestCloseMs = storedLastClose ? new Date(storedLastClose).getTime() : 0;
        if (closingsRes.data && !closingsRes.error) {
          closingsRes.data.forEach((dc: any) => {
            const ms = new Date(dc.closed_at).getTime();
            if (!Number.isNaN(ms) && ms > latestCloseMs) latestCloseMs = ms;
          });
        }

        const remoteCash: CashMovement[] = cashRes.data
          .filter((c: any) => {
            if (deletedIds.has(c.id)) return false;
            if (latestCloseMs > 0 && c.created_at) {
              const mvMs = new Date(c.created_at).getTime();
              if (!Number.isNaN(mvMs) && mvMs <= latestCloseMs) return false;
            }
            return true;
          })
          .map((c: any) => ({
            id: c.id,
            type: c.type,
            category: c.category,
            amount: Number(c.amount),
            paymentMethod: c.payment_method,
            rentalId: c.rental_id || undefined,
            description: c.description,
            registeredBy: c.registered_by,
            createdAt: c.created_at,
          }));

        // Conservar los cobros locales cuya subida a Supabase falló o sigue en curso,
        // y reintentar subirlos (p. ej. si el alquiler todavía no existía en Supabase).
        const pendingIds = this.getPendingCashIds();
        const remoteCashIds = new Set(remoteCash.map((c) => c.id));
        const unsyncedLocal: CashMovement[] = [];
        if (pendingIds.size > 0) {
          const rawLocalCash = localStorage.getItem(STORAGE_KEY_CASH);
          const localCash: CashMovement[] = rawLocalCash ? JSON.parse(rawLocalCash) : [];
          localCash.forEach((m) => {
            if (!pendingIds.has(m.id)) return;
            if (remoteCashIds.has(m.id) || deletedIds.has(m.id)) {
              this.clearCashPending(m.id);
              return;
            }
            const mvMs = new Date(m.createdAt).getTime();
            if (latestCloseMs > 0 && !Number.isNaN(mvMs) && mvMs <= latestCloseMs) {
              this.clearCashPending(m.id);
              return;
            }
            unsyncedLocal.push(m);
          });
        }

        const mergedCash = [...unsyncedLocal, ...remoteCash].sort(
          (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        );
        localStorage.setItem(STORAGE_KEY_CASH, JSON.stringify(mergedCash));
        hasChanges = true;

        // Si otro aparato cerró la caja, borrar acá también lo del día anterior
        // (contadores de bungee, palestra, agua caliente y fundas, y los tickets de parque)
        this.purgeDailyItemsBefore(latestCloseMs);

        if (unsyncedLocal.length > 0) {
          setTimeout(() => {
            unsyncedLocal.forEach((m) => this.pushCashToSupabase(m));
          }, 0);
        }
      }

      if (closingsRes.data && !closingsRes.error) {
        const remoteClosings: DailyClosing[] = closingsRes.data.map((dc: any) => ({
          id: dc.id,
          closedAt: dc.closed_at,
          closedBy: dc.closed_by,
          dateLabel: dc.date_label,
          totalRentals: Number(dc.total_rentals),
          totalEfectivo: Number(dc.total_efectivo),
          totalTransferencia: Number(dc.total_transferencia),
          totalTarjeta: Number(dc.total_tarjeta),
          totalIngresos: Number(dc.total_ingresos),
          totalEgresos: Number(dc.total_egresos),
          balanceNeto: Number(dc.balance_neto),
          notes: dc.notes || undefined,
          movementsSnapshot: Array.isArray(dc.movements_snapshot) ? dc.movements_snapshot : [],
          rentalsSnapshot: Array.isArray(dc.rentals_snapshot) ? dc.rentals_snapshot : [],
          createdAt: dc.created_at,
        }));
        localStorage.setItem(STORAGE_KEY_CLOSINGS, JSON.stringify(remoteClosings));
        hasChanges = true;
      }

      if (reservasRes.data && !reservasRes.error) {
        // Las reservas que existían solo en este dispositivo (antes de guardarse en la nube)
        // se suben una única vez.
        if (!localStorage.getItem(STORAGE_KEY_RESERVATIONS_MIGRATED)) {
          this.getReservations().forEach((r) => this.setReservationPending(r.id, true));
          localStorage.setItem(STORAGE_KEY_RESERVATIONS_MIGRATED, '1');
        }

        const remoteReservations: Reservation[] = [];
        reservasRes.data.forEach((row: any) => {
          try {
            const r = JSON.parse(row.value);
            if (r && r.id) remoteReservations.push(r);
          } catch {}
        });

        // Lo que este dispositivo cambió y todavía no confirmó Supabase gana sobre la nube.
        const pendingIds = this.getPendingReservationIds();
        const localPending = this.getReservations().filter((r) => pendingIds.has(r.id));
        const localPendingIds = new Set(localPending.map((r) => r.id));
        pendingIds.forEach((id) => {
          if (!localPendingIds.has(id)) this.setReservationPending(id, false);
        });

        const merged = [
          ...localPending,
          ...remoteReservations.filter((r) => !localPendingIds.has(r.id)),
        ].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
        localStorage.setItem(STORAGE_KEY_RESERVATIONS, JSON.stringify(merged));
        hasChanges = true;

        if (localPending.length > 0) {
          setTimeout(() => {
            localPending.forEach((r) => this.pushReservationToSupabase(r));
          }, 0);
        }
      }

      if (categoriesRes.data && categoriesRes.data.length > 0) {
        // Enlazar con las tarifas oficiales base
        const idMap = new Map(INITIAL_CATEGORIES.map((c) => [c.id, c]));
        const slugMap = new Map(INITIAL_CATEGORIES.map((c) => [c.slug, c]));

        const remoteCategories: Category[] = categoriesRes.data.map((cat: any) => {
          const defaultRef = idMap.get(cat.id) || slugMap.get(cat.slug);

          // Si Supabase tiene columnas explícitas para tarifa dual las respeta, sino usa las oficiales fijadas
          const cash30 = cat.cash_rate_30m ? Number(cat.cash_rate_30m) : defaultRef?.cashRate30m ?? Number(cat.default_rate_30m) ?? 18000;
          const cash60 = cat.cash_rate_60m ? Number(cat.cash_rate_60m) : defaultRef?.cashRate60m ?? Number(cat.default_rate_60m) ?? 32000;
          const dig30 = cat.digital_rate_30m ? Number(cat.digital_rate_30m) : defaultRef?.digitalRate30m ?? defaultRef?.defaultRate30m ?? cash30;
          const dig60 = cat.digital_rate_60m ? Number(cat.digital_rate_60m) : defaultRef?.digitalRate60m ?? defaultRef?.defaultRate60m ?? cash60;

          return {
            id: cat.id,
            name: cat.name,
            slug: cat.slug,
            icon: cat.icon,
            color: cat.color,
            defaultRate30m: cash30,
            defaultRate60m: cash60,
            cashRate30m: cash30,
            cashRate60m: cash60,
            digitalRate30m: dig30,
            digitalRate60m: dig60,
            penaltyRate10Min: Number(cat.penalty_rate_10min) || defaultRef?.penaltyRate10Min || 0,
            penaltyRatePerMin: cat.penalty_rate_per_min ? Number(cat.penalty_rate_per_min) : defaultRef?.penaltyRatePerMin,
            pricingMode: defaultRef?.pricingMode,
            requiresDni: defaultRef?.requiresDni,
            isActive: Boolean(cat.is_active),
          };
        });
        localStorage.setItem(STORAGE_KEY_CATEGORIES, JSON.stringify(remoteCategories));
        hasChanges = true;
      }

      // Ensure new catalog categories (SUP, Sombrilla, Reposera) and units are preserved & synced
      this.ensureDefaultCatalogPresent(true);

      // Precios compartidos: lo que este aparato cambió y no subió todavía gana; si no, manda la nube.
      if (preciosRes.error) {
        // No se pudo leer la nube: conservar los precios de este aparato
        this.applySharedPrices(JSON.stringify(localPrices));
      } else if (localStorage.getItem(STORAGE_KEY_PENDING_PRICES)) {
        this.applySharedPrices(JSON.stringify(localPrices));
        setTimeout(() => void this.pushPricesToSupabase(), 0);
      } else if (preciosRes.data?.value) {
        this.applySharedPrices(preciosRes.data.value);
      } else if (localHasCustomPrices) {
        // Todavía no hay precios en la nube: subir los que se cambiaron en este aparato.
        this.applySharedPrices(JSON.stringify(localPrices));
        this.schedulePricesPush();
      }

      if (ticketsRes.data && !ticketsRes.error) this.mergeTicketDay(ticketsRes.data);
      if (this.getPendingTicketDayKeys().size > 0 && !this.ticketDayPushTimer) {
        setTimeout(() => void this.pushTicketDayToSupabase(), 0);
      }

      this.lastSyncTime = new Date();
      // La consulta de cada 10 s es silenciosa, salvo que otro aparato haya movido la caja o los tickets
      if ((hasChanges && !silent) || this.ticketFingerprint() !== ticketsBefore) {
        this.notify(true);
      }
      return true;
    } catch (e) {
      console.warn('Error syncing from Supabase:', e);
      return false;
    } finally {
      this.isSyncing = false;
    }
  }

  private ticketFingerprint(): string {
    return JSON.stringify([this.getCashMovements().map((m) => m.id), Object.entries(this.getTicketDay()).sort()]);
  }

  public getLastSyncTime(): Date | null {
    return this.lastSyncTime;
  }

  public isCloudConnected(): boolean {
    return isSupabaseConfigured();
  }

  // Helpers
  public getUnitCode(unitId: string): string {
    const unit = this.getUnits().find((u) => u.id === unitId);
    return unit ? unit.codeNumber : 'Unidad';
  }

  public getCategory(categoryId: string): Category | undefined {
    return this.getCategories().find((c) => c.id === categoryId);
  }

  // Ticket & Quick-Sale Prices (Bungee, Palestra, Agua Caliente, Bolsa para Celular)
  public getTicketPrices(): TicketPrices {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_TICKET_PRICES);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<TicketPrices>;
        return {
          bungee: Math.max(0, Number(parsed.bungee) || DEFAULT_TICKET_PRICES.bungee),
          palestra: Math.max(0, Number(parsed.palestra) || DEFAULT_TICKET_PRICES.palestra),
          aguaCaliente: Math.max(0, Number(parsed.aguaCaliente) || DEFAULT_TICKET_PRICES.aguaCaliente),
          bolsaCelular: Math.max(0, Number(parsed.bolsaCelular) || DEFAULT_TICKET_PRICES.bolsaCelular),
        };
      }
    } catch {
      /* ignore parse errors */
    }
    return { ...DEFAULT_TICKET_PRICES };
  }

  public updateTicketPrices(prices: TicketPrices): TicketPrices {
    const next: TicketPrices = {
      bungee: Math.max(0, Math.round(Number(prices.bungee) || 0)),
      palestra: Math.max(0, Math.round(Number(prices.palestra) || 0)),
      aguaCaliente: Math.max(0, Math.round(Number(prices.aguaCaliente) || 0)),
      bolsaCelular: Math.max(0, Math.round(Number(prices.bolsaCelular) || 0)),
    };
    localStorage.setItem(STORAGE_KEY_TICKET_PRICES, JSON.stringify(next));
    this.schedulePricesPush();
    this.notify();
    return next;
  }

  /** Vendidos hoy (bungee, palestra, agua caliente, fundas): salen de los cobros de la caja, que comparten todos los aparatos */
  public getTicketCounters(): DailyTicketCounters {
    const counters: DailyTicketCounters = { bungee: 0, palestra: 0, aguaCaliente: 0, bolsaCelular: 0, anulados: {} };
    const types = Object.keys(QUICK_ITEM_CATEGORIES) as QuickItemKey[];
    this.getCashMovements().forEach((m) => {
      const type = m.type === 'ingreso_alquiler' && types.find((t) => QUICK_ITEM_CATEGORIES[t].includes(m.category));
      if (type) counters[type] += 1;
    });
    Object.entries(this.getTicketDay()).forEach(([key, { tipo }]) => {
      if (key.startsWith(`${TICKET_PREFIX}anulado:`)) counters.anulados![tipo] = (counters.anulados![tipo] ?? 0) + 1;
    });
    return counters;
  }

  /**
   * Cobro de una actividad con monto libre (Paseo en lancha, Rafting).
   * Va a la caja del día y a la pestaña OTROS del Excel; si se borra el
   * movimiento de la caja, la fila del Excel se borra con él.
   */
  public addActivitySale(
    label: 'Paseo en lancha' | 'Rafting',
    amount: number,
    paymentMethod: PaymentMethod = 'efectivo',
    extra?: { pax?: number; ninos?: number; nombre?: string; traslado?: boolean }
  ): CashMovement | null {
    const value = Math.round(Number(amount) || 0);
    if (value <= 0) return null;

    const pax = extra?.pax && extra.pax > 0 ? Math.round(extra.pax) : 0;
    const ninos = extra?.ninos && extra.ninos > 0 ? Math.round(extra.ninos) : 0;
    const nombre = extra?.nombre?.trim() || '';
    const hasTraslado = typeof extra?.traslado === 'boolean';
    const paxText = pax ? `${pax} pax${ninos ? ` + ${ninos} ${ninos === 1 ? 'niño' : 'niños'}` : ''}` : '';
    const who =
      (nombre ? ` · ${nombre}` : '') +
      (paxText ? ` (${paxText}${hasTraslado ? (extra!.traslado ? ', con traslado' : ', sin traslado') : ''})` : '');

    // Total por pasajeros; lo que falta lo paga el cliente a Pomelos (rafting) o al de la lancha
    const sheetExtra: Record<string, string | number> = {};
    const total =
      label === 'Rafting'
        ? pax && hasTraslado
          ? raftingTotal(pax, extra!.traslado!)
          : 0
        : pax || ninos
          ? lanchaTotal(pax, ninos)
          : 0;
    if (total) {
      sheetExtra.total = total;
      sheetExtra.resta = Math.max(0, total - value);
    }
    // Un chiquito cuenta como medio pasajero (en la planilla: 2 y medio = 2.5)
    if (pax || ninos) sheetExtra.pax = pax + ninos * 0.5;
    if (hasTraslado) sheetExtra.traslado = extra!.traslado ? 'con traslado' : 'sin traslado';

    const movement = this.addCashMovement({
      type: 'ingreso_alquiler',
      category: label,
      amount: value,
      paymentMethod,
      description: `${label}${who} ($${value.toLocaleString('es-AR')})`,
      registeredBy: 'Operador',
    });

    googleSheetsService.syncQuickSaleCreate({
      id: movement.id,
      // "Rafting x3" / "Paseo en lancha x3": la planilla toma los pasajeros del "x3"
      tipoLabel: pax ? `${label} x${pax}` : label,
      customerLabel: nombre || label,
      extra: sheetExtra,
      amount: value,
      paymentMethod,
      createdAt: movement.createdAt,
    });

    return movement;
  }

  /** Números entregados hoy: los vendidos más los anulados del medio */
  private issuedTickets(counters: DailyTicketCounters, type: QuickItemKey): number {
    return counters[type] + (counters.anulados?.[type] ?? 0);
  }

  /** Últimos tickets o ventas de hoy, del más nuevo al más viejo */
  public getRecentTickets(type: QuickItemKey, limit = 5): RecentTicket[] {
    const start = type === 'bungee' || type === 'palestra' ? this.getTicketStartNumber(type) : null;
    const rentalsById = new Map(this.getRentals().map((r) => [r.id, r]));

    return this.getCashMovements()
      .filter((m) => m.type === 'ingreso_alquiler' && QUICK_ITEM_CATEGORIES[type].includes(m.category))
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, limit)
      .map((m) => {
        const n = ticketNumberOf(m);
        const rental = rentalsById.get(m.id);
        // El mismo número que muestra la tarjeta en la cola
        const cardNumber = rental?.customerName.match(/(N°|#)\d+$/)?.[0];
        let estado: RecentTicket['estado'];
        if (type === 'palestra') {
          if (rental?.status !== 'activo') estado = 'terminado';
          else estado = rental.notes?.includes('[ESPERANDO_INICIO]') ? 'espera' : 'curso';
        }
        return {
          id: m.id,
          numero: cardNumber ?? (n === null ? m.category : start ? `N°${start + n - 1}` : `#${n}`),
          createdAt: m.createdAt,
          paymentMethod: m.paymentMethod,
          amount: m.amount,
          estado,
        };
      });
  }

  /** Últimos cobros de hoy de lancha o rafting, del más nuevo al más viejo */
  public getRecentActivitySales(label: 'Paseo en lancha' | 'Rafting', limit = 5): RecentTicket[] {
    return this.getCashMovements()
      .filter((m) => m.type === 'ingreso_alquiler' && m.category === label)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, limit)
      .map((m) => ({
        id: m.id,
        // "Rafting · Bruno (2 pax, sin traslado) ($50.000)" -> "Bruno (2 pax, sin traslado)"
        numero: m.description.replace(`${label} · `, '').replace(/\s*\(\$[\d.,]+\)$/, ''),
        createdAt: m.createdAt,
        paymentMethod: m.paymentMethod,
        amount: m.amount,
      }));
  }

  /**
   * Si el cobro que se borra es de un ticket que no era el último, su número queda gastado
   * para que el próximo no repita uno ya entregado.
   */
  private keepCancelledNumber(movement: CashMovement): void {
    const tipo = (Object.keys(QUICK_ITEM_CATEGORIES) as QuickItemKey[]).find((key) =>
      QUICK_ITEM_CATEGORIES[key].includes(movement.category)
    );
    if (!tipo || movement.type !== 'ingreso_alquiler') return;
    if (ticketNumberOf(movement) === this.issuedTickets(this.getTicketCounters(), tipo)) return;
    this.setTicketDayEntry(`${TICKET_PREFIX}anulado:${movement.id}`, { tipo, at: new Date().toISOString() });
  }

  /** Anula un ticket o venta rápida puntual: lo saca de la cola, de la caja, del contador y del Excel. */
  public cancelTicket(movementId: string): boolean {
    const movement = this.getCashMovements().find((m) => m.id === movementId);
    const type = (Object.keys(QUICK_ITEM_CATEGORIES) as QuickItemKey[]).find(
      (key) => movement && QUICK_ITEM_CATEGORIES[key].includes(movement.category)
    );
    if (!movement || !type) return false;

    const rentals = this.getRentals().filter((r) => r.id !== movementId);
    localStorage.setItem(STORAGE_KEY_RENTALS, JSON.stringify(rentals));
    void this.deleteCashMovement(movementId);
    return true;
  }

  /** Vende un ticket o producto rápido: un cobro en la caja (también a $0) y su fila en el Excel */
  public sellTicket(type: QuickItemKey, paymentMethod: PaymentMethod = 'efectivo'): void {
    const metaMap: Record<
      QuickItemKey,
      { label: string; sheetTipo: string; isParkTicket: boolean; categoryId: string; unitId: string }
    > = {
      bungee: {
        label: 'Bungee',
        sheetTipo: 'Bungee',
        isParkTicket: true,
        categoryId: 'c-bungee',
        unitId: 'u-bungee',
      },
      palestra: {
        label: 'Palestra',
        sheetTipo: 'Palestra',
        isParkTicket: true,
        categoryId: 'c-palestra',
        unitId: 'u-palestra',
      },
      aguaCaliente: {
        label: 'Agua Caliente',
        sheetTipo: 'Agua Caliente',
        isParkTicket: false,
        categoryId: 'c-agua-caliente',
        unitId: 'u-agua-caliente',
      },
      bolsaCelular: {
        label: 'Funda',
        sheetTipo: 'Funda',
        isParkTicket: false,
        categoryId: 'c-bolsa-celular',
        unitId: 'u-bolsa-celular',
      },
    };

    const meta = metaMap[type];
    const price = this.getTicketPrices()[type];
    const durationMinutes = 10;

    const ticketNumber = this.issuedTickets(this.getTicketCounters(), type) + 1;
    const now = new Date();
    const movement = this.addCashMovement({
      type: 'ingreso_alquiler',
      category: meta.label,
      amount: price,
      paymentMethod,
      description: `${meta.isParkTicket ? 'Ticket' : 'Venta'} ${meta.label} #${ticketNumber} ($${price.toLocaleString('es-AR')})`,
      registeredBy: 'Operador',
    });

    if (meta.isParkTicket) {
      const ticketRental: Rental = {
        id: movement.id,
        unitId: meta.unitId,
        categoryId: meta.categoryId,
        customerName: this.ticketCustomerName(type, meta.label, ticketNumber),
        startTime: now.toISOString(),
        durationMinutes,
        expectedEndTime: new Date(now.getTime() + durationMinutes * 60 * 1000).toISOString(),
        status: 'activo',
        docType: 'Otro',
        docLocker: 'Ticket de Parque',
        basePrice: price,
        penaltyPrice: 0,
        discount: 0,
        totalPrice: price,
        paymentMethod,
        notes: '[ESPERANDO_INICIO] [TICKET_PARQUE]',
        createdAt: now.toISOString(),
      };

      // El bungee solo suma a la caja y al Excel; la palestra además tiene tarjeta con reloj
      if (type === 'palestra') {
        const rentals = this.getRentals();
        rentals.unshift(ticketRental);
        localStorage.setItem(STORAGE_KEY_RENTALS, JSON.stringify(rentals));
        this.notify();
      }
      googleSheetsService.syncRentalCreate(ticketRental);
    } else {
      // Venta directa (Agua Caliente / Funda): NO crea tarjeta de alquiler ni reloj
      googleSheetsService.syncQuickSaleCreate({
        id: movement.id,
        tipoLabel: meta.sheetTipo,
        customerLabel: `${meta.label} #${ticketNumber}`,
        amount: price,
        paymentMethod,
        createdAt: now.toISOString(),
      });
    }
  }

  /** Primer ticket físico de hoy de bungee o palestra (null si no se cargó) */
  public getTicketStartNumber(type: ParkTicketType): number | null {
    return this.getTicketDay()[`${TICKET_PREFIX}inicio:${type}`]?.numero || null;
  }

  public setTicketStartNumber(type: ParkTicketType, value: number | null): void {
    this.setTicketDayEntry(`${TICKET_PREFIX}inicio:${type}`, {
      tipo: type,
      numero: value && value > 0 ? Math.round(value) : null,
      at: new Date().toISOString(),
    });
    this.notify();
  }

  /** "Ticket Bungee N°57" si se cargó el primer número del día; si no, "Ticket Bungee #2" */
  private ticketCustomerName(type: QuickItemKey, label: string, countToday: number): string {
    const start = type === 'bungee' || type === 'palestra' ? this.getTicketStartNumber(type) : null;
    return start ? `Ticket ${label} N°${start + countToday - 1}` : `Ticket ${label} #${countToday}`;
  }

  /** Al cerrar caja: una fila en BUNGY / MURO con NUMERO INICIO, ULTIMO NUMERO y la cantidad del día */
  private syncTicketDayClose(type: ParkTicketType, now: Date, movements: CashMovement[]): void {
    const counters = this.getTicketCounters();
    const cant = counters[type];
    if (cant <= 0) return;
    const issued = this.issuedTickets(counters, type);
    const start = this.getTicketStartNumber(type);
    // Cuántos tickets y cuánta plata en efectivo y por MP / tarjeta (de la caja que se está cerrando)
    const sales = movements.filter(
      (m) => m.type === 'ingreso_alquiler' && QUICK_ITEM_CATEGORIES[type].includes(m.category)
    );
    const cash = sales.filter((m) => m.paymentMethod === 'efectivo');
    const digital = sales.filter((m) => m.paymentMethod !== 'efectivo');
    const sum = (list: CashMovement[]) => list.reduce((t, m) => t + (Number(m.amount) || 0), 0);
    googleSheetsService.syncTicketDayClose({
      id: `${type}-cierre-${now.getTime()}`,
      tipo: type === 'bungee' ? 'Bungee' : 'Palestra',
      cantidad: cant,
      anulados: issued - cant,
      numeroInicio: start,
      // Como en la planilla: ULTIMO NUMERO - NUMERO INICIO = CANT. BUNGY (56 a 58 = 2)
      ultimoNumero: start ? start + issued : null,
      efectivoCant: cash.length,
      efectivoMonto: sum(cash),
      mpCant: digital.length,
      mpMonto: sum(digital),
      createdAt: now.toISOString(),
    });
  }

  /**
   * Borra los tickets de parque creados antes de un cierre de caja y anota el cierre,
   * que deja en cero los contadores. Sirve para los aparatos que no hicieron el cierre.
   */
  private purgeDailyItemsBefore(closeMs: number): boolean {
    if (!closeMs || Number.isNaN(closeMs)) return false;
    let changed = false;

    const stored = localStorage.getItem(STORAGE_KEY_LAST_CLOSING_AT);
    const storedMs = stored ? new Date(stored).getTime() : 0;
    if (!storedMs || Number.isNaN(storedMs) || closeMs > storedMs) {
      localStorage.setItem(STORAGE_KEY_LAST_CLOSING_AT, new Date(closeMs).toISOString());
    }

    const rentals = this.getRentals();
    const kept = rentals.filter((r) => {
      if (!isParkTicketRental(r)) return true;
      const createdMs = new Date(r.createdAt || r.startTime).getTime();
      return Number.isNaN(createdMs) || createdMs > closeMs;
    });
    if (kept.length !== rentals.length) {
      localStorage.setItem(STORAGE_KEY_RENTALS, JSON.stringify(kept));
      changed = true;
    }

    return changed;
  }
}

const GROUP_TAG = /\s*\[GRUPO:([^\]]+)\]/;

/** Marca para las notas de los alquileres que se cobraron juntos (las notas ya se sincronizan entre aparatos) */
export function newRentalGroupTag(): string {
  return `[GRUPO:g${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}]`;
}

/** Grupo al que pertenece el alquiler, si se cobró junto con otros */
export function getRentalGroupId(rental: Rental): string | null {
  return rental.notes?.match(GROUP_TAG)?.[1] ?? null;
}

/** Ticket de bungee o palestra, los que se cargan desde el panel de tickets */
function isParkTicketRental(r: Rental): boolean {
  return (
    r.id.startsWith('r-ticket-') ||
    Boolean(r.notes?.includes('[TICKET_PARQUE]')) ||
    r.categoryId === 'c-bungee' ||
    r.categoryId === 'c-palestra'
  );
}

export const dataService = new DataService();
