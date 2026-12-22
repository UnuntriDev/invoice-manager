"use client";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const COMMON_CURRENCIES = ["PLN", "EUR", "USD", "GBP", "CHF", "CZK"];

interface Props {
  id: string;
  value: string;
  onChange: (currency: string) => void;
}

export function CurrencySelect({ id, value, onChange }: Props) {
  // Import może przynieść walutę spoza listy; edycja nie może jej zgubić.
  const currencies = COMMON_CURRENCIES.includes(value)
    ? COMMON_CURRENCIES
    : [value, ...COMMON_CURRENCIES];

  return (
    <Select value={value} onValueChange={(next) => next && onChange(next)}>
      <SelectTrigger id={id} className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {currencies.map((currency) => (
          <SelectItem key={currency} value={currency}>
            {currency}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
