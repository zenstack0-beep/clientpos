export function normalizeCustomerPhone(value: string) {
  const digits = value.replace(/\D/g, '');
  if (digits.startsWith('94') && digits.length === 11) return digits.slice(2);
  if (digits.startsWith('0') && digits.length === 10) return digits.slice(1);
  return digits;
}

export function customerPhonePattern(digits: string) {
  const format = (number: string) => [...number].join('\\D*');
  const variants = digits.length === 9 ? [digits, '0' + digits, '94' + digits] : [digits];
  return '^\\D*(?:' + variants.map(format).join('|') + ')\\D*$';
}
