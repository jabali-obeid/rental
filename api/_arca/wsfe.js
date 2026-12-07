// WSFEv1: factura electrónica. Pide el último número, solicita el CAE y consulta comprobantes.
import { esc, tag, tags } from './xml.js';
import { ArcaError } from './wsaa.js';

const NS = 'http://ar.gov.afip.dif.FEV1/';

export const TIPOS = { A: 1, B: 6, C: 11 };
export const ALICUOTAS = { 21: 5, 10.5: 4, 27: 6, 5: 8, 2.5: 9 };
/** Condición frente al IVA del receptor (obligatoria desde 2025). */
export const CONDICION_RECEPTOR = { consumidor_final: 5, responsable_inscripto: 1, monotributo: 6, exento: 4 };

async function llamar(cfg, metodo, cuerpo) {
  const body =
    `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ar="${NS}">` +
    `<soapenv:Header/><soapenv:Body><ar:${metodo}>${cuerpo}</ar:${metodo}></soapenv:Body></soapenv:Envelope>`;
  let res;
  try {
    res = await fetch(cfg.urls.wsfe, {
      method: 'POST',
      headers: { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: `"${NS}${metodo}"` },
      body,
      signal: AbortSignal.timeout(25000),
    });
  } catch (err) {
    throw new ArcaError('No hubo respuesta de ARCA (sin conexión o ARCA caído).', { codigo: 'red', detalle: String(err) });
  }
  const text = await res.text();
  const fault = tag(text, 'faultstring');
  if (fault) throw new ArcaError(`ARCA devolvió un error: ${fault}`, { codigo: 'wsfe', detalle: fault });
  return text;
}

function auth(cfg, ta) {
  return `<ar:Auth><ar:Token>${esc(ta.token)}</ar:Token><ar:Sign>${esc(ta.sign)}</ar:Sign><ar:Cuit>${cfg.negocio.cuit}</ar:Cuit></ar:Auth>`;
}

/** Errores y observaciones que ARCA devuelve como lista {Code, Msg}. */
function mensajes(xml, bloque) {
  const b = tag(xml, bloque);
  if (!b) return [];
  return tags(b, bloque === 'Observaciones' ? 'Obs' : 'Err').map((e) => `${tag(e, 'Code')}: ${tag(e, 'Msg')}`);
}

export async function dummy(cfg) {
  if (cfg.simulado) return { app: 'OK', db: 'OK', auth: 'OK' };
  const x = await llamar(cfg, 'FEDummy', '');
  return { app: tag(x, 'AppServer'), db: tag(x, 'DbServer'), auth: tag(x, 'AuthServer') };
}

export async function ultimoAutorizado(cfg, ta, ptoVta, cbteTipo) {
  if (cfg.simulado) return simulado.ultimo[`${ptoVta}-${cbteTipo}`] || 0;
  const x = await llamar(cfg, 'FECompUltimoAutorizado', `${auth(cfg, ta)}<ar:PtoVta>${ptoVta}</ar:PtoVta><ar:CbteTipo>${cbteTipo}</ar:CbteTipo>`);
  const errs = mensajes(x, 'Errors');
  if (errs.length) throw new ArcaError(`ARCA: ${errs.join(' · ')}`, { codigo: 'wsfe', detalle: errs.join('\n') });
  return Number(tag(x, 'CbteNro') || 0);
}

export async function consultar(cfg, ta, ptoVta, cbteTipo, nro) {
  if (cfg.simulado) return simulado.emitidos[`${ptoVta}-${cbteTipo}-${nro}`] || null;
  const x = await llamar(
    cfg,
    'FECompConsultar',
    `${auth(cfg, ta)}<ar:FeCompConsReq><ar:CbteTipo>${cbteTipo}</ar:CbteTipo><ar:CbteNro>${nro}</ar:CbteNro><ar:PtoVta>${ptoVta}</ar:PtoVta></ar:FeCompConsReq>`,
  );
  const r = tag(x, 'ResultGet');
  if (!r) return null;
  return {
    nro: Number(tag(r, 'CbteDesde')),
    total: Number(tag(r, 'ImpTotal')),
    docNro: tag(r, 'DocNro'),
    cae: tag(r, 'CodAutorizacion'),
    caeVto: tag(r, 'FchVto'),
    fecha: tag(r, 'CbteFch'),
  };
}

