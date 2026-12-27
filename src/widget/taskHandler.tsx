import type { WidgetTaskHandlerProps } from 'react-native-android-widget';
import { db } from '../lib/db';
import { formatAmount } from '../domain/money';
import { reverseEntry } from '../services/ops';
import { migrate } from '../services/setup';
import { logTemplate } from '../services/templates';
import { setWidgetFlash } from '../services/widgetData';
import { WIDGET_NAME } from './MoneyBunnyWidget';
import { renderMoneyBunnyWidget } from './render';

/**
 * Android calls this (in the background, even with the app closed) when a widget is
 * added, resized, due a refresh, or tapped on a custom action:
 *  - LOG_TEMPLATE: log one of your usual expenses at its typical amount
 *  - UNDO: undo the expense just logged from the widget (append-only reversal)
 */
export async function widgetTaskHandler(props: WidgetTaskHandlerProps) {
  if (props.widgetInfo.widgetName !== WIDGET_NAME) return;
  switch (props.widgetAction) {
    case 'WIDGET_ADDED':
    case 'WIDGET_UPDATE':
    case 'WIDGET_RESIZED':
      props.renderWidget(renderMoneyBunnyWidget(props.widgetInfo));
      break;
    case 'WIDGET_CLICK':
      handleClick(props.clickAction, props.clickActionData);
      props.renderWidget(renderMoneyBunnyWidget(props.widgetInfo));
      break;
    default:
      break;
  }
}

function handleClick(action: string | undefined, data: Record<string, unknown> | undefined) {
  try {
    migrate(db);
    if (action === 'LOG_TEMPLATE' && typeof data?.key === 'string') {
      const { entryId, template } = logTemplate(db, data.key);
      setWidgetFlash(db, { text: `✓ ${template.title} ${template.fixed ? '' : '~'}${formatAmount(template.amount)}`, entryId, error: false });
    } else if (action === 'UNDO' && typeof data?.entryId === 'number') {
      reverseEntry(db, data.entryId, 'Undone from widget');
      setWidgetFlash(db, { text: 'Undone', entryId: null, error: false });
    }
  } catch (e) {
    setWidgetFlash(db, { text: e instanceof Error ? e.message : "Couldn't log that", entryId: null, error: true });
  }
}
