import React from 'react';
import { FlexWidget, IconWidget, TextWidget } from 'react-native-android-widget';
import { formatAmount } from '../domain/money';
import type { WidgetData } from '../services/widgetData';

/*
 * Home-screen widget. Rendered by Android from a background task, so it can only use
 * the widget primitives (no React Native views, no hooks). Adapts to its size:
 *  - small: spendable + quick add
 *  - taller: wallets underneath, as many as fit
 */

export const WIDGET_NAME = 'MoneyBunny';

const C = {
  bg: '#0D1117',
  surface: '#161B22',
  text: '#E6EDF3',
  muted: '#8B949E',
  faint: '#6E7681',
  accent: '#FF2D87',
  negative: '#F85149',
  positive: '#3FB950',
  warning: '#D29922',
} as const;
const ICONS = 'MaterialCommunityIcons';
const glyph = (hex: number) => String.fromCodePoint(hex);
const PLUS = glyph(0xf0415);
const RABBIT = glyph(0xf0907);
const ALERT = glyph(0xf0028);

const money = (p: number, hide: boolean) => (hide ? '••••' : formatAmount(p, { decimals: 'never' }));

export function MoneyBunnyWidget({ data, width, height }: { data: WidgetData; width: number; height: number }) {
  if (!data.ready) {
    return (
      <FlexWidget clickAction="OPEN_APP" style={{ height: 'match_parent', width: 'match_parent', backgroundColor: C.bg, borderRadius: 22, padding: 16, justifyContent: 'center', alignItems: 'center' }}>
        <IconWidget font={ICONS} icon={RABBIT} size={28} style={{ color: C.accent }} />
        <TextWidget text="Open MoneyBunny to get started" style={{ color: C.muted, fontSize: 13, marginTop: 6 }} />
      </FlexWidget>
    );
  }

  const compact = width < 220;
  // Space budget (dp): header + amount ~80, footer ~44, flash 34, shortcut row 40, wallet row 26.
  let room = height - 28 - (compact ? 74 : 90) - 44;
  const flash = data.flash;
  if (flash) room -= 34;
  const perRow = Math.max(1, Math.floor((width - 28 + 6) / (compact ? 96 : 118)));
  const shortcutRows = data.shortcuts.length ? Math.max(0, Math.min(2, Math.floor(room / 40), Math.ceil(data.shortcuts.length / perRow))) : 0;
  room -= shortcutRows * 40;
  const shortcuts = data.shortcuts.slice(0, shortcutRows * perRow);
  const rows: (typeof shortcuts)[] = [];
  for (let i = 0; i < shortcuts.length; i += perRow) rows.push(shortcuts.slice(i, i + perRow));
  const walletRows = Math.max(0, Math.floor((room - 8) / 26));
  const wallets = data.wallets.slice(0, walletRows);
  const negative = data.safeToSpend < 0;
  const verdictColor = data.cushion === 'covered' ? C.positive : data.cushion === 'short' ? C.negative : C.warning;

  return (
    <FlexWidget
      clickAction="OPEN_URI"
      clickActionData={{ uri: 'moneybunny:///' }}
      style={{ height: 'match_parent', width: 'match_parent', backgroundColor: C.bg, borderRadius: 22, padding: 14, flexDirection: 'column', justifyContent: 'space-between' }}
    >
      <FlexWidget style={{ width: 'match_parent', flexDirection: 'column' }}>
        <FlexWidget style={{ width: 'match_parent', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <FlexWidget style={{ flexDirection: 'row', alignItems: 'center' }}>
            <IconWidget font={ICONS} icon={RABBIT} size={14} style={{ color: C.accent }} />
            <TextWidget text="  SAFE TO SPEND" style={{ color: C.muted, fontSize: 11, fontWeight: '700', letterSpacing: 1 }} />
            <FlexWidget style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: verdictColor, marginLeft: 6 }} />
          </FlexWidget>
          {data.attention > 0 && (
            <FlexWidget
              clickAction="OPEN_URI"
              clickActionData={{ uri: 'moneybunny:///' }}
              style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: data.cardIssue ? C.negative : C.accent, borderRadius: 10, paddingHorizontal: 7, paddingVertical: 2 }}
            >
              {data.cardIssue && <IconWidget font={ICONS} icon={ALERT} size={11} style={{ color: '#FFFFFF' }} />}
              <TextWidget text={`${data.cardIssue ? ' ' : ''}${data.attention}`} style={{ color: '#FFFFFF', fontSize: 11, fontWeight: '700' }} />
            </FlexWidget>
          )}
        </FlexWidget>
        <FlexWidget style={{ flexDirection: 'row', alignItems: 'flex-end', marginTop: 6 }}>
          <TextWidget text="EGP " style={{ color: C.muted, fontSize: compact ? 13 : 15, fontWeight: '800' }} />
          <TextWidget
            text={money(data.safeToSpend, data.hideAmounts)}
            maxLines={1}
            style={{ color: negative && !data.hideAmounts ? C.negative : C.text, fontSize: compact ? 26 : 32, fontWeight: '800', letterSpacing: -0.5 }}
          />
        </FlexWidget>
        {!compact && !data.hideAmounts && (
          <TextWidget text={`Spendable EGP ${money(data.spendable, false)}`} style={{ color: C.faint, fontSize: 11, marginTop: 2 }} />
        )}
      </FlexWidget>

      {flash && (
        <FlexWidget style={{ width: 'match_parent', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: flash.error ? '#3A1517' : C.surface, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 6, marginTop: 8 }}>
          <TextWidget text={flash.text} maxLines={1} truncate="END" style={{ color: flash.error ? C.negative : C.text, fontSize: 12, fontWeight: '600' }} />
          {flash.entryId != null && !flash.error && (
            <FlexWidget clickAction="UNDO" clickActionData={{ entryId: flash.entryId }} style={{ paddingHorizontal: 8, paddingVertical: 2 }}>
              <TextWidget text="Undo" style={{ color: C.accent, fontSize: 12, fontWeight: '700' }} />
            </FlexWidget>
          )}
        </FlexWidget>
      )}

      {rows.length > 0 && (
        <FlexWidget style={{ width: 'match_parent', flexDirection: 'column', marginTop: 8 }}>
          {rows.map((row, i) => (
            <FlexWidget key={i} style={{ width: 'match_parent', flexDirection: 'row', marginTop: i ? 6 : 0, flexGap: 6 }}>
              {row.map((t) => (
                <FlexWidget
                  key={t.key}
                  clickAction="LOG_TEMPLATE"
                  clickActionData={{ key: t.key }}
                  style={{ flex: 1, height: 34, flexDirection: 'column', justifyContent: 'center', backgroundColor: C.surface, borderRadius: 12, paddingHorizontal: 9 }}
                >
                  <TextWidget text={t.title} maxLines={1} truncate="END" style={{ color: C.text, fontSize: 12, fontWeight: '700' }} />
                  {!data.hideAmounts && <TextWidget text={`${t.fixed ? '' : '~'}${money(t.amount, false)}`} maxLines={1} style={{ color: C.faint, fontSize: 10 }} />}
                </FlexWidget>
              ))}
            </FlexWidget>
          ))}
        </FlexWidget>
      )}

      {wallets.length > 0 && (
        <FlexWidget style={{ width: 'match_parent', flexDirection: 'column', marginTop: 8 }}>
          {wallets.map((w) => (
            <FlexWidget key={w.name} style={{ width: 'match_parent', height: 26, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <FlexWidget style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
                <FlexWidget style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: w.color as `#${string}` }} />
                <TextWidget text={`  ${w.name}`} maxLines={1} truncate="END" style={{ color: C.muted, fontSize: 13 }} />
              </FlexWidget>
              <TextWidget
                text={money(w.spendable, data.hideAmounts)}
                style={{ color: w.spendable < 0 && !data.hideAmounts ? C.negative : C.text, fontSize: 13, fontWeight: '700' }}
              />
            </FlexWidget>
          ))}
        </FlexWidget>
      )}

      <FlexWidget style={{ width: 'match_parent', flexDirection: 'row', justifyContent: 'flex-end', marginTop: 8 }}>
        <FlexWidget
          clickAction="OPEN_URI"
          clickActionData={{ uri: 'moneybunny:///new/expense' }}
          style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: C.accent, borderRadius: 18, paddingHorizontal: compact ? 10 : 14, paddingVertical: 7 }}
        >
          <IconWidget font={ICONS} icon={PLUS} size={16} style={{ color: '#FFFFFF' }} />
          {!compact && <TextWidget text=" Expense" style={{ color: '#FFFFFF', fontSize: 13, fontWeight: '700' }} />}
        </FlexWidget>
      </FlexWidget>
    </FlexWidget>
  );
}
