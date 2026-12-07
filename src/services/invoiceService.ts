// Facturación electrónica ARCA desde la app.
// La app nunca habla directo con ARCA: llama a /api/arca (función de Vercel), que firma con el
// certificado guardado en Vercel. Acá solo se guarda:
//  - la clave de facturación de este celular,
//  - el permiso de acceso de ARCA, cifrado (lo comparte entre celulares por Supabase),
//  - las facturas emitidas, una por cobro (local y en Supabase si está configurado).
import type { CashMovement } from '../types';
import { getSupabase, isSupabaseConfigured } from './supabaseClient';

const KEY_CLAVE = 'rentflow_arca_clave';
const KEY_TA = 'rentflow_arca_ta';
const KEY_FACTURAS = 'rentflow_facturas_v1';
const SETTINGS_TA = 'arca_ta';
const SETTINGS_FACTURA_PREFIX = 'factura:';
const API = '/api/arca';

export type TipoFactura = 'A' | 'B';
export type CondicionReceptorA = 'responsable_inscripto' | 'monotributo';

export interface NegocioFiscal {
  razonSocial: string;
  nombreFantasia?: string;
  cuit: string;
  domicilio: string;
  ingresosBrutos: string;
  inicioActividades: string;
  condicionIva: string;
}

export interface Factura {
  movementId: string;
  descripcion: string;
  tipo: TipoFactura;
  cbteTipo: number;
  ptoVta: number;
  nro: number;
  fecha: string; // aaaammdd
  concepto: number;
  docTipo: number;
  docNro: string;
  condicionReceptor: number;
  receptorNombre?: string;
  total: number;
  neto: number;
  iva: number;
  alicuota: number;
  cae: string;
  caeVto: string;
  qr: string;
  observaciones: string[];
  ambiente: 'produccion' | 'homologacion' | 'simulado';
  negocio: NegocioFiscal;
  emitidaEn: string;
}

export interface EstadoArca {
  ok: boolean;
  ambiente: Factura['ambiente'];
  faltan: string[];
  negocio: NegocioFiscal;
  servidores: { app?: string; db?: string; auth?: string; error?: string } | null;
  ultimos: { A: number; B: number } | null;
  error?: string;
}

export class FacturaError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

const listeners = new Set<() => void>();
function notify() {
  listeners.forEach((l) => l());
}

function leerFacturas(): Record<string, Factura> {
  try {
    return JSON.parse(localStorage.getItem(KEY_FACTURAS) || '{}');
  } catch {
    return {};
  }
}

function guardarLocal(f: Factura) {
  const all = leerFacturas();
  all[f.movementId] = f;
  localStorage.setItem(KEY_FACTURAS, JSON.stringify(all));
}

async function guardarTA(blob: string | null | undefined) {
  if (!blob) return;
  localStorage.setItem(KEY_TA, blob);
  const sb = isSupabaseConfigured() ? getSupabase() : null;
  if (sb) {
    await sb
      .from('app_settings')
      .upsert({ key: SETTINGS_TA, value: blob, updated_at: new Date().toISOString() })
      .then(undefined, () => undefined);
  }
}

async function leerTA(): Promise<string | null> {
  const sb = isSupabaseConfigured() ? getSupabase() : null;
  if (sb) {
    try {
      const { data } = await sb.from('app_settings').select('value').eq('key', SETTINGS_TA).maybeSingle();
      if (data?.value) return data.value as string;
    } catch {
      /* sin conexión: usar el local */
    }
  }
  return localStorage.getItem(KEY_TA);
}

async function llamar<T>(body: Record<string, unknown>): Promise<T> {
  const clave = invoiceService.getClave();
  if (!clave) throw new FacturaError('Falta la clave de facturación de este celular.', 401);
  let res: Response;
  try {
    res = await fetch(API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, clave, ta: await leerTA() }),
    });
  } catch {
    throw new FacturaError('Sin conexión a internet. El cobro quedó guardado: facturalo cuando vuelva la señal.', 0);
  }
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    /* respuesta vacía */
  }
  if (res.status === 404 || !data) {
    throw new FacturaError('La facturación todavía no está publicada en este sitio.', res.status);
  }
  await guardarTA(data.ta);
  if (!res.ok || !data.ok) throw new FacturaError(data.error || 'No se pudo completar la operación.', res.status);
  return data as T;
}

