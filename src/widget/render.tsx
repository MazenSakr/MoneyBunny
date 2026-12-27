import React from 'react';
import type { WidgetInfo } from 'react-native-android-widget';
import { db } from '../lib/db';
import { widgetData } from '../services/widgetData';
import { migrate } from '../services/setup';
import { MoneyBunnyWidget } from './MoneyBunnyWidget';

/** Builds the widget from the database. Safe to call from the background task (app closed). */
export function renderMoneyBunnyWidget(info: Pick<WidgetInfo, 'width' | 'height'>) {
  let data;
  try {
    // The widget can refresh before the app is opened after an update: bring the schema up to date.
    migrate(db);
    data = widgetData(db);
  } catch (e) {
    console.warn('Widget data failed', e);
    data = { ready: false, spendable: 0, accessible: 0, safeToSpend: 0, cushion: 'covered' as const, wallets: [], attention: 0, cardIssue: false, hideAmounts: true, shortcuts: [], flash: null, updatedAt: Date.now() };
  }
  return <MoneyBunnyWidget data={data} width={info.width} height={info.height} />;
}
