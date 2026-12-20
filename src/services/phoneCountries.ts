import { normalizeWhatsappPhone } from './raftingWhatsappService';

export interface PhoneCountry {
  /** Característica sin el "+". Vacía = otro país: se escribe a mano junto con el número */
  code: string;
  name: string;
  flag: string;
  /** Cifras del número sin la característica, para detectar si la escribieron dos veces */
  maxDigits: number;
  example: string;
}

export const ARGENTINA_CODE = '54';

export const PHONE_COUNTRIES: PhoneCountry[] = [
  { code: '54', name: 'Argentina', flag: '🇦🇷', maxDigits: 11, example: '2944 556677' },
  { code: '56', name: 'Chile', flag: '🇨🇱', maxDigits: 9, example: '9 1234 5678' },
  { code: '598', name: 'Uruguay', flag: '🇺🇾', maxDigits: 8, example: '99 123 456' },
  { code: '55', name: 'Brasil', flag: '🇧🇷', maxDigits: 11, example: '11 91234 5678' },
  { code: '595', name: 'Paraguay', flag: '🇵🇾', maxDigits: 9, example: '981 123456' },
  { code: '591', name: 'Bolivia', flag: '🇧🇴', maxDigits: 8, example: '7123 4567' },
  { code: '51', name: 'Perú', flag: '🇵🇪', maxDigits: 9, example: '912 345 678' },
  { code: '57', name: 'Colombia', flag: '🇨🇴', maxDigits: 10, example: '312 345 6789' },
  { code: '593', name: 'Ecuador', flag: '🇪🇨', maxDigits: 9, example: '99 123 4567' },
  { code: '58', name: 'Venezuela', flag: '🇻🇪', maxDigits: 10, example: '412 123 4567' },
  { code: '52', name: 'México', flag: '🇲🇽', maxDigits: 10, example: '55 1234 5678' },
  { code: '1', name: 'Estados Unidos / Canadá', flag: '🇺🇸', maxDigits: 10, example: '305 123 4567' },
  { code: '34', name: 'España', flag: '🇪🇸', maxDigits: 9, example: '612 345 678' },
  { code: '39', name: 'Italia', flag: '🇮🇹', maxDigits: 10, example: '312 345 6789' },
  { code: '33', name: 'Francia', flag: '🇫🇷', maxDigits: 9, example: '6 12 34 56 78' },
  { code: '49', name: 'Alemania', flag: '🇩🇪', maxDigits: 11, example: '1512 3456789' },
  { code: '44', name: 'Reino Unido', flag: '🇬🇧', maxDigits: 10, example: '7400 123456' },
  { code: '351', name: 'Portugal', flag: '🇵🇹', maxDigits: 9, example: '912 345 678' },
  { code: '31', name: 'Países Bajos', flag: '🇳🇱', maxDigits: 9, example: '6 12345678' },
  { code: '41', name: 'Suiza', flag: '🇨🇭', maxDigits: 9, example: '78 123 45 67' },
  { code: '972', name: 'Israel', flag: '🇮🇱', maxDigits: 9, example: '50 123 4567' },
  { code: '61', name: 'Australia', flag: '🇦🇺', maxDigits: 9, example: '412 345 678' },
  { code: '', name: 'Otro país', flag: '🌐', maxDigits: 15, example: '+47 406 12 345' },
];

export const getPhoneCountry = (code: string): PhoneCountry =>
  PHONE_COUNTRIES.find((c) => c.code === code) ?? PHONE_COUNTRIES[PHONE_COUNTRIES.length - 1];

/** Si el número viene con "+característica" de un país de la lista, separa las dos partes */
export function splitInternationalPhone(raw: string): { code: string; phone: string } | null {
  const compact = raw.trim().replace(/^00/, '+');
  if (!compact.startsWith('+')) return null;
  const digits = compact.replace(/\D/g, '');
  const country = PHONE_COUNTRIES.find((c) => c.code && digits.startsWith(c.code));
  return country ? { code: country.code, phone: digits.slice(country.code.length) } : null;
}

/** Número listo para WhatsApp: solo cifras y con la característica del país elegido */
export function buildWhatsappPhone(raw: string, code: string): string {
  let digits = raw.replace(/\D/g, '');
  if (!digits) return '';

  // "+..." o "00...": ya trae la característica, manda lo escrito
  if (/^\s*(\+|00)/.test(raw)) return normalizeWhatsappPhone(raw);
  if (!code) return digits;

  if (code === ARGENTINA_CODE) {
    // 9 2944 556677: el 9 de celular lo agrega normalizeWhatsappPhone
    if (digits.length === 11 && digits.startsWith('9')) digits = digits.slice(1);
    return normalizeWhatsappPhone(digits);
  }

  // Escribieron también la característica aunque ya estaba elegida
  if (digits.startsWith(code) && digits.length > getPhoneCountry(code).maxDigits) {
    digits = digits.slice(code.length);
  }
  return code + digits.replace(/^0+/, '');
}
