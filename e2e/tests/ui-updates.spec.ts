import { expect, test, type Page } from '@playwright/test';
import { openApp } from './helpers';

interface BridgeOptions {
  pending?: string | null;
  canApplyInPlace?: boolean;
  mobile?: boolean;
}

async function bridge(page: Page, opts: BridgeOptions | string | null = 'rc-next') {
  const config: BridgeOptions =
    typeof opts === 'object' && opts !== null
      ? opts
      : { pending: opts, canApplyInPlace: false, mobile: true };
  const pending = config.pending ?? null;
  const canApplyInPlace = config.canApplyInPlace ?? false;
  const mobile = config.mobile ?? true;

  if (mobile) {
    await page.setViewportSize({ width: 390, height: 844 });
  } else {
    await page.setViewportSize({ width: 1280, height: 800 });
  }

  await page.addInitScript(
    ({ pending, canApplyInPlace, mobile }) => {
      if (mobile) {
        Object.defineProperty(navigator, 'userAgent', {
          value:
            'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/130 Mobile Safari/537.36',
        });
      }
      let nextCallbackId = 1;
      const callbacks = new Map<number, (payload: unknown) => void>();
      const listeners = new Map<string, Set<number>>();
      const state = {
        calls: [] as string[],
        pending,
        fail: false,
        canApplyInPlace,
        emit(eventName: string, payload: unknown) {
          const ids = listeners.get(eventName);
          if (!ids) return;
          for (const id of ids) {
            callbacks.get(id)?.({ event: eventName, id, payload });
          }
        },
      };
      Object.assign(window, {
        __uiUpdatesTest: state,
        __OFFDESK_UI_VERSION__: 'rc-current',
        __TAURI_EVENT_PLUGIN_INTERNALS__: {
          unregisterListener(eventName: string, eventId: number) {
            listeners.get(eventName)?.delete(eventId);
          },
        },
        __TAURI_INTERNALS__: {
          metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
          transformCallback(cb: (payload: unknown) => void) {
            const id = nextCallbackId++;
            callbacks.set(id, cb);
            return id;
          },
          unregisterCallback(id: number) {
            callbacks.delete(id);
          },
          invoke: async (command: string, args?: Record<string, unknown>) => {
            state.calls.push(command);
            if (command === 'plugin:event|listen') {
              const eventName = String(args?.event ?? '');
              const handlerId = Number(args?.handler ?? 0);
              let set = listeners.get(eventName);
              if (!set) {
                set = new Set();
                listeners.set(eventName, set);
              }
              set.add(handlerId);
              return handlerId;
            }
            if (command === 'plugin:event|unlisten') {
              return null;
            }
            if (command === 'ui_ready') {
              if (args?.version !== 'rc-current') throw new Error('Wrong UI version');
              return null;
            }
            if (command === 'ui_check' && state.fail) throw new Error('Offline');
            if (command === 'ui_apply') {
              return Boolean(state.pending);
            }
            if (command === 'ui_status' || command === 'ui_check') {
              const base: Record<string, unknown> = {
                enabled: true,
                checking: false,
                currentVersion: 'rc-current',
                pendingVersion: state.pending,
                channel: 'rc',
                bridgeVersion: 1,
                error: null,
              };
              if (state.canApplyInPlace) {
                base.phase = state.pending ? 'ready' : 'idle';
                base.canApplyInPlace = true;
                base.downloadedBytes = 0;
                base.totalBytes = null;
                base.targetVersion = state.pending;
              }
              return base;
            }
            if (command === 'plugin:app|version') return '0.7.6';
            return null;
          },
        },
      });
    },
    { pending, canApplyInPlace, mobile },
  );
}

test('UI updates stage without reloading the active page', async ({ page }) => {
  await bridge(page);
  await page.goto('/login');
  await expect(page.getByText('Interface rc-next is ready.', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Got it', exact: true }).click();
  await expect(page.getByText('Interface rc-next is ready.', { exact: false })).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__uiUpdatesTest.calls)).toContain('ui_ready');
  expect(await page.evaluate(() => (window as any).__uiUpdatesTest.calls)).not.toContain('ui_recover');
});

async function openSettings(page: Page) {
  const mobileMenuBtn = page.getByTestId('precision-mobile-menu-btn');
  if (await mobileMenuBtn.isVisible().catch(() => false)) {
    await mobileMenuBtn.click();
  }
  await page.getByTestId('precision-nav-settings').click();
  // On a phone Settings opens on its list: the update cards are under 这台设备
  const device = page.getByTestId('precision-settings-nav-device');
  if (await page.getByTestId('precision-settings-back').isVisible().catch(() => false)) return;
  if (await device.isVisible().catch(() => false)) await device.click();
}

test('UI updates offer manual checks and retain the current version on failure', async ({ page }) => {
  await bridge(page, null);
  await openApp(page);
  await openSettings(page);
  await expect(page.getByText('Interface: rc-current · rc')).toBeVisible();
  await page.evaluate(() => {
    (window as any).__uiUpdatesTest.fail = true;
  });
  await page.getByRole('button', { name: 'Check interface updates', exact: true }).click();
  await expect(page.getByText('Could not check for interface updates:', { exact: false })).toContainText(
    'Offline',
  );
  await expect(page.getByText('Interface: rc-current · rc')).toBeVisible();
});

test('UI updates stay hidden in ordinary browsers', async ({ page }) => {
  await page.goto('/login');
  await expect(page.getByRole('button', { name: 'Check interface updates' })).toHaveCount(0);
});

