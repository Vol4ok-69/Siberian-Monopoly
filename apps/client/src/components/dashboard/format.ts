import { roundMoney } from '@monopoly/shared';

// Format an in-game amount with thousands separators, e.g. 1500 -> "$1,500", 78.57 -> "$78.57".
export const formatMoney = (amount: number): string => {
  const rounded = roundMoney(amount);
  const isWhole = Number.isInteger(rounded);
  return `$${rounded.toLocaleString('en-US', {
    minimumFractionDigits: isWhole ? 0 : 2,
    maximumFractionDigits: isWhole ? 0 : 2,
  })}`;
};
