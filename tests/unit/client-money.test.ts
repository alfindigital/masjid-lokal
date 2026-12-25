import { expect, test } from 'vitest';
import { selectCurrency } from '../../src/client/ui/book-money';
import { evaluatePositiveAmount, formatLiveAmountText, parseSignedOpeningAmount } from '../../src/client/features/ledger/ledger-helpers';
import { formatRupiah } from '../../src/client/ui/format';

test.each(['USD','MYR','SAR'] as const)('minor units for %s', currency => {
  selectCurrency(currency);
  try {
    expect(formatLiveAmountText('12.50')).toBe('12.50');
    expect(evaluatePositiveAmount('12.50')).toMatchObject({ok:true,value:1250});
    expect(evaluatePositiveAmount('12.500').ok).toBe(false);
    expect(parseSignedOpeningAmount('-12,50',false)).toMatchObject({ok:true,value:-1250});
    expect(formatRupiah(1250)).toContain(currency);
  } finally { selectCurrency('IDR'); }
});
