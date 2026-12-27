import { Platform } from 'react-native';

let timer: ReturnType<typeof setTimeout> | null = null;

/** Refreshes the home-screen widget soon (debounced, so a burst of edits updates it once). */
export function scheduleWidgetUpdate(delayMs = 1500) {
  if (Platform.OS !== 'android') return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    updateWidgetNow().catch((e) => console.warn('Widget update failed', e));
  }, delayMs);
}

let running: Promise<void> | null = null;

/** Refresh every placed widget now. One refresh at a time; each widget is guarded on its own. */
export async function updateWidgetNow() {
  if (Platform.OS !== 'android') return;
  if (running) return running;
  running = (async () => {
    // Loaded lazily so web/tests never touch the native widget module.
    const { getWidgetInfo, requestWidgetUpdateById } = await import('react-native-android-widget');
    const { renderMoneyBunnyWidget } = await import('../widget/render');
    const { WIDGET_NAME } = await import('../widget/MoneyBunnyWidget');
    const placed = await getWidgetInfo(WIDGET_NAME);
    for (const w of placed) {
      try {
        await requestWidgetUpdateById({ widgetName: WIDGET_NAME, widgetId: w.widgetId, renderWidget: (info) => renderMoneyBunnyWidget(info) });
      } catch (e) {
        console.warn('Widget update failed', e);
      }
    }
  })().finally(() => {
    running = null;
  });
  return running;
}
