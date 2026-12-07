// POST /api/arca — facturación electrónica con ARCA (ex AFIP).
// Cuerpo JSON: { accion: 'estado' | 'facturar', ta?, clave?, ...datos }
// Sin clave: la app factura directo. Si se carga ARCA_CLAVE_APP en Vercel, se exige esa clave.
import crypto from 'node:crypto';
import { getConfig, faltantes } from './_arca/config.js';
import { obtenerTA, ArcaError } from './_arca/wsaa.js';
import { dummy, ultimoAutorizado, solicitarCAE, consultar, TIPOS, ALICUOTAS, CONDICION_RECEPTOR } from './_arca/wsfe.js';

const DOC = { cuit: 80, dni: 96, sin_identificar: 99 };

function claveOk(cfg, clave) {
  if (!cfg.claveApp) return true;
  if (typeof clave !== 'string') return false;
  const a = crypto.createHash('sha256').update(cfg.claveApp).digest();
  const b = crypto.createHash('sha256').update(clave).digest();
  return crypto.timingSafeEqual(a, b);
}

/** Fecha de hoy en Argentina como aaaammdd. */
function hoyAR(d = new Date()) {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d);
  const g = (t) => p.find((x) => x.type === t).value;
  return `${g('year')}${g('month')}${g('day')}`;
}

/** Separa el IVA incluido en el total. */
export function importes(total, alicuota) {
  const t = Math.round(Number(total) * 100) / 100;
  const neto = Math.round((t / (1 + alicuota / 100)) * 100) / 100;
  const iva = Math.round((t - neto) * 100) / 100;
  return { total: t, neto, iva };
}

/** Link del QR obligatorio (RG 4291). */
export function urlQR(cfg, f) {
  const datos = {
    ver: 1,
    fecha: `${f.fecha.slice(0, 4)}-${f.fecha.slice(4, 6)}-${f.fecha.slice(6, 8)}`,
    cuit: Number(cfg.negocio.cuit),
    ptoVta: f.ptoVta,
    tipoCmp: f.cbteTipo,
    nroCmp: f.nro,
    importe: f.total,
    moneda: 'PES',
    ctz: 1,
    tipoDocRec: f.docTipo,
    nroDocRec: Number(f.docNro),
    tipoCodAut: 'E',
    codAut: Number(f.cae),
  };
  return `https://www.afip.gob.ar/fe/qr/?p=${Buffer.from(JSON.stringify(datos)).toString('base64')}`;
}

/** Los monotributistas emiten solo Factura C, sin IVA. */
export function esMonotributo(cfg) {
  return /monotrib/i.test(String(cfg.negocio.condicionIva || ''));
}

function negocioPublico(cfg) {
  const n = cfg.negocio;
  return {
    razonSocial: n.razonSocial,
    nombreFantasia: n.nombreFantasia,
    cuit: n.cuit,
    domicilio: n.domicilio,
    ingresosBrutos: n.ingresosBrutos,
    inicioActividades: n.inicioActividades,
    condicionIva: n.condicionIva,
    monotributo: esMonotributo(cfg),
  };
}

/** Valida y normaliza el pedido de factura que manda la app. */
function armarPedido(cfg, b) {
  const total = Number(b.total);
  if (!(total > 0) || total > 1e9) throw new ArcaError('El importe de la factura no es válido.', { codigo: 'datos' });
  if (esMonotributo(cfg)) return armarPedidoC(cfg, b, total);
  const tipo = b.tipo === 'A' ? 'A' : 'B';
  const alicuota = Number(cfg.negocio.alicuotaIva) || 21;
  const alicuotaId = ALICUOTAS[alicuota];
  if (!alicuotaId) throw new ArcaError(`Alícuota de IVA no soportada: ${alicuota}%`, { codigo: 'datos' });

  let docTipo = DOC.sin_identificar;
  let docNro = '0';
  let condicion = CONDICION_RECEPTOR.consumidor_final;
  const nroLimpio = String(b.docNro || '').replace(/\D/g, '');
  if (tipo === 'A') {
    if (!/^\d{11}$/.test(nroLimpio)) throw new ArcaError('Para Factura A hace falta el CUIT del cliente (11 dígitos).', { codigo: 'datos' });
    docTipo = DOC.cuit;
    docNro = nroLimpio;
    condicion = b.condicionReceptor === 'monotributo' ? CONDICION_RECEPTOR.monotributo : CONDICION_RECEPTOR.responsable_inscripto;
  } else if (nroLimpio) {
    if (nroLimpio.length === 11) docTipo = DOC.cuit;
    else if (nroLimpio.length >= 7 && nroLimpio.length <= 8) docTipo = DOC.dni;
    else throw new ArcaError('El DNI o CUIT del cliente no es válido.', { codigo: 'datos' });
    docNro = nroLimpio;
  }

  return {
    tipo,
    cbteTipo: TIPOS[tipo],
    ptoVta: Number(cfg.negocio.puntoDeVenta),
    concepto: Number(b.concepto) === 1 ? 1 : 2,
    docTipo,
    docNro,
    condicionReceptor: condicion,
    alicuota,
    alicuotaId,
    fecha: hoyAR(),
    ...importes(total, alicuota),
  };
}

