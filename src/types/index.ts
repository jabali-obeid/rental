export type UnitStatus = 'disponible' | 'alquilado' | 'mantenimiento' | 'baja';
export type RentalStatus = 'activo' | 'finalizado' | 'cancelado';
export type PaymentMethod = 'efectivo' | 'transferencia' | 'tarjeta' | 'mixto';
export type DocType = 'DNI' | 'Licencia' | 'Pasaporte' | 'Cédula' | 'Llaves' | 'Otro';
export type CashMovementType = 'ingreso_alquiler' | 'ingreso_recargo' | 'egreso_gasto' | 'apertura_caja' | 'cierre_caja';

export type CategoryPricingMode = 'standard' | 'hourly_linear' | 'daily';

export interface Category {
  id: string;
  name: string;
  slug: string;
  icon: string; // 'Car' | 'Ship' | 'Zap' | 'Users' | 'Bike' | 'Waves' | 'Umbrella' | 'Armchair'
  color: string;
  defaultRate30m: number; // Base fallback rate
  defaultRate60m: number;
  cashRate30m?: number; // Tarifa Efectivo 30m
  cashRate60m?: number; // Tarifa Efectivo 60m
  digitalRate30m?: number; // Tarifa Transferencia / Tarjeta 30m
  digitalRate60m?: number; // Tarifa Transferencia / Tarjeta 60m
  penaltyRate10Min: number; // Late fee charged per 10-minute block
  penaltyRatePerMin?: number;
  pricingMode?: CategoryPricingMode;
  requiresDni?: boolean;
  isActive: boolean;
}

export interface Unit {
  id: string;
  categoryId: string;
  codeNumber: string;
  name: string;
  status: UnitStatus;
  currentRentalId?: string | null;
  notes?: string;
}

export interface Rental {
  id: string;
  unitId: string;
  categoryId: string;
  customerName: string;
  customerPhone?: string;
  startTime: string; // ISO string
  durationMinutes: number;
  expectedEndTime: string; // ISO string
  actualEndTime?: string | null;
  status: RentalStatus;
  docType: DocType;
  docLocker: string; // E.g., 'Casillero 03', 'Sobre B-1'
  docPhotoUrl?: string; // Optional camera capture base64/url
  basePrice: number;
  penaltyPrice: number;
  discount: number;
  totalPrice: number;
  paymentMethod: PaymentMethod;
  paymentDetails?: {
    efectivo?: number;
    transferencia?: number;
    tarjeta?: number;
  };
  notes?: string;
  createdAt: string;
}

export interface CashMovement {
  id: string;
  type: CashMovementType;
  category: string;
  amount: number;
  paymentMethod: PaymentMethod;
  rentalId?: string | null;
  description: string;
  registeredBy: string;
  createdAt: string;
}

export interface RentalCategoryBreakdownItem {
  categoryId: string;
  categoryName: string;
  count: number;
  totalAmount: number;
  color: string;
}

export interface CashShiftSummary {
  totalEfectivo: number;
  totalTransferencia: number;
  totalTarjeta: number;
  totalIngresos: number;
  totalEgresos: number;
  balanceNeto: number;
  countAlquileres: number;
  rentalsByCategory: RentalCategoryBreakdownItem[];
}

export interface DailyClosing {
  id: string;
  closedAt: string;
  closedBy: string;
  dateLabel: string;
  totalRentals: number;
  totalEfectivo: number;
  totalTransferencia: number;
  totalTarjeta: number;
  totalIngresos: number;
  totalEgresos: number;
  balanceNeto: number;
  notes?: string;
  movementsSnapshot: CashMovement[];
  rentalsSnapshot: Rental[];
  createdAt: string;
}

export type ReservationStatus = 'pendiente' | 'despachado' | 'cancelado';

export interface Reservation {
  id: string;
  unitId: string;
  categoryId: string;
  customerName: string;
  customerPhone?: string;
  durationMinutes: number;
  basePrice: number;
  totalPrice: number;
  paymentMethod: PaymentMethod;
  docType: DocType;
  docLocker: string;
  status: ReservationStatus;
  createdAt: string;
  dispatchedAt?: string;
}

export type QuickItemKey = 'bungee' | 'palestra' | 'aguaCaliente' | 'bolsaCelular';

export interface DailyTicketCounters {
  bungee: number;
  palestra: number;
  aguaCaliente: number;
  bolsaCelular: number;
  /** Anulados que no eran el último: ya no cuentan como vendidos, pero su número no se repite */
  anulados?: Partial<Record<QuickItemKey, number>>;
  updatedAt: string;
}

export interface TicketPrices {
  bungee: number;
  palestra: number;
  aguaCaliente: number;
  bolsaCelular: number;
}

