// Configuración de la facturación con ARCA.
// Los datos del negocio están en negocio.js (públicos: salen en cada factura).
// El certificado, su clave y la clave de la app van SOLO en variables de entorno de Vercel:
//   ARCA_CERT        certificado .crt (texto PEM completo)
//   ARCA_KEY         clave privada .key (texto PEM completo)
//   ARCA_CLAVE_APP   (opcional) si se carga, la app pide esta clave para facturar
//   ARCA_PRODUCCION  "true" para facturar de verdad; cualquier otro valor = ambiente de prueba
//   ARCA_SIMULAR     "true" para no conectarse a ARCA (CAE inventado, solo para desarrollo)
import negocio from './negocio.js';

const URLS = {
  homologacion: {
    wsaa: 'https://wsaahomo.afip.gov.ar/ws/services/LoginCms',
    wsfe: 'https://wswhomo.afip.gov.ar/wsfev1/service.asmx',
  },
  produccion: {
    wsaa: 'https://wsaa.afip.gov.ar/ws/services/LoginCms',
    wsfe: 'https://servicios1.afip.gov.ar/wsfev1/service.asmx',
  },
};

/** Vercel guarda los saltos de línea del PEM como texto "\n" si se pegan en una sola línea. */
function pem(value) {
  if (!value) return '';
  return value.includes('\\n') ? value.replace(/\\n/g, '\n') : value;
}

export function getConfig(env = process.env) {
  const produccion = String(env.ARCA_PRODUCCION || '').toLowerCase() === 'true';
  const simulado = String(env.ARCA_SIMULAR || '').toLowerCase() === 'true';
  return {
    produccion,
    simulado,
    ambiente: simulado ? 'simulado' : produccion ? 'produccion' : 'homologacion',
    urls: produccion ? URLS.produccion : URLS.homologacion,
    cert: pem(env.ARCA_CERT),
    key: pem(env.ARCA_KEY),
    claveApp: env.ARCA_CLAVE_APP || '',
    negocio: simulado && !negocio.razonSocial ? NEGOCIO_DEMO : { ...negocio, cuit: String(negocio.cuit || '').replace(/\D/g, '') },
  };
}

/** Solo para la simulación en la compu, mientras negocio.js está vacío. */
const NEGOCIO_DEMO = {
  razonSocial: 'NEGOCIO DE PRUEBA',
  nombreFantasia: 'Eco Aventura',
  cuit: '20111111112',
  domicilio: 'Dirección de prueba',
  ingresosBrutos: '0000000',
  inicioActividades: '01/01/2020',
  condicionIva: 'IVA Responsable Inscripto',
  puntoDeVenta: 1,
  alicuotaIva: 21,
};

/** Qué falta cargar para poder facturar (vacío = todo listo). */
export function faltantes(cfg) {
  const f = [];
  const n = cfg.negocio;
  if (!n.razonSocial) f.push('razón social (negocio.js)');
  if (!/^\d{11}$/.test(n.cuit)) f.push('CUIT de 11 dígitos (negocio.js)');
  if (!n.domicilio) f.push('domicilio (negocio.js)');
  if (!n.ingresosBrutos) f.push('ingresos brutos (negocio.js)');
  if (!n.inicioActividades) f.push('inicio de actividades (negocio.js)');
  if (!(Number(n.puntoDeVenta) > 0)) f.push('punto de venta (negocio.js)');
  if (!cfg.simulado) {
    if (!cfg.cert.includes('BEGIN CERTIFICATE')) f.push('certificado ARCA_CERT (Vercel)');
    if (!/BEGIN (RSA )?PRIVATE KEY/.test(cfg.key)) f.push('clave privada ARCA_KEY (Vercel)');
  }
  return f;
}
