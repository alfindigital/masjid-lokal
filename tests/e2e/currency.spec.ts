import { test, expect, registerUserAndCreateMasjid } from './support/cloud-server';
for (const currency of ['USD','MYR','SAR','IDR']) {
  test('currency '+currency, async ({page}) => {
    const slug = 'masjid-'+currency.toLowerCase();
    await registerUserAndCreateMasjid(page, {
      userName: 'Bendahara Uji', email: slug+'@masjid.test', password:'SandiKasMasjid1234',
      masjidName:'Masjid '+currency, slug, currency,
    });
    const idr = currency === 'IDR';
    const label = idr ? 'Rp' : currency;
    await page.getByRole('button',{ name:'Catat Saldo Awal' }).click();
    await page.getByLabel('Nominal saldo awal ('+label+')').fill(idr ? '1250' : '12.50');
    await page.getByRole('button',{name:'Simpan',exact:true}).click();
    await expect(page.getByTestId('total-balance')).toHaveText(idr ? 'Rp1.250' : currency+' 12,50');
    await page.reload();
    await expect(page.getByTestId('total-balance')).toHaveText(idr ? 'Rp1.250' : currency+' 12,50');
  });
}
