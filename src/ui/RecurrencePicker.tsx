import React from 'react';
import { Text, View } from 'react-native';
import { parts, weekday, WEEKDAY_NAMES } from '../domain/dates';
import { describeRule, Rule } from '../domain/recurrence';
import { ChipSelect, IntField, Label } from './kit';
import { S, T } from './theme';

type Freq = 'months' | 'weeks' | 'days' | 'years' | 'once';

/** Builds a recurrence rule. The rule is anchored to `start` where it makes sense. */
export function RecurrencePicker({ rule, onChange, start, allowOnce = true }: { rule: Rule; onChange: (r: Rule) => void; start: string; allowOnce?: boolean }) {
  const setFreq = (f: Freq | null) => {
    if (!f) return;
    const { m, d } = parts(start);
    if (f === 'months') onChange({ freq: 'months', interval: 1, day: d });
    if (f === 'weeks') onChange({ freq: 'weeks', interval: 1, weekday: weekday(start) });
    if (f === 'days') onChange({ freq: 'days', interval: 1 });
    if (f === 'years') onChange({ freq: 'years', interval: 1, month: m, day: d });
    if (f === 'once') onChange({ freq: 'once' });
  };
  const options: { key: Freq; label: string }[] = [
    { key: 'months', label: 'Monthly' },
    { key: 'weeks', label: 'Weekly' },
    { key: 'days', label: 'Every N days' },
    { key: 'years', label: 'Yearly' },
  ];
  if (allowOnce) options.push({ key: 'once', label: 'Once' });
  return (
    <View style={{ marginBottom: S.lg }}>
      <Label>Repeats</Label>
      <ChipSelect options={options} value={rule.freq} onChange={setFreq} />
      <View style={{ height: S.md }} />
      {rule.freq === 'months' && (
        <View style={{ flexDirection: 'row', gap: S.md }}>
          <View style={{ flex: 1 }}>
            <IntField label="Every N months" value={rule.interval} min={1} max={60} onChange={(n) => onChange({ ...rule, interval: n })} />
          </View>
          <View style={{ flex: 1 }}>
            <IntField label="On day" value={rule.day} min={1} max={31} onChange={(n) => onChange({ ...rule, day: n })} />
          </View>
        </View>
      )}
      {rule.freq === 'weeks' && (
        <>
          <ChipSelect wrap options={WEEKDAY_NAMES.map((n, i) => ({ key: i, label: n.slice(0, 3) }))} value={rule.weekday} onChange={(k) => k != null && onChange({ ...rule, weekday: k })} />
          <View style={{ height: S.md }} />
          <IntField label="Every N weeks" value={rule.interval} min={1} max={52} onChange={(n) => onChange({ ...rule, interval: n })} />
        </>
      )}
      {rule.freq === 'days' && <IntField label="Every N days" value={rule.interval} min={1} max={365} onChange={(n) => onChange({ ...rule, interval: n })} />}
      <Text style={T.caption}>{describeRule(rule)}</Text>
    </View>
  );
}
