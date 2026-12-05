import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

function firstRecommendation(page: Page) {
  return page.getByRole('button', { name: /^Inspect / }).first();
}

async function ready(page: Page) {
  await page.goto('/');
  await expect(firstRecommendation(page)).toBeVisible();
}

async function pick(page: Page, slot: Locator, champion: string) {
  await slot.press('Enter');
  const picker = page.getByRole('dialog');
  const search = picker.getByRole('searchbox');
  await expect(search).toBeFocused();
  await search.fill(champion);
  await picker
    .getByRole('button', { name: 'Pick ' + champion, exact: true })
    .click();
}

async function drag(page: Page, source: Locator, target: Locator) {
  const from = await source.boundingBox();
  const to = await target.boundingBox();
  if (!from || !to) throw Error('Missing draft slot');
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 });
  await page.mouse.up();
}

test('pool coverage suggests a champion and adds them to the saved pool', async ({ page }) => {
  await ready(page);
  await page.getByRole('button', { name: 'Edit your champion pool' }).click();
  const pool = page.getByRole('dialog', { name: 'Your Jungle pool' });
  const search = pool.getByRole('searchbox');
  await search.fill('Amumu');
  await pool.getByRole('button', { name: 'Add Amumu to your Jungle pool' }).click();
  const additions = pool.getByRole('region', { name: 'Best additions' });
  const suggestion = additions.getByRole('button').first();
  await expect(suggestion).toBeVisible();
  await expect(suggestion).toHaveAccessibleDescription(/^Helps (against|with) /);
  const name = (await suggestion.getAttribute('aria-label'))?.match(/^Add (.+) to your pool$/)?.[1];
  expect(name).toBeTruthy();
  await page.setViewportSize({ width: 390, height: 700 });
  await expect(search).toBeVisible();
  await expect(additions).toBeHidden();
  await pool.getByRole('button', { name: 'Analysis', exact: true }).click();
  await expect(search).toBeHidden();
  await suggestion.click();
  await pool.getByRole('button', { name: 'Close champion pool' }).click();
  await page.reload();
  await page.getByRole('button', { name: 'Edit your champion pool' }).click();
  await pool.getByRole('button', { name: 'Champions', exact: true }).click();
  await expect(pool.getByRole('button', {
    name: `Remove ${name} from your Jungle pool`, exact: true, pressed: true,
  })).toBeVisible();
});

test('counter risk follows open enemy roles and clears for a complete enemy team', async ({ page }) => {
  await ready(page);
  const amumu = page.locator('#rankings').getByRole('button', { name: /^Amumu matchup WR delta spread/ });
  await expect(amumu).toHaveAccessibleName(/five open enemy roles/);
  await pick(page, page.getByRole('button', { name: 'Choose enemy Top' }), 'Garen');
  await expect(amumu).toHaveAccessibleName(/4 open enemy roles/);
  for (const [role, champion] of [['Jungle', 'Lee Sin'], ['Mid', 'Ahri'], ['Bot', 'Ashe'], ['Support', 'Nami']]) {
    await pick(page, page.getByRole('button', { name: `Choose enemy ${role}` }), champion);
  }
  await expect(amumu).toHaveText('—');
});

test('the pool opens on Full draft and keeps the same decisions available in Lane', async ({ page }) => {
  await ready(page);
  await page.getByRole('button', { name: 'Select Support role' }).click();
  await page.getByRole('button', { name: 'Edit your champion pool' }).click();
  const pool = page.getByRole('dialog', { name: 'Your Support pool' });
  for (const champion of ['Nami', 'Milio']) {
    await pool.getByRole('searchbox').fill(champion);
    await pool.getByRole('button', { name: `Add ${champion} to your Support pool` }).click();
  }
  const lane = pool.getByRole('button', { name: 'Lane', exact: true });
  const draft = pool.getByRole('button', { name: 'Full draft', exact: true });
  const shared = pool.getByText('Shared weaknesses', { exact: true });
  const sharedPair = pool.getByText(/Nami & Milio/);
  await expect(draft).toHaveAttribute('aria-pressed', 'true');
  await expect(pool.getByText('Draft coverage', { exact: true })).toBeVisible();
  await expect(pool.getByText('Roles scored', { exact: true })).toHaveCount(0);
  await expect(shared).toBeVisible();
  await expect(sharedPair).toBeHidden();

  await page.setViewportSize({ width: 390, height: 700 });
  await pool.getByRole('button', { name: 'Analysis', exact: true }).click();
  const additions = pool.getByRole('region', { name: 'Best additions' });
  const gaps = pool.getByRole('region', { name: 'Biggest gaps' });
  await expect(additions.getByText(/^Helps (against|with) /).first()).toBeVisible();
  await expect(gaps).toBeVisible();
  await expect(pool.getByRole('table')).toHaveCount(0);
  await pool.getByText('Coverage details', { exact: true }).click();
  await expect(pool.getByRole('table').getByRole('rowheader')).toHaveCount(9);
  await shared.click();
  await expect(sharedPair).toBeVisible();

  await lane.click();
  await expect(pool.getByRole('table')).toHaveCount(0);
  await expect(pool.getByText('Lane coverage', { exact: true })).toBeVisible();
  await expect(pool.getByText('Best blind pick', { exact: true })).toBeVisible();
  await expect(additions).toBeVisible();
  await expect(gaps).toBeVisible();
  await expect(sharedPair).toBeVisible();
  await pool.getByRole('button', { name: 'Close champion pool' }).click();
  await page.getByRole('button', { name: 'Edit your champion pool' }).click();
  await expect(draft).toHaveAttribute('aria-pressed', 'true');
});

