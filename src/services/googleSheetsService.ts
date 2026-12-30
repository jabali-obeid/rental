import { Category, Rental } from '../types';
import { isSupabaseConfigured } from './supabaseClient';

const STORAGE_KEY_GSHEETS_URL = 'rentflow_gsheets_webhook_url';
const DEFAULT_GSHEETS_WEBHOOK_URL =
  'https://script.google.com/macros/s/AKfycbzId2G20G0h5sZVOTSnpvALIZI9g6S4PO0wkaTr384H7TbheBjcri_zJ9WGs-cTP5MSBg/exec';

export interface SheetTarget {
  sheetName: string;
  tipoLabel: string;
}

export function getGoogleSheetsWebhookUrl(): string {
  const stored = localStorage.getItem(STORAGE_KEY_GSHEETS_URL);
  if (stored && stored.trim()) return stored.trim();
  const envUrl = import.meta.env.VITE_GSHEETS_WEBHOOK_URL;
  if (typeof envUrl === 'string' && envUrl.trim()) return envUrl.trim();
  return DEFAULT_GSHEETS_WEBHOOK_URL;
}

export function saveGoogleSheetsWebhookUrl(url: string): void {
  const clean = url.trim();
  if (clean) {
    localStorage.setItem(STORAGE_KEY_GSHEETS_URL, clean);
  } else {
    localStorage.removeItem(STORAGE_KEY_GSHEETS_URL);
  }
}

export function isGoogleSheetsConfigured(): boolean {
  return getGoogleSheetsWebhookUrl().startsWith('https://script.google.com/');
}

function formatDateDDMM(isoDate?: string): string {
  const d = isoDate ? new Date(isoDate) : new Date();
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  return `${day}/${month}`;
}

function formatTimeHHMM(isoDate?: string): string {
  if (!isoDate) return '';
  const d = new Date(isoDate);
  const hours = String(d.getHours()).padStart(2, '0');
  const mins = String(d.getMinutes()).padStart(2, '0');
  return `${hours}:${mins}`;
}