/** Factura C: total sin IVA discriminado; el cliente se identifica solo si lo pide. */
function armarPedidoC(cfg, b, total) {
  let docTipo = DOC.sin_identificar;
  let docNro = '0';
  let condicion = CONDICION_RECEPTOR.consumidor_final;
  const nroLimpio = String(b.docNro || '').replace(/\D/g, '');
  if (nroLimpio) {
    if (nroLimpio.length === 11) {
      docTipo = DOC.cuit;
      condicion = CONDICION_RECEPTOR[b.condicionReceptor] || CONDICION_RECEPTOR.consumidor_final;
    } else if (nroLimpio.length >= 7 && nroLimpio.length <= 8) {
      docTipo = DOC.dni;
    } else {
      throw new ArcaError('El DNI o CUIT del cliente no es válido.', { codigo: 'datos' });
    }
    docNro = nroLimpio;
  }
  const t = Math.round(total * 100) / 100;
  return {
    tipo: 'C',
    cbteTipo: TIPOS.C,
    ptoVta: Number(cfg.negocio.puntoDeVenta),
    concepto: Number(b.concepto) === 1 ? 1 : 2,
    docTipo,
    docNro,
    condicionReceptor: condicion,
    alicuota: 0,
    alicuotaId: 0,
    fecha: hoyAR(),
    total: t,
    neto: t,
    iva: 0,
  };
}

async function facturar(cfg, body) {
  const det = armarPedido(cfg, body);
  const { ta, nuevoBlob } = await obtenerTA(cfg, body.ta);
  const ultimo = await ultimoAutorizado(cfg, ta, det.ptoVta, det.cbteTipo);
  det.nro = ultimo + 1;

  let r;
  try {
    r = await solicitarCAE(cfg, ta, det);
  } catch (err) {
    // Si se cortó la respuesta, ARCA pudo haberla emitido igual: revisar antes de dar error,
    // así un reintento no termina en una factura duplicada.
    if (err instanceof ArcaError && err.codigo === 'red') {
      const ahora = await ultimoAutorizado(cfg, ta, det.ptoVta, det.cbteTipo).catch(() => ultimo);
      if (ahora >= det.nro) {
        const c = await consultar(cfg, ta, det.ptoVta, det.cbteTipo, det.nro).catch(() => null);
        if (c && Math.abs(c.total - det.total) < 0.01 && String(c.docNro) === String(det.docNro)) {
          r = { aprobado: true, cae: c.cae, caeVto: c.caeVto, observaciones: ['Recuperada después de un corte de conexión'], errores: [] };
        }
      }
    }
    if (!r) throw err;
  }

  if (!r.aprobado) {
    const motivo = [...r.errores, ...r.observaciones].join(' · ') || 'sin detalle';
    throw new ArcaError(`ARCA rechazó la factura: ${motivo}`, { codigo: 'rechazada', detalle: motivo });
  }

  const factura = {
    tipo: det.tipo,
    cbteTipo: det.cbteTipo,
    ptoVta: det.ptoVta,
    nro: det.nro,
    fecha: det.fecha,
    concepto: det.concepto,
    docTipo: det.docTipo,
    docNro: det.docNro,
    condicionReceptor: det.condicionReceptor,
    total: det.total,
    neto: det.neto,
    iva: det.iva,
    alicuota: det.alicuota,
    cae: r.cae,
    caeVto: r.caeVto,
    observaciones: r.observaciones,
    ambiente: cfg.ambiente,
  };
  factura.qr = urlQR(cfg, factura);
  return { ok: true, factura, negocio: negocioPublico(cfg), ta: nuevoBlob };
}

async function estado(cfg, body) {
  const falta = faltantes(cfg);
  const out = { ok: true, ambiente: cfg.ambiente, faltan: falta, negocio: negocioPublico(cfg), servidores: null, ultimos: null, ta: null };
  try {
    out.servidores = await dummy(cfg);
  } catch (err) {
    out.servidores = { error: err.message };
  }
  if (!falta.length) {
    try {
      const { ta, nuevoBlob } = await obtenerTA(cfg, body.ta);
      out.ta = nuevoBlob;
      const pv = Number(cfg.negocio.puntoDeVenta);
      out.ultimos = esMonotributo(cfg)
        ? { C: await ultimoAutorizado(cfg, ta, pv, TIPOS.C) }
        : { A: await ultimoAutorizado(cfg, ta, pv, TIPOS.A), B: await ultimoAutorizado(cfg, ta, pv, TIPOS.B) };
    } catch (err) {
      out.ok = false;
      out.error = err.message;
    }
  }
  return out;
}

export async function manejar(body, env = process.env) {
  const cfg = getConfig(env);
  if (!claveOk(cfg, body?.clave)) return [401, { ok: false, error: 'Clave de facturación incorrecta.' }];
  try {
    if (body.accion === 'estado') return [200, await estado(cfg, body)];
    if (body.accion === 'facturar') {
      const falta = faltantes(cfg);
      if (falta.length) return [409, { ok: false, error: `Falta cargar: ${falta.join(', ')}.` }];
      return [200, await facturar(cfg, body)];
    }
    return [400, { ok: false, error: 'Acción desconocida.' }];
  } catch (err) {
    if (err instanceof ArcaError) return [err.codigo === 'datos' ? 400 : 502, { ok: false, error: err.message, codigo: err.codigo }];
    console.error('[arca]', err);
    return [500, { ok: false, error: 'Error inesperado al facturar. Probá de nuevo.' }];
  }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, error: 'Usar POST.' });
    return;
  }
  // Solo la propia app puede usarla desde un navegador (otra página web no).
  const origen = req.headers.origin;
  if (origen) {
    let host = '';
    try {
      host = new URL(origen).host;
    } catch {
      /* origen inválido */
    }
    if (host !== req.headers.host) {
      res.status(403).json({ ok: false, error: 'No permitido.' });
      return;
    }
  }
  let body = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      body = {};
    }
  }
  const [status, data] = await manejar(body || {});
  res.setHeader('Cache-Control', 'no-store');
  res.status(status).json(data);
}