test('UI updates show live byte progress and auto-reload in place via ui_apply', async ({ page }) => {
  await bridge(page, { pending: null, canApplyInPlace: true, mobile: true });
  await page.goto('/login');
  await expect.poll(() => page.evaluate(() => (window as any).__uiUpdatesTest.calls)).toContain(
    'plugin:event|listen',
  );

  // Emit live downloading progress event (48%)
  await page.evaluate(() => {
    (window as any).__uiUpdatesTest.emit('ui-update-progress', {
      enabled: true,
      checking: true,
      currentVersion: 'rc-current',
      pendingVersion: null,
      bridgeVersion: 1,
      channel: 'rc',
      error: null,
      phase: 'downloading',
      targetVersion: 'rc-next',
      downloadedBytes: Math.round(1.34 * 1024 * 1024),
      totalBytes: Math.round(2.8 * 1024 * 1024),
      canApplyInPlace: true,
    });
  });
  await expect(page.getByTestId('offdesk-notice')).toContainText('Updating UI 48%');

  // Emit verifying phase
  await page.evaluate(() => {
    (window as any).__uiUpdatesTest.emit('ui-update-progress', {
      enabled: true,
      checking: true,
      currentVersion: 'rc-current',
      pendingVersion: null,
      bridgeVersion: 1,
      channel: 'rc',
      error: null,
      phase: 'verifying',
      targetVersion: 'rc-next',
      downloadedBytes: Math.round(2.8 * 1024 * 1024),
      totalBytes: Math.round(2.8 * 1024 * 1024),
      canApplyInPlace: true,
    });
  });
  await expect(page.getByTestId('offdesk-notice')).toContainText('Verifying UI update…');

  // Emit ready -> starts cancellable 3s countdown and invokes ui_apply
  await page.evaluate(() => {
    (window as any).__uiUpdatesTest.pending = 'rc-next';
    (window as any).__uiUpdatesTest.emit('ui-update-progress', {
      enabled: true,
      checking: false,
      currentVersion: 'rc-current',
      pendingVersion: 'rc-next',
      bridgeVersion: 1,
      channel: 'rc',
      error: null,
      phase: 'ready',
      targetVersion: 'rc-next',
      downloadedBytes: Math.round(2.8 * 1024 * 1024),
      totalBytes: Math.round(2.8 * 1024 * 1024),
      canApplyInPlace: true,
    });
  });
  await expect(page.getByTestId('offdesk-notice')).toContainText('UI updated · reloading in');
  await expect(page.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible();

  await expect
    .poll(() => page.evaluate(() => (window as any).__uiUpdatesTest.calls), { timeout: 6000 })
    .toContain('ui_apply');
});

test('UI updates allow cancelling auto-reload and reloading manually from Settings', async ({
  page,
}) => {
  await bridge(page, { pending: null, canApplyInPlace: true, mobile: true });
  await openApp(page);
  await expect.poll(() => page.evaluate(() => (window as any).__uiUpdatesTest.calls)).toContain(
    'plugin:event|listen',
  );

  await page.evaluate(() => {
    (window as any).__uiUpdatesTest.pending = 'rc-next';
    (window as any).__uiUpdatesTest.emit('ui-update-progress', {
      enabled: true,
      checking: false,
      currentVersion: 'rc-current',
      pendingVersion: 'rc-next',
      bridgeVersion: 1,
      channel: 'rc',
      error: null,
      phase: 'ready',
      targetVersion: 'rc-next',
      downloadedBytes: 1024,
      totalBytes: 1024,
      canApplyInPlace: true,
    });
  });

  await expect(page.getByTestId('offdesk-notice')).toContainText('UI updated · reloading in');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByTestId('offdesk-notice')).toHaveCount(0);

  // Confirm ui_apply was NOT called after cancel
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => (window as any).__uiUpdatesTest.calls)).not.toContain('ui_apply');

  // Open Settings and click reload now
  await openSettings(page);
  await expect(page.getByText('Interface rc-next is ready to reload.')).toBeVisible();
  await page.getByTestId('ui-update-reload-now').click();

  await expect
    .poll(() => page.evaluate(() => (window as any).__uiUpdatesTest.calls))
    .toContain('ui_apply');
});

test('UI updates defer auto-reload while editing an unsaved note and resume once cleared', async ({
  page,
}) => {
  await bridge(page, { pending: null, canApplyInPlace: true, mobile: true });
  await openApp(page);
  await expect.poll(() => page.evaluate(() => (window as any).__uiUpdatesTest.calls)).toContain(
    'plugin:event|listen',
  );

  // On mobile IM inbox mode, open the first conversation if we landed on the inbox list
  const firstInboxRow = page.locator('[data-testid^="mobile-im-row-"]').first();
  if (await firstInboxRow.isVisible().catch(() => false)) {
    await firstInboxRow.click();
  }

  // Type unsaved text in ODK chat composer
  const composer = page.getByTestId('precision-chat-composer');
  await expect(composer).toBeVisible();
  await composer.fill('unsaved note in progress');

  // Emit ready while composer has unsaved text & focus -> countdown must NOT start
  await page.evaluate(() => {
    (window as any).__uiUpdatesTest.pending = 'rc-next';
    (window as any).__uiUpdatesTest.emit('ui-update-progress', {
      enabled: true,
      checking: false,
      currentVersion: 'rc-current',
      pendingVersion: 'rc-next',
      bridgeVersion: 1,
      channel: 'rc',
      error: null,
      phase: 'ready',
      targetVersion: 'rc-next',
      downloadedBytes: 1024,
      totalBytes: 1024,
      canApplyInPlace: true,
    });
  });
  await page.waitForTimeout(400);
  await expect(page.getByTestId('offdesk-notice')).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__uiUpdatesTest.calls)).not.toContain('ui_apply');

  // Clear unsaved text and blur -> countdown resumes cleanly
  await composer.fill('');
  await composer.blur();
  await expect(page.getByTestId('offdesk-notice')).toContainText('UI updated · reloading in');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
});
