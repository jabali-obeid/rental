// Datos fiscales del negocio. Salen impresos en cada factura (ARCA lo exige),
// así que no son secretos. Completar con la constancia de inscripción de ARCA.
// El certificado y su clave NO van acá: van en las variables de entorno de Vercel.
export default {
  razonSocial: '',
  nombreFantasia: 'Eco Aventura',
  cuit: '', // 11 dígitos, con o sin guiones
  domicilio: '',
  ingresosBrutos: '',
  inicioActividades: '', // dd/mm/aaaa
  condicionIva: 'Responsable Monotributo',
  puntoDeVenta: 0, // el punto de venta "Factura Electronica - Monotributo - Web Services"
  alicuotaIva: 21, // solo para Responsable Inscripto (Factura A/B); el monotributo no discrimina IVA
};