function normalizeText(value?: string): string {
  return (value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

export function resolveSheetTarget(category?: Category, rental?: Rental): SheetTarget {
  const slug = normalizeText(category?.slug);
  const id = normalizeText(category?.id || rental?.categoryId);
  const name = normalizeText(category?.name);

  if (id.includes('bungee') || name.includes('bungee')) {
    return {
      sheetName: 'OTROS',
      tipoLabel: 'Bungee',
    };
  }

  if (id.includes('palestra') || name.includes('palestra')) {
    return {
      sheetName: 'OTROS',
      tipoLabel: 'Palestra',
    };
  }

  if (id.includes('agua') || name.includes('agua caliente')) {
    return {
      sheetName: 'OTROS',
      tipoLabel: 'Agua Caliente',
    };
  }

  if (id.includes('bolsa') || name.includes('bolsa') || name.includes('funda')) {
    return {
      sheetName: 'OTROS',
      tipoLabel: 'Funda',
    };
  }

  if (slug.includes('sombrilla') || id.includes('sombrilla') || name.includes('sombrilla')) {
    return {
      sheetName: 'OTROS',
      tipoLabel: 'Sombrilla (Día)',
    };
  }

  if (slug.includes('reposera') || id.includes('reposera') || name.includes('reposera')) {
    return {
      sheetName: 'OTROS',
      tipoLabel: 'Reposera (Día)',
    };
  }

  if (slug.includes('remo') || id.includes('remo') || name.includes('remo')) {
    return {
      sheetName: 'OTROS',
      tipoLabel: 'Remo (Día)',
    };
  }

  if (slug.includes('chaleco') || id.includes('chaleco') || name.includes('chaleco')) {
    return {
      sheetName: 'OTROS',
      tipoLabel: 'Chaleco (Día)',
    };
  }

  if (slug === 'sup' || id === 'c-sup' || name === 'sup' || name.includes('stand up')) {
    return {
      sheetName: 'SUP',
      tipoLabel: 'SUP',
    };
  }

  if (slug.includes('carrito') || id.includes('carrito') || name.includes('carrito')) {
    const isDoble = slug.includes('doble') || id.includes('doble') || name.includes('doble');
    return {
      sheetName: 'CARROS',
      tipoLabel: isDoble ? 'doble' : 'simple',
    };
  }

  if (slug.includes('karting') || id.includes('karting') || name.includes('karting')) {
    return {
      sheetName: 'KARTING',
      tipoLabel: 'simple',
    };
  }

  if (slug.includes('monopatin') || id.includes('monopatin') || name.includes('monopat')) {
    return {
      sheetName: 'MONOPATIN',
      tipoLabel: 'x1',
    };
  }

  if (slug.includes('kayak') || id.includes('kayak') || name.includes('kayak')) {
    const isDoble = slug.includes('doble') || id.includes('doble') || name.includes('doble');
    const isTriple = slug.includes('triple') || id.includes('triple') || name.includes('triple');
    return {
      sheetName: 'KAYAK',
      tipoLabel: isTriple ? 'triple' : isDoble ? 'doble' : 'simple',
    };
  }

  return {
    sheetName: 'OTROS',
    tipoLabel: category?.name || 'otro',
  };
}

export function inferSheetNameFromText(text?: string): string {
  const norm = normalizeText(text);
  if (norm.includes('carrito') || norm.includes('cs-') || norm.includes('cd-')) return 'CARROS';
  if (norm.includes('karting') || norm.includes('k-')) return 'KARTING';
  if (norm.includes('monopat') || norm.includes('mp-')) return 'MONOPATIN';
  if (norm.includes('kayak') || norm.includes('ks-') || norm.includes('kd-') || norm.includes('kt-') || norm.includes('ky-')) return 'KAYAK';
  if (norm.includes('sup')) return 'SUP';
  return 'OTROS';
}

function mapPaymentColumns(method: Rental['paymentMethod']): { ef: string; mp: string } {
  if (method === 'efectivo') return { ef: 'ef', mp: '' };
  if (method === 'tarjeta') return { ef: '', mp: 'tar' };
  if (method === 'mixto') return { ef: 'ef', mp: 'mp' };
  return { ef: '', mp: 'mp' };
}

/** Último envío en curso de cada alquiler o venta */
const pendingByRow = new Map<string, Promise<boolean>>();

/**
 * Los envíos de una misma fila salen de a uno y en orden: si se toca rápido +1 y −1, o se cambia
 * dos veces el medio de pago, el Excel tiene que quedar con lo último y no con lo que llegó último.
 */
function sendToAppsScript(
  payload: Record<string, unknown>,
  options: { allowInLocalMode?: boolean } = {}
): Promise<boolean> {
  const rowId = typeof payload.rentalId === 'string' ? payload.rentalId : '';
  if (!rowId) return postToAppsScript(payload, options);

  const previous = pendingByRow.get(rowId);
  const current = previous
    ? previous.then(() => postToAppsScript(payload, options))
    : postToAppsScript(payload, options);
  pendingByRow.set(rowId, current);
  void current.then(() => {
    if (pendingByRow.get(rowId) === current) pendingByRow.delete(rowId);
  });
  return current;
}

async function postToAppsScript(
  payload: Record<string, unknown>,
  options: { allowInLocalMode?: boolean }
): Promise<boolean> {
  const url = getGoogleSheetsWebhookUrl();
  if (!url) return false;
  // En Modo Local (sin Supabase) no se escribe en la planilla real: así las pruebas
  // y los dispositivos sin conectar no dejan filas falsas.
  if (!options.allowInLocalMode && !isSupabaseConfigured()) return false;

  try {
    // Google Apps Script Web Apps require text/plain + no-cors from browser PWAs
    // to avoid CORS preflight failures on redirect.
    await fetch(url, {
      method: 'POST',
      mode: 'no-cors',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
      },
      body: JSON.stringify(payload),
    });
    return true;
  } catch (err) {
    console.warn('[GoogleSheetsSync] Error enviando datos a Apps Script:', err);
    return false;
  }
}

export interface ClosingSheetPayload {
  closingId: string;
  fecha: string;
  hora: string;
  operador: string;
  alquileres: number;
  carritos: number;
  detalleAlquileres: string;
  ventas: number;
  efectivo: number;
  transferencia: number;
  tarjeta: number;
  totalIngresos: number;
  gastos: number;
  neto: number;
  contado: number | null;
  diferencia: number | null;
  notas: string;
  /** Cada servicio por separado: cuántos se vendieron y cuánta plata por medio de pago */
  servicios: Array<{
    servicio: string;
    cantidad: number;
    efectivo: number;
    transferencia: number;
    tarjeta: number;
    total: number;
  }>;
  movimientos: Array<{
    hora: string;
    tipo: string;
    concepto: string;
    medio: string;
    monto: number;
  }>;
}

export const googleSheetsService = {
  /** Al cerrar la caja: una fila en CIERRES y el detalle de movimientos en CIERRES DETALLE */
  syncDailyClosing(payload: ClosingSheetPayload): void {
    if (!isGoogleSheetsConfigured()) return;
    void sendToAppsScript({ action: 'cierre_caja', ...payload });
  },

  syncRentalCreate(rental: Rental, category?: Category, quantity = 1, totalAmount?: number): void {
    if (!isGoogleSheetsConfigured()) return;
    const target = resolveSheetTarget(category, rental);
    const { ef, mp } = mapPaymentColumns(rental.paymentMethod);

    const startIso = rental.startTime || rental.createdAt;
    const endIso =
      rental.expectedEndTime ||
      new Date(new Date(startIso).getTime() + rental.durationMinutes * 60 * 1000).toISOString();

    const tipo =
      quantity > 1
        ? target.tipoLabel === 'x1'
          ? `x${quantity}`
          : `${target.tipoLabel} x${quantity}`
        : target.tipoLabel;

    void sendToAppsScript({
      action: 'create',
      rentalId: rental.id,
      sheetName: target.sheetName,
      fecha: formatDateDDMM(startIso),
      nombre: rental.customerName || '-',
      tipo,
      desde: formatTimeHHMM(startIso),
      hasta: formatTimeHHMM(endIso),
      monto: totalAmount ?? rental.basePrice,
      ef,
      mp,
    });
  },

  syncRentalUpdateTimes(rental: Rental, category?: Category): void {
    if (!isGoogleSheetsConfigured()) return;
    const target = resolveSheetTarget(category, rental);

    void sendToAppsScript({
      action: 'update_times',
      rentalId: rental.id,
      sheetName: target.sheetName,
      desde: formatTimeHHMM(rental.startTime),
      hasta: formatTimeHHMM(rental.expectedEndTime),
    });
  },

  syncRentalFinish(rental: Rental, category?: Category): void {
    if (!isGoogleSheetsConfigured()) return;
    if (rental.notes?.includes('[BATCH_MEMBER]')) return;
    const target = resolveSheetTarget(category, rental);
    const { ef, mp } = mapPaymentColumns(rental.paymentMethod);

    const batchMatch = rental.notes?.match(/\[BATCH_TOTAL:(\d+)\]/);
    const finalMonto = batchMatch
      ? Math.max(0, Number(batchMatch[1]) + (rental.penaltyPrice || 0) - (rental.discount || 0))
      : rental.totalPrice;

    void sendToAppsScript({
      action: 'finish',
      rentalId: rental.id,
      sheetName: target.sheetName,
      hasta: formatTimeHHMM(rental.actualEndTime || new Date().toISOString()),
      monto: finalMonto,
      ef,
      mp,
      paintPink: true,
    });
  },

  /** Cambio de medio de pago desde la caja: corrige solo las celdas de ef / mp de esa fila */
  syncPaymentMethod(params: {
    id: string;
    sheetName: string;
    paymentMethod: Rental['paymentMethod'];
    amount: number;
  }): void {
    if (!isGoogleSheetsConfigured() || !params.id) return;
    const { ef, mp } = mapPaymentColumns(params.paymentMethod);
    void sendToAppsScript({
      action: 'update_payment',
      rentalId: params.id,
      sheetName: params.sheetName,
      monto: params.amount,
      ef,
      mp,
    });
  },

  syncRentalCancel(rental: Rental, category?: Category): void {
    if (!isGoogleSheetsConfigured()) return;
    const target = resolveSheetTarget(category, rental);

    void sendToAppsScript({
      action: 'delete',
      rentalId: rental.id,
      sheetName: target.sheetName,
    });
  },

  syncRentalDelete(rentalId: string, category?: Category, sheetNameHint?: string): void {
    if (!isGoogleSheetsConfigured() || !rentalId) return;
    const sheetName = category
      ? resolveSheetTarget(category).sheetName
      : sheetNameHint || 'OTROS';

    void sendToAppsScript({
      action: 'delete',
      rentalId,
      sheetName,
    });
  },

  syncQuickSaleCreate(params: {
    id: string;
    tipoLabel: string;
    customerLabel: string;
    amount: number;
    paymentMethod: Rental['paymentMethod'];
    createdAt?: string;
    /** Datos extra para cuadros con más columnas (ej. rafting: total y resto) */
    extra?: Record<string, string | number>;
  }): void {
    if (!isGoogleSheetsConfigured()) return;
    const { ef, mp } = mapPaymentColumns(params.paymentMethod);
    const iso = params.createdAt || new Date().toISOString();

    void sendToAppsScript({
      action: 'create',
      rentalId: params.id,
      sheetName: 'OTROS',
      fecha: formatDateDDMM(iso),
      nombre: params.customerLabel,
      tipo: params.tipoLabel,
      desde: formatTimeHHMM(iso),
      hasta: formatTimeHHMM(iso),
      monto: params.amount,
      ef,
      mp,
      ...(params.extra || {}),
    });
  },

  /** Fila de cierre del día en BUNGY (bungee) o MURO (palestra): números de ticket y cantidad */
  syncTicketDayClose(params: {
    id: string;
    tipo: 'Bungee' | 'Palestra';
    cantidad: number;
    anulados: number;
    numeroInicio: number | null;
    ultimoNumero: number | null;
    /** Tickets y plata en efectivo, y por MP o tarjeta */
    efectivoCant: number;
    efectivoMonto: number;
    mpCant: number;
    mpMonto: number;
    createdAt: string;
  }): void {
    if (!isGoogleSheetsConfigured()) return;
    void sendToAppsScript({
      action: 'create',
      rentalId: params.id,
      sheetName: params.tipo === 'Bungee' ? 'BUNGY' : 'MURO',
      tipo: params.tipo,
      resumen: true,
      fecha: formatDateDDMM(params.createdAt),
      nombre: `Cierre del día (${params.cantidad} ${params.tipo === 'Bungee' ? 'bungee' : 'palestra'}${params.cantidad === 1 ? '' : 's'}${
        params.anulados ? `, ${params.anulados} ${params.anulados === 1 ? 'anulado' : 'anulados'}` : ''
      })`,
      numInicio: params.numeroInicio ?? '',
      numFin: params.ultimoNumero ?? '',
      cant: params.cantidad,
      efCant: params.efectivoCant,
      efMonto: params.efectivoMonto,
      mpCant: params.mpCant,
      mpMonto: params.mpMonto,
    });
  },

  syncQuickSaleDelete(saleId: string): void {
    if (!isGoogleSheetsConfigured() || !saleId) return;
    void sendToAppsScript({
      action: 'delete',
      rentalId: saleId,
      sheetName: 'OTROS',
    });
  },

  async testConnection(): Promise<boolean> {
    return sendToAppsScript(
      {
        action: 'ping',
        timestamp: new Date().toISOString(),
      },
      { allowInLocalMode: true }
    );
  },
};

