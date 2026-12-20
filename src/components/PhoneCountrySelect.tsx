import React from 'react';
import { ChevronDown } from 'lucide-react';
import { PHONE_COUNTRIES, getPhoneCountry } from '../services/phoneCountries';

interface Props {
  code: string;
  onChange: (code: string) => void;
  disabled?: boolean;
}

/** Elegir la característica del país; la lista es la nativa del celular o la tablet */
export const PhoneCountrySelect: React.FC<Props> = ({ code, onChange, disabled }) => {
  const country = getPhoneCountry(code);
  return (
    <div className="relative shrink-0">
      <select
        aria-label="Característica del país"
        value={country.code}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        className="peer absolute inset-0 w-full h-full opacity-0 cursor-pointer disabled:cursor-not-allowed text-base text-eco-dark"
      >
        {PHONE_COUNTRIES.map((c) => (
          <option key={c.name} value={c.code}>
            {`${c.flag} ${c.name}${c.code ? ` +${c.code}` : ''}`}
          </option>
        ))}
      </select>
      <div
        aria-hidden="true"
        className="pointer-events-none h-full min-h-[54px] px-3 rounded-xl bg-white border-2 border-black/[0.1] peer-focus-visible:border-eco-dark peer-disabled:opacity-50 flex items-center gap-1.5 text-base font-extrabold text-eco-dark whitespace-nowrap"
      >
        <span>{country.flag}</span>
        <span className="font-mono">{country.code ? `+${country.code}` : 'Otro'}</span>
        <ChevronDown className="w-4 h-4 text-eco-creamDark" />
      </div>
    </div>
  );
};
