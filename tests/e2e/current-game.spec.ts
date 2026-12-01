import { expect, test } from '@playwright/test';

test('recent searches repeat the stored Riot ID and server and can be cleared', async ({ page }) => {
  const searches: unknown[] = [];
  await page.route('http://127.0.0.1:8787/v1/current-game', async (route) => {
    const headers = {
      'access-control-allow-origin': 'http://127.0.0.1:8791',
      'access-control-allow-headers': 'Content-Type',
      'access-control-allow-methods': 'POST',
    };
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers });
      return;
    }
    searches.push(route.request().postDataJSON());
    await route.fulfill({ status: 404, headers, json: { code: 'no_current_game' } });
  });

  await page.goto('/');
  const open = page.getByRole('button', { name: 'Current game', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Current game' });
  const recent = dialog.getByRole('region', { name: 'Recent searches' });
  const riotId = dialog.getByRole('textbox', { name: 'Riot ID' });
  const server = dialog.getByRole('combobox', { name: 'League server' });
  const find = dialog.getByRole('button', { name: 'Find game' });
  await open.click();
  await dialog.getByRole('combobox', { name: 'Lookup source' }).selectOption('worker');
  await riotId.fill('Example#TAG');
  await server.selectOption('euw1');
  await find.click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await server.selectOption('na1');
  await find.click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await expect(recent.getByRole('listitem')).toHaveCount(2);

  await page.reload();
  await open.click();
  await dialog.getByRole('combobox', { name: 'Lookup source' }).selectOption('worker');
  expect(searches).toHaveLength(2);
  const europe = recent.getByRole('button', { name: 'Example#TAG Europe West' });
  await europe.click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  expect(searches).toEqual([
    { riotId: 'Example#TAG', platform: 'euw1' },
    { riotId: 'Example#TAG', platform: 'na1' },
    { riotId: 'Example#TAG', platform: 'euw1' },
  ]);
  await expect(recent.getByRole('listitem')).toHaveCount(2);
  await expect(recent.getByRole('listitem').first().getByRole('button')).toHaveAccessibleName('Example#TAG Europe West');
  await expect(server).toHaveValue('euw1');

  await recent.getByRole('button', { name: 'Clear recent searches' }).click();
  await expect(recent).toHaveCount(0);
  await page.reload();
  await open.click();
  await expect(recent).toHaveCount(0);
});

test('current game search reviews a lineup without changing the saved draft', async ({ page }) => {
  const game = { focus: 516, allies: [516, 64, 61, 51, 101], enemies: [887, 35, 103, 22, 267], bans: [111] };
  let lookups = 0;
  await page.route('http://127.0.0.1:8787/v1/current-game', async (route) => {
    const headers = { 'access-control-allow-origin': 'http://127.0.0.1:8791' };
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: { ...headers, 'access-control-allow-headers': 'Content-Type', 'access-control-allow-methods': 'POST' } });
      return;
    }
    expect(route.request().method()).toBe('POST');
    expect(route.request().postDataJSON()).toEqual({ riotId: 'Example#NA1', platform: 'na1' });
    lookups++;
    await route.fulfill(lookups === 1
      ? { status: 404, headers, json: { code: 'no_current_game' } }
      : { status: 200, headers, json: game });
  });

  await page.goto('/');
  const launch = page.getByRole('button', { name: 'Current game', exact: true });
  await expect(launch).toBeEnabled();
  expect(lookups).toBe(0);
  const draftStorage = () => page.evaluate(() => localStorage.getItem('draftlab-draft-v1'));
  await expect.poll(draftStorage).toBeTruthy();
  const originalDraft = await draftStorage();
  await launch.click();
  const dialog = page.getByRole('dialog', { name: 'Current game' });
  const lookupSource = dialog.getByRole('combobox', { name: 'Lookup source' });
  await expect(lookupSource).toHaveValue('companion');
  await expect(dialog.getByRole('button', { name: 'Connect Companion' })).toBeVisible();
  await lookupSource.selectOption('worker');
  const riotId = dialog.getByRole('textbox', { name: 'Riot ID' });
  const search = dialog.getByRole('button', { name: 'Find game' });
  await riotId.fill('Example#NA1');
  await search.click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await expect(dialog.getByRole('region', { name: 'Opposing team' })).toHaveCount(0);
  await search.click();

  const allies = dialog.getByRole('region', { name: 'Player’s team' });
  const enemies = dialog.getByRole('region', { name: 'Opposing team' });
  await expect(allies.getByRole('listitem')).toHaveCount(5);
  await expect(enemies.getByRole('listitem')).toHaveCount(5);
  await expect(dialog.getByRole('region', { name: 'Current game bans' }).getByRole('listitem')).toHaveCount(1);
  await expect(riotId).toHaveValue('');
  await expect(dialog.getByRole('region', { name: 'Matchup analysis' })).toBeVisible();
  const ornn = allies.getByRole('combobox', { name: 'Ornn role' });
  const leeSin = allies.getByRole('combobox', { name: 'Lee Sin role' });
  await expect(ornn).toHaveValue('top');
  await expect(leeSin).toHaveValue('jungle');
  await ornn.selectOption('jungle');
  await expect(ornn).toHaveValue('jungle');
  await expect(leeSin).toHaveValue('top');
  await dialog.getByRole('button', { name: 'Close current game' }).click();
  await expect(dialog).toBeHidden();
  expect(await draftStorage()).toBe(originalDraft);
  expect(lookups).toBe(2);
  await page.setViewportSize({ width: 320, height: 700 });
  await expect(launch).toBeInViewport();
});