const n2 = (v) => (Math.round(v * 100) / 100).toFixed(2);

/**
 * Solicita el CAE de UNA factura. `det` ya trae los importes calculados.
 * Devuelve { aprobado, cae, caeVto, observaciones, errores }.
 */
export async function solicitarCAE(cfg, ta, det) {
  if (cfg.simulado) return simulado.solicitar(det);
  const servicios = det.concepto !== 1;
  const cuerpo =
    `${auth(cfg, ta)}<ar:FeCAEReq>` +
    `<ar:FeCabReq><ar:CantReg>1</ar:CantReg><ar:PtoVta>${det.ptoVta}</ar:PtoVta><ar:CbteTipo>${det.cbteTipo}</ar:CbteTipo></ar:FeCabReq>` +
    '<ar:FeDetReq><ar:FECAEDetRequest>' +
    `<ar:Concepto>${det.concepto}</ar:Concepto>` +
    `<ar:DocTipo>${det.docTipo}</ar:DocTipo><ar:DocNro>${det.docNro}</ar:DocNro>` +
    `<ar:CbteDesde>${det.nro}</ar:CbteDesde><ar:CbteHasta>${det.nro}</ar:CbteHasta>` +
    `<ar:CbteFch>${det.fecha}</ar:CbteFch>` +
    `<ar:ImpTotal>${n2(det.total)}</ar:ImpTotal><ar:ImpTotConc>0.00</ar:ImpTotConc>` +
    `<ar:ImpNeto>${n2(det.neto)}</ar:ImpNeto><ar:ImpOpEx>0.00</ar:ImpOpEx><ar:ImpTrib>0.00</ar:ImpTrib>` +
    `<ar:ImpIVA>${n2(det.iva)}</ar:ImpIVA>` +
    (servicios
      ? `<ar:FchServDesde>${det.fecha}</ar:FchServDesde><ar:FchServHasta>${det.fecha}</ar:FchServHasta><ar:FchVtoPago>${det.fecha}</ar:FchVtoPago>`
      : '') +
    '<ar:MonId>PES</ar:MonId><ar:MonCotiz>1</ar:MonCotiz>' +
    `<ar:CondicionIVAReceptorId>${det.condicionReceptor}</ar:CondicionIVAReceptorId>` +
    // La Factura C (monotributo) no lleva detalle de IVA.
    (det.tipo === 'C'
      ? ''
      : `<ar:Iva><ar:AlicIva><ar:Id>${det.alicuotaId}</ar:Id><ar:BaseImp>${n2(det.neto)}</ar:BaseImp><ar:Importe>${n2(det.iva)}</ar:Importe></ar:AlicIva></ar:Iva>`) +
    '</ar:FECAEDetRequest></ar:FeDetReq></ar:FeCAEReq>';

  const x = await llamar(cfg, 'FECAESolicitar', cuerpo);
  const resultado = tag(x, 'Resultado');
  const detResp = tag(x, 'FECAEDetResponse') || '';
  return {
    aprobado: resultado === 'A' && tag(detResp, 'Resultado') === 'A',
    cae: tag(detResp, 'CAE'),
    caeVto: tag(detResp, 'CAEFchVto'),
    observaciones: mensajes(detResp, 'Observaciones'),
    errores: mensajes(x, 'Errors'),
  };
}

/** Modo simulado (ARCA_SIMULAR=true): numeración en memoria y CAE inventado. */
const simulado = {
  ultimo: {},
  emitidos: {},
  solicitar(det) {
    const k = `${det.ptoVta}-${det.cbteTipo}`;
    if (det.nro !== (this.ultimo[k] || 0) + 1) {
      return { aprobado: false, cae: null, caeVto: null, observaciones: [], errores: ['10016: El número no es el próximo a autorizar'] };
    }
    this.ultimo[k] = det.nro;
    const cae = String(70000000000000 + Math.floor(Math.random() * 9999999999999)).slice(0, 14);
    const vto = new Date(Date.now() + 10 * 86400e3).toISOString().slice(0, 10).replace(/-/g, '');
    this.emitidos[`${k}-${det.nro}`] = { nro: det.nro, total: det.total, docNro: String(det.docNro), cae, caeVto: vto, fecha: det.fecha };
    return { aprobado: true, cae, caeVto: vto, observaciones: [], errores: [] };
  },
};
