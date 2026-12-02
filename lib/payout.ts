export type PayoutField = { value: string; manual?: boolean };

export function payoutForCost(payout: PayoutField, cost: string, multiplier?: number): PayoutField {
  if (payout.manual || !multiplier || !cost) return payout;
  return { value: (Number(cost) * multiplier).toFixed(2) };
}