test('a companion match imports the reviewed lineup and pauses League sync', async ({ page, context }) => {
  const token = 't'.repeat(43);
  const headers = {
    'access-control-allow-origin': 'http://127.0.0.1:8791',
    'access-control-allow-methods': 'GET, POST',
    'access-control-allow-headers': 'X-DraftLab-Session, Content-Type',
  };
  let searches = 0;
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'permissions', {
      value: { query: async () => ({ state: 'granted', addEventListener() {}, removeEventListener() {} }) },
    });
  });
  await page.route('http://127.0.0.1:8767/api/**', async (route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers });
      return;
    }
    if (new URL(request.url()).pathname === '/api/state') {
      await route.fulfill({ headers, json: {
        status: 'champ_select', revision: 1, message: 'Champion select', bridgeProtocol: 1, currentGameLookup: true,
        champSelect: { sessionId: 'local-draft', championId: 120, locked: false, role: 'jungle' },
      } });
      return;
    }
    expect(new URL(request.url()).pathname).toBe('/api/current-game');
    expect(request.headers()['x-draftlab-session']).toBe(token);
    searches++;
    await route.fulfill({ headers, json: {
      focus: 516, allies: [516, 64, 61, 51, 101], enemies: [887, 35, 103, 22, 267], bans: ['wukong'],
    } });
  });
  await page.route('http://127.0.0.1:8787/v1/current-game', () => {
    throw Error('Riot lookup should only run when explicitly selected.');
  });

  await page.goto('/#' + new URLSearchParams({ companion: token, port: '8767' }));
  await expect(page.getByText('League · Live')).toBeVisible();
  await page.getByRole('button', { name: 'Current game', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Current game' });
  await expect(dialog.getByRole('combobox', { name: 'Lookup source' })).toHaveValue('companion');
  await expect(dialog.getByRole('option', { name: 'Via Companion', exact: true })).toBeAttached();
  expect(searches).toBe(0);
  await dialog.getByRole('textbox', { name: 'Riot ID' }).fill('Example#NA1');
  await dialog.getByRole('button', { name: 'Find game' }).click();
  await expect(dialog.getByRole('region', { name: 'Current game bans' }).getByRole('listitem')).toContainText('Wukong');
  await dialog.getByRole('combobox', { name: 'Gwen role' }).selectOption('middle');
  await dialog.getByRole('button', { name: 'Import match' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('League · Paused')).toBeVisible();
  await expect(page.getByLabel('Your Top pick preview')).toContainText('Ornn');
  await expect(page.getByRole('button', { name: 'Choose allied Jungle' })).toContainText('Lee Sin');
  await expect(page.getByRole('button', { name: 'Choose enemy Mid' })).toContainText('Gwen');
  await expect(page.getByRole('button', { name: 'Choose enemy Top' })).toContainText('Ahri');
  await expect(page.getByRole('button', { name: 'Unban Wukong' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Why Ornn?' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem('draftlab-draft-v1') ?? '{}');
    return { role: saved.draft?.role, selected: saved.selected, middle: saved.draft?.enemies.middle };
  })).toEqual({ role: 'top', selected: 516, middle: 887 });
  const swap = page.getByRole('button', { name: 'Swap teams' });
  await swap.click();
  await expect(page.getByLabel('Your Top pick preview')).toContainText('Ahri');
  await expect(page.getByRole('button', { name: 'Choose allied Mid' })).toContainText('Gwen');
  await expect(page.getByRole('button', { name: 'Choose enemy Top' })).toContainText('Ornn');
  await expect(page.getByRole('button', { name: 'Unban Wukong' })).toBeVisible();
  await swap.click();
  await expect(page.getByLabel('Your Top pick preview')).toContainText('Ornn');
  expect(searches).toBe(1);
});
