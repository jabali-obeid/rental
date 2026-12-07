// WSAA: pide a ARCA el "ticket de acceso" (token + sign, dura 12 horas).
// ARCA rechaza pedir otro mientras el anterior siga vigente, así que el ticket se guarda:
//  - en memoria y en /tmp mientras la función de Vercel siga viva;
//  - cifrado, en el celular / Supabase (lo manda la app en cada pedido), para cuando Vercel arranca de cero.
// El cifrado usa una clave derivada de ARCA_KEY: sin el certificado nadie puede leerlo.
import crypto from 'node:crypto';
import fs from 'node:fs';
import forge from 'node-forge';
import { esc, tag, unesc } from './xml.js';

const TMP_FILE = '/tmp/arca-ta.json';
let memoria = null;

function claveCifrado(cfg) {
  return crypto.createHash('sha256').update(`arca-ta|${cfg.ambiente}|${cfg.key}`).digest();
}

export function cifrarTA(cfg, ta) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', claveCifrado(cfg), iv);
  const data = Buffer.concat([c.update(JSON.stringify(ta), 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), data]).toString('base64');
}

export function descifrarTA(cfg, blob) {
  try {
    const raw = Buffer.from(String(blob), 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', claveCifrado(cfg), raw.subarray(0, 12));
    d.setAuthTag(raw.subarray(12, 28));
    const json = Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
    return JSON.parse(json);
  } catch {
    return null;
  }
}

function vigente(ta, cfg) {
  return !!ta && ta.ambiente === cfg.ambiente && ta.cuit === cfg.negocio.cuit && Date.parse(ta.expira) - Date.now() > 5 * 60 * 1000;
}

function leerTmp() {
  try {
    return JSON.parse(fs.readFileSync(TMP_FILE, 'utf8'));
  } catch {
    return null;
  }
}

function guardarTmp(ta) {
  try {
    fs.writeFileSync(TMP_FILE, JSON.stringify(ta));
  } catch {
    /* /tmp no disponible: queda en memoria */
  }
}

/** Firma el pedido de acceso (CMS / PKCS#7) con el certificado y la clave. */
export function firmarTRA(cfg, servicio = 'wsfe', ahora = new Date()) {
  const fmt = (d) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');
  const tra =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<loginTicketRequest version="1.0"><header>' +
    `<uniqueId>${Math.floor(ahora.getTime() / 1000)}</uniqueId>` +
    `<generationTime>${fmt(new Date(ahora.getTime() - 10 * 60 * 1000))}</generationTime>` +
    `<expirationTime>${fmt(new Date(ahora.getTime() + 10 * 60 * 1000))}</expirationTime>` +
    `</header><service>${servicio}</service></loginTicketRequest>`;

  const cert = forge.pki.certificateFromPem(cfg.cert);
  const key = forge.pki.privateKeyFromPem(cfg.key);
  const p7 = forge.pkcs7.createSignedData();
  p7.content = forge.util.createBuffer(tra, 'utf8');
  p7.addCertificate(cert);
  p7.addSigner({
    key,
    certificate: cert,
    digestAlgorithm: forge.pki.oids.sha256,
    authenticatedAttributes: [
      { type: forge.pki.oids.contentType, value: forge.pki.oids.data },
      { type: forge.pki.oids.messageDigest },
      { type: forge.pki.oids.signingTime, value: ahora },
    ],
  });
  p7.sign();
  return forge.util.encode64(forge.asn1.toDer(p7.toAsn1()).getBytes());
}

export class ArcaError extends Error {
  constructor(message, { codigo = 'arca', detalle = '' } = {}) {
    super(message);
    this.codigo = codigo;
    this.detalle = detalle;
  }
}

async function pedirTA(cfg) {
  const cms = firmarTRA(cfg);
  const body =
    '<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:wsaa="http://wsaa.view.sua.dvadac.desein.afip.gov">' +
    `<soapenv:Header/><soapenv:Body><wsaa:loginCms><wsaa:in0>${esc(cms)}</wsaa:in0></wsaa:loginCms></soapenv:Body></soapenv:Envelope>`;
  let res;
  try {
    res = await fetch(cfg.urls.wsaa, {
      method: 'POST',
      headers: { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: '""' },
      body,
      signal: AbortSignal.timeout(20000),
    });
  } catch (err) {
    throw new ArcaError('No hubo respuesta de ARCA (sin conexión o ARCA caído).', { codigo: 'red', detalle: String(err) });
  }
  const text = await res.text();
  const fault = tag(text, 'faultstring');
  if (fault) {
    if (/ya posee un TA valido/i.test(fault)) {
      throw new ArcaError(
        'ARCA ya entregó un permiso de acceso que todavía está vigente y la app no lo tiene guardado. Se libera solo en unas horas; mientras tanto no se puede facturar.',
        { codigo: 'ta_vigente', detalle: fault },
      );
    }
    throw new ArcaError(`ARCA rechazó el acceso: ${fault}`, { codigo: 'wsaa', detalle: fault });
  }
  const ret = tag(text, 'loginCmsReturn');
  if (!ret) throw new ArcaError('ARCA no respondió el acceso. Probá de nuevo en un rato.', { codigo: 'wsaa', detalle: text.slice(0, 300) });
  const xml = unesc(ret);
  const token = tag(xml, 'token');
  const sign = tag(xml, 'sign');
  const expira = tag(xml, 'expirationTime');
  if (!token || !sign) throw new ArcaError('Respuesta de acceso de ARCA incompleta.', { codigo: 'wsaa' });
  return { token, sign, expira, ambiente: cfg.ambiente, cuit: cfg.negocio.cuit };
}

/**
 * Devuelve un ticket vigente. `blob` es el ticket cifrado que guarda la app.
 * `nuevoBlob` viene cargado solo si hubo que pedir uno nuevo (la app lo guarda).
 */
export async function obtenerTA(cfg, blob) {
  if (cfg.simulado) {
    return { ta: { token: 'SIMULADO', sign: 'SIMULADO', expira: new Date(Date.now() + 12 * 3600e3).toISOString() }, nuevoBlob: null };
  }
  const candidatos = [memoria, leerTmp(), blob ? descifrarTA(cfg, blob) : null];
  const valido = candidatos.find((t) => vigente(t, cfg));
  if (valido) {
    memoria = valido;
    return { ta: valido, nuevoBlob: null };
  }
  const ta = await pedirTA(cfg);
  memoria = ta;
  guardarTmp(ta);
  return { ta, nuevoBlob: cifrarTA(cfg, ta) };
}
