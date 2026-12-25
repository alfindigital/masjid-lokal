import {test,expect} from './support/cloud-server';

test('English onboarding preserves names and cents', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link',{name:'English'}).click();
  await expect(page.locator('html')).toHaveAttribute('lang','en');
  await page.getByRole('button',{name:'Sign in'}).click();
  await expect(page.getByText('Enter a valid email address.').first()).toBeVisible();
  await page.getByRole('tab',{name:'Register'}).click();
  await page.getByLabel('Full name').fill('Bendahara');
  await page.getByLabel('Email').fill('admin@english.test');
  await page.getByLabel('Password').fill('ExamplePassword102');
  await page.getByRole('button',{name:'Create account'}).click();
  await page.getByLabel('Mosque name').fill('Masjid Ringkasan');
  await page.getByLabel('Currency',{exact:false}).first().selectOption('USD');
  await page.getByRole('checkbox').check();
  await page.getByRole('button',{name:'Create mosque'}).click();
  await expect(page.getByTestId('total-balance')).toHaveText('USD 0.00');
  await expect(page.getByRole('heading',{name:'Masjid Ringkasan'})).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('total-balance')).toHaveText('USD 0.00');
});