/** Lo que va en el renglón de la factura: la descripción del cobro sin el importe al final. */
export function descripcionCobro(mv: CashMovement): string {
  return mv.description.replace(/\s*\(\$[\d.,]+\)\s*$/, '').trim() || mv.category;
}

/** Ventas de mostrador (agua, fundas) son productos; alquileres, tickets y actividades, servicios. */
export function conceptoCobro(mv: CashMovement): 1 | 2 {
  return /^Venta\s/i.test(mv.description) ? 1 : 2;
}

export function numeroFactura(f: Pick<Factura, 'ptoVta' | 'nro'>): string {
  return `${String(f.ptoVta).padStart(5, '0')}-${String(f.nro).padStart(8, '0')}`;
}

export function fechaLegible(aaaammdd: string): string {
  return `${aaaammdd.slice(6, 8)}/${aaaammdd.slice(4, 6)}/${aaaammdd.slice(0, 4)}`;
}

export const invoiceService = {
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },

  getClave(): string {
    return localStorage.getItem(KEY_CLAVE) || '';
  },

  /** Guarda la clave solo si el servidor la acepta. Devuelve el estado de ARCA. */
  async probarClave(clave: string): Promise<EstadoArca> {
    const anterior = this.getClave();
    localStorage.setItem(KEY_CLAVE, clave.trim());
    try {
      return await llamar<EstadoArca>({ accion: 'estado' });
    } catch (err) {
      if (err instanceof FacturaError && err.status === 401) {
        if (anterior) localStorage.setItem(KEY_CLAVE, anterior);
        else localStorage.removeItem(KEY_CLAVE);
      }
      throw err;
    }
  },

  olvidarClave() {
    localStorage.removeItem(KEY_CLAVE);
    notify();
  },

  estado(): Promise<EstadoArca> {
    return llamar<EstadoArca>({ accion: 'estado' });
  },

  getFactura(movementId: string): Factura | null {
    return leerFacturas()[movementId] || null;
  },

  getFacturas(): Factura[] {
    return Object.values(leerFacturas());
  },

  /** Trae las facturas emitidas desde otros celulares (si hay Supabase). */
  async sincronizar(): Promise<void> {
    const sb = isSupabaseConfigured() ? getSupabase() : null;
    if (!sb) return;
    try {
      const { data } = await sb.from('app_settings').select('key, value').like('key', `${SETTINGS_FACTURA_PREFIX}%`);
      if (!data?.length) return;
      const all = leerFacturas();
      let cambio = false;
      for (const row of data) {
        try {
          const f = JSON.parse(row.value as string) as Factura;
          if (f?.movementId && !all[f.movementId]) {
            all[f.movementId] = f;
            cambio = true;
          }
        } catch {
          /* fila dañada */
        }
      }
      if (cambio) {
        localStorage.setItem(KEY_FACTURAS, JSON.stringify(all));
        notify();
      }
    } catch {
      /* sin conexión */
    }
  },

  async emitir(
    mv: CashMovement,
    opts: { tipo: TipoFactura; docNro?: string; condicionReceptor?: CondicionReceptorA; receptorNombre?: string },
  ): Promise<Factura> {
    const existente = this.getFactura(mv.id);
    if (existente) return existente;

    const r = await llamar<{ factura: Omit<Factura, 'movementId' | 'descripcion' | 'negocio' | 'emitidaEn'>; negocio: NegocioFiscal }>({
      accion: 'facturar',
      tipo: opts.tipo,
      total: mv.amount,
      concepto: conceptoCobro(mv),
      docNro: opts.docNro || '',
      condicionReceptor: opts.condicionReceptor,
    });

    const factura: Factura = {
      ...r.factura,
      movementId: mv.id,
      descripcion: descripcionCobro(mv),
      receptorNombre: opts.receptorNombre?.trim() || undefined,
      negocio: r.negocio,
      emitidaEn: new Date().toISOString(),
    };
    guardarLocal(factura);
    notify();

    const sb = isSupabaseConfigured() ? getSupabase() : null;
    if (sb) {
      await sb
        .from('app_settings')
        .upsert({ key: `${SETTINGS_FACTURA_PREFIX}${mv.id}`, value: JSON.stringify(factura), updated_at: factura.emitidaEn })
        .then(undefined, () => undefined);
    }
    return factura;
  },
};
