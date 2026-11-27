export function maskedPhone(value) {
  if (typeof value !== 'string') return null;
  if (/^\d{3}•{7}$/.test(value)) return value;
  if (!/^\+?[\d\s().-]+$/.test(value)) return null;
  const digits = value.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) return null;
  const national = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
  return national.slice(0, 3) + '•••••••';
}

// Hide dialable numbers in intake fields and in the live transcript.
export function maskPhoneText(text) {
  if (typeof text !== 'string') return text;
  return text.replace(/(?<![\w•])\+?\(?\d(?:[ ().-]*\d){9,14}(?![\w•])/g, value => maskedPhone(value) || value);
}
