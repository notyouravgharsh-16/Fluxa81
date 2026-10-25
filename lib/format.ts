export const CURRENCY_OPTIONS = [
  { code: "INR", symbol: "₹", label: "INR (₹) [Default]" },
  { code: "USD", symbol: "$", label: "USD ($)" },
  { code: "EUR", symbol: "€", label: "EUR (€)" },
  { code: "GBP", symbol: "£", label: "GBP (£)" },
  { code: "AED", symbol: "د.إ", label: "AED (د.إ)" },
  { code: "SAR", symbol: "﷼", label: "SAR (﷼)" },
] as const;

export const CURRENCY_SYMBOLS: Record<string, string> = {
  INR: "₹",
  USD: "$",
  EUR: "€",
  GBP: "£",
  AED: "د.إ",
  SAR: "﷼",
};

export function getCurrencySymbol(currency?: string | null): string {
  if (!currency) return "₹";
  return CURRENCY_SYMBOLS[currency] || currency;
}

export interface OrgSettings {
  currency?: string | null;
  bwPrice?: number | string | null;
  colorPrice?: number | string | null;
}

export function formatPrice(
  amount: number | string | null | undefined,
  currencyOrSettings?: string | OrgSettings | null
): string {
  const num = Number(amount || 0);
  const currencyStr =
    typeof currencyOrSettings === "string"
      ? currencyOrSettings
      : currencyOrSettings?.currency;
  const symbol = getCurrencySymbol(currencyStr);
  return `${symbol}${num.toFixed(2)}`;
}