test('enemy draft edge updates with picks and an enemy role load failure leaves the allied score available', async ({ page }) => {
  await ready(page);
  const alliedEdge = page.getByRole('status', { name: 'Allied draft edge' });
  const enemyEdge = page.getByRole('status', { name: 'Enemy draft edge' });
  const top = page.getByRole('button', { name: 'Choose enemy Top' });
  const profile = '**/data/draft/top.json?*';
  const score = /^[+-]?\d+\.\d{2}$/;
  await expect(enemyEdge).toHaveText('—');

  await page.route(profile, (route) => route.fulfill({ status: 503 }));
  const failed = page.waitForResponse((response) =>
    response.url().includes('/data/draft/top.json') && response.status() === 503,
  );
  await pick(page, top, 'Garen');
  await failed;
  await expect(alliedEdge).toHaveText(score);
  await expect(enemyEdge).toHaveText('—');

  await page.unroute(profile);
  const exclude = page.getByRole('button', { name: 'Exclude Garen from calculations' });
  await exclude.click();
  await exclude.click();
  await expect(enemyEdge).toHaveText(score);
  await exclude.click();
  await expect(enemyEdge).toHaveText('—');
});

test('manual swaps are saved and can be released when auto roles are enabled', async ({
  page,
}) => {
  await ready(page);
  const top = page.getByRole('button', { name: 'Choose enemy Top' });
  const mid = page.getByRole('button', { name: 'Choose enemy Mid' });
  await pick(page, top, 'Garen');
  await pick(page, mid, 'Ahri');
  await drag(page, top, mid);
  await expect(top).toContainText('Ahri');
  await expect(mid).toContainText('Garen');

  const exclude = page.getByRole('button', {
    name: 'Exclude Garen from calculations',
  });
  await exclude.press('Space');
  await expect(exclude).toBeFocused();
  await expect(exclude).toHaveAttribute('aria-pressed', 'true');

  await page.reload();
  await expect(top).toContainText('Ahri');
  await expect(mid).toContainText('Garen');
  await expect(exclude).toHaveAttribute('aria-pressed', 'true');

  const clearPins = page.getByRole('button', { name: 'Clear role pins' });
  await expect(clearPins).toBeHidden();
  await expect(mid.getByText('Pinned', { exact: true })).toBeHidden();

  await page.getByRole('button', { name: /^Settings/ }).click();
  const settings = page.getByRole('dialog', { name: 'Draft settings' });
  await settings.getByRole('checkbox', { name: 'Auto guess roles' }).check();
  await settings.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(mid).toContainText('Garen');
  await expect(mid.getByText('Pinned', { exact: true })).toBeVisible();
  await clearPins.click();
  await expect(clearPins).toBeHidden();
});

test('a patch filter survives a reload', async ({ page }) => {
  await ready(page);
  const settings = page.getByRole('button', { name: /^Settings/ });
  const dialog = page.getByRole('dialog', { name: 'Draft settings' });
  const patches = dialog.getByRole('checkbox', { name: /^\d+\.\d+$/ });

  await settings.click();
  await dialog.getByText('Patches', { exact: true }).click();
  for (const patch of (await patches.all()).slice(1)) await patch.uncheck();
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(firstRecommendation(page)).toBeVisible();

  await page.reload();
  await expect(firstRecommendation(page)).toBeVisible();
  await settings.click();
  await dialog.getByText('Patches', { exact: true }).click();
  await expect(patches.first()).toBeChecked();
  await expect(patches.nth(1)).not.toBeChecked();
});

test('a failed dataset switch keeps the draft usable and allows a retry', async ({
  page,
}) => {
  await ready(page);
  const top = page.getByRole('button', { name: 'Choose enemy Top' });
  await pick(page, top, 'Garen');
  const selector = page.getByRole('combobox', { name: 'Rank dataset' });
  const initial = await selector.inputValue();
  const catalog = '**/data/emerald-plus/draft/catalog.json?*';

  await page.route(catalog, (route) => route.fulfill({ status: 503 }));
  const failed = page.waitForResponse(
    (response) =>
      response.url().includes('/emerald-plus/draft/catalog.json') &&
      response.status() === 503,
  );
  await selector.selectOption('emerald-plus');
  await failed;
  await expect(selector).toHaveValue(initial);
  await expect(firstRecommendation(page)).toBeVisible();
  await expect(top).toContainText('Garen');

  await page.unroute(catalog);
  await selector.selectOption('emerald-plus');
  await expect(firstRecommendation(page)).toBeVisible();
  await expect(selector).toHaveValue('emerald-plus');
  await expect(top).toContainText('Garen');
});
