// POST de SOAP a los servidores de ARCA.
//
// servicios1.afip.gov.ar (WSFE de producción) todavía negocia TLS con una clave
// Diffie-Hellman de 1024 bits. Node 17+ (OpenSSL 3) la rechaza por defecto con
// "dh key too small", y con fetch la app veía "ARCA desconectado" aunque ARCA
// funcionara. Este agente baja el nivel de seguridad de OpenSSL a 1 solo para
// estos pedidos, que es lo mínimo que acepta ese servidor; el certificado se
// sigue verificando igual.
import https from 'node:https';

const agente = new https.Agent({ keepAlive: true, ciphers: 'DEFAULT@SECLEVEL=1' });

/** Devuelve { status, text }. Rechaza si no hay respuesta en `ms` milisegundos. */
export function postSoap(url, headers, body, ms) {
  return new Promise((resolve, reject) => {
    const datos = Buffer.from(body, 'utf8');
    const req = https.request(
      url,
      { method: 'POST', agent: agente, headers: { ...headers, 'Content-Length': datos.length } },
      (res) => {
        const partes = [];
        res.on('data', (c) => partes.push(c));
        res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(partes).toString('utf8') }));
        res.on('error', reject);
      },
    );
    req.setTimeout(ms, () => req.destroy(new Error(`Sin respuesta de ARCA en ${ms / 1000} s`)));
    req.on('error', reject);
    req.end(datos);
  });
}
