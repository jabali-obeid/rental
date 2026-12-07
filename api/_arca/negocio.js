// Datos fiscales del negocio. Salen impresos en cada factura (ARCA lo exige),
// así que no son secretos. Completar con la constancia de inscripción de ARCA.
// El certificado y su clave NO van acá: van en las variables de entorno de Vercel.
export default {
  razonSocial: 'SANZ MARINA',
  nombreFantasia: 'EcoAventura',
  cuit: '23-21495953-4',
  domicilio: 'Villegas y Av. Costanera - San Martín de los Andes, Neuquén',
  ingresosBrutos: '23-21495953-4 (Rég. Simplificado Neuquén)',
  inicioActividades: '01/08/2025', // dd/mm/aaaa
  condicionIva: 'Responsable Monotributo',
  puntoDeVenta: 5, // el punto de venta "Factura Electronica - Monotributo - Web Services"
  alicuotaIva: 21, // solo para Responsable Inscripto (Factura A/B); el monotributo no discrimina IVA
};
