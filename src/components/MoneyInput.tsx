import React from 'react';

interface Props extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'> {
  value: number;
  onChange: (value: number) => void;
}

/** Monto en pesos: teclado numérico y punto de miles mientras se escribe */
export const MoneyInput: React.FC<Props> = ({ value, onChange, ...rest }) => (
  <input
    {...rest}
    type="text"
    inputMode="numeric"
    autoComplete="off"
    placeholder="0"
    value={value ? value.toLocaleString('es-AR') : ''}
    onChange={(e) => onChange(Number(e.target.value.replace(/\D/g, '').slice(0, 9)) || 0)}
  />
);
