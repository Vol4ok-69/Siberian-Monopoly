import { roundMoney } from '@monopoly/shared';

// Format an in-game amount with thousands separators using ru-RU locale.
export const formatMoney = (amount: number): string => {
  const rounded = roundMoney(amount);
  const isWhole = Number.isInteger(rounded);
  return `$${rounded.toLocaleString('ru-RU', {
    minimumFractionDigits: isWhole ? 0 : 2,
    maximumFractionDigits: isWhole ? 0 : 2,
  })}`;
};
