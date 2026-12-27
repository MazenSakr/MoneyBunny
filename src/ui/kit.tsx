import { MaterialCommunityIcons } from '@expo/vector-icons';
import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import React, { ReactNode, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleProp,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TextInputProps,
  TextStyle,
  View,
  ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { formatDate, ISODate, parts, toISODate } from '../domain/dates';
import { CURRENCY, formatAmount } from '../domain/money';
import { C, R, S, T, tint } from './theme';

type IconName = keyof typeof MaterialCommunityIcons.glyphMap;

export function Icon({ name, size = 22, color = C.text, style }: { name: string; size?: number; color?: string; style?: StyleProp<TextStyle> }) {
  return <MaterialCommunityIcons name={name as IconName} size={size} color={color} style={style} />;
}

export function IconTile({ icon, color = C.muted, size = 40, solid }: { icon: string; color?: string; size?: number; solid?: boolean }) {
  return (
    <View style={{ width: size, height: size, borderRadius: size * 0.28, backgroundColor: solid ? color : tint(color, 0.16), alignItems: 'center', justifyContent: 'center' }}>
      <Icon name={icon} size={size * 0.52} color={solid ? C.bg : color} />
    </View>
  );
}

export function Screen({ children, scroll = true, padded = false, bottomInset = 120, style }: { children: ReactNode; scroll?: boolean; padded?: boolean; bottomInset?: number; style?: StyleProp<ViewStyle> }) {
  const content = padded ? { paddingHorizontal: S.lg } : null;
  if (!scroll) return <View style={[styles.screen, content, style]}>{children}</View>;
  return (
    <ScrollView style={styles.screen} contentContainerStyle={[{ paddingBottom: bottomInset }, content, style]} keyboardShouldPersistTaps="handled">
      {children}
    </ScrollView>
  );
}

/** Formatted money: "EGP 1,234.50" with the currency and decimals de-emphasised. */
export function Money({
  value,
  size = 'md',
  color,
  sign = false,
  hideCurrency = false,
  style,
  strike,
}: {
  value: number;
  size?: 'hero' | 'xl' | 'lg' | 'md' | 'sm';
  color?: string;
  sign?: boolean;
  hideCurrency?: boolean;
  style?: StyleProp<TextStyle>;
  strike?: boolean;
}) {
  const base = { hero: T.hero, xl: T.h1, lg: T.h2, md: { ...T.body, fontWeight: '700' as const }, sm: { ...T.sub, fontWeight: '600' as const } }[size];
  const text = formatAmount(value, { sign });
  const [whole, frac] = text.split('.');
  const small = { fontSize: Math.round(base.fontSize * (size === 'hero' ? 0.45 : 0.75)), fontWeight: base.fontWeight };
  return (
    <Text style={[base, color ? { color } : null, strike ? { textDecorationLine: 'line-through', opacity: 0.5 } : null, style]} numberOfLines={1}>
      {!hideCurrency && <Text style={[small, { color: color ?? C.muted }]}>{CURRENCY} </Text>}
      {whole}
      {frac ? <Text style={small}>.{frac}</Text> : null}
    </Text>
  );
}

export function Row({
  icon,
  iconColor,
  tile = true,
  left,
  title,
  subtitle,
  right,
  rightSub,
  onPress,
  onLongPress,
  chevron,
  dim,
  danger,
  titleStyle,
}: {
  icon?: string;
  iconColor?: string;
  tile?: boolean;
  left?: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  right?: ReactNode;
  rightSub?: ReactNode;
  onPress?: () => void;
  onLongPress?: () => void;
  chevron?: boolean;
  dim?: boolean;
  danger?: boolean;
  titleStyle?: StyleProp<TextStyle>;
}) {
  return (
    <Pressable onPress={onPress} onLongPress={onLongPress} disabled={!onPress && !onLongPress} android_ripple={{ color: C.surface2 }} style={({ pressed }) => [styles.row, pressed && { backgroundColor: C.surface }, dim && { opacity: 0.55 }]}>
      {left ?? (icon ? tile ? <IconTile icon={icon} color={iconColor ?? (danger ? C.negative : C.muted)} /> : <Icon name={icon} color={iconColor ?? C.muted} /> : null)}
      <View style={{ flex: 1, minWidth: 0 }}>
        {typeof title === 'string' ? (
          <Text style={[T.body, { fontWeight: '600' }, danger && { color: C.negative }, titleStyle]} numberOfLines={1}>
            {title}
          </Text>
        ) : (
          title
        )}
        {subtitle ? typeof subtitle === 'string' ? <Text style={[T.sub, { marginTop: 2 }]} numberOfLines={1}>{subtitle}</Text> : subtitle : null}
      </View>
      {(right || rightSub) && (
        <View style={{ alignItems: 'flex-end', maxWidth: '50%' }}>
          {right}
          {rightSub ? typeof rightSub === 'string' ? <Text style={[T.caption, { marginTop: 2 }]}>{rightSub}</Text> : rightSub : null}
        </View>
      )}
      {chevron && <Icon name="chevron-right" size={20} color={C.faint} />}
    </Pressable>
  );
}

export function Section({ title, action, onAction, children, style }: { title?: string; action?: string; onAction?: () => void; children?: ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[{ marginTop: S.xl }, style]}>
      {title && (
        <View style={styles.sectionHeader}>
          <Text style={T.h2}>{title}</Text>
          {action && (
            <Pressable onPress={onAction} hitSlop={10}>
              <Text style={[T.sub, { color: C.text, fontWeight: '700' }]}>{action}</Text>
            </Pressable>
          )}
        </View>
      )}
      {children}
    </View>
  );
}

export function Label({ children, style }: { children: ReactNode; style?: StyleProp<TextStyle> }) {
  return <Text style={[T.label, { marginBottom: S.sm }, style]}>{children}</Text>;
}

export function Divider({ inset = 0 }: { inset?: number }) {
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: C.border, marginLeft: inset }} />;
}

export function Button({
  title,
  onPress,
  kind = 'primary',
  icon,
  disabled,
  style,
  small,
}: {
  title: string;
  onPress: () => void;
  kind?: 'primary' | 'secondary' | 'ghost' | 'danger';
  icon?: string;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  small?: boolean;
}) {
  const bg = { primary: C.accent, secondary: 'transparent', ghost: 'transparent', danger: 'transparent' }[kind];
  const fg = { primary: C.onAccent, secondary: C.text, ghost: C.text, danger: C.negative }[kind];
  const border = { primary: C.accent, secondary: C.faint, ghost: 'transparent', danger: C.negative }[kind];
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        styles.button,
        small && { height: 36, paddingHorizontal: S.lg },
        { backgroundColor: kind === 'primary' && pressed ? C.accentPressed : bg, borderColor: border, opacity: disabled ? 0.4 : 1, transform: [{ scale: pressed ? 0.98 : 1 }] },
        style,
      ]}
    >
      {icon && <Icon name={icon} size={small ? 16 : 20} color={fg} />}
      <Text style={{ color: fg, fontSize: small ? 13 : 15, fontWeight: '800', letterSpacing: 0.2 }}>{title}</Text>
    </Pressable>
  );
}

export function Chip({ label, selected, onPress, color, icon }: { label: string; selected?: boolean; onPress?: () => void; color?: string; icon?: string }) {
  return (
    <Pressable onPress={onPress} style={[styles.chip, selected && { backgroundColor: color ?? C.accent, borderColor: color ?? C.accent }]}>
      {icon && <Icon name={icon} size={16} color={selected ? C.bg : color ?? C.muted} />}
      <Text style={{ color: selected ? (color ? C.bg : C.onAccent) : C.text, fontWeight: '700', fontSize: 13 }} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

export interface ChipOption<K> {
  key: K;
  label: string;
  icon?: string;
  color?: string;
}

export function ChipSelect<K extends string | number>({
  options,
  value,
  onChange,
  wrap = false,
  allowNone = false,
}: {
  options: ChipOption<K>[];
  value: K | null | undefined;
  onChange: (k: K | null) => void;
  wrap?: boolean;
  allowNone?: boolean;
}) {
  const chips = options.map((o) => (
    <Chip key={String(o.key)} label={o.label} icon={o.icon} color={o.color} selected={o.key === value} onPress={() => onChange(allowNone && o.key === value ? null : o.key)} />
  ));
  if (wrap) return <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: S.sm }}>{chips}</View>;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: S.sm, paddingRight: S.lg }} keyboardShouldPersistTaps="handled">
      {chips}
    </ScrollView>
  );
}

export function Segmented<K extends string>({ options, value, onChange }: { options: { key: K; label: string }[]; value: K; onChange: (k: K) => void }) {
  return (
    <View style={styles.segmented}>
      {options.map((o) => {
        const on = o.key === value;
        return (
          <Pressable key={o.key} onPress={() => onChange(o.key)} style={[styles.segment, on && { backgroundColor: C.surface3 }]}>
            <Text style={{ color: on ? C.text : C.muted, fontWeight: '700', fontSize: 13 }} numberOfLines={1}>
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Field({ label, style, ...props }: TextInputProps & { label?: string }) {
  return (
    <View style={{ marginBottom: S.lg }}>
      {label && <Label>{label}</Label>}
      <TextInput placeholderTextColor={C.faint} selectionColor={C.accent} cursorColor={C.accent} style={[styles.input, props.multiline && { height: 88, textAlignVertical: 'top', paddingTop: S.md }, style]} {...props} />
    </View>
  );
}

/** Big amount entry: currency + large number, full width so it never overflows. */
export function AmountInput({ value, onChange, autoFocus, color = C.text, label }: { value: string; onChange: (s: string) => void; autoFocus?: boolean; color?: string; label?: string }) {
  return (
    <View style={{ paddingVertical: S.xl }}>
      {label && <Text style={[T.label, { marginBottom: S.sm }]}>{label}</Text>}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, width: '100%' }}>
        <Text style={{ color: C.muted, fontSize: 22, fontWeight: '800' }}>{CURRENCY}</Text>
        <TextInput
          value={value}
          onChangeText={(s) => onChange(s.replace(/[^0-9.,٠-٩]/g, ''))}
          keyboardType="decimal-pad"
          autoFocus={autoFocus}
          placeholder="0"
          placeholderTextColor={C.faint}
          selectionColor={C.accent}
          cursorColor={C.accent}
          style={{ flex: 1, minWidth: 0, width: '100%', color, fontSize: 52, fontWeight: '800', letterSpacing: -1.5, padding: 0 }}
        />
      </View>
    </View>
  );
}

function openPicker(value: ISODate, onChange: (d: ISODate) => void, setIos: (b: boolean) => void, min?: ISODate, max?: ISODate) {
  const { y, m, d } = parts(value);
  const toDate = (s?: ISODate) => (s ? new Date(parts(s).y, parts(s).m - 1, parts(s).d) : undefined);
  if (Platform.OS === 'android') {
    DateTimePickerAndroid.open({
      value: new Date(y, m - 1, d),
      mode: 'date',
      minimumDate: toDate(min),
      maximumDate: toDate(max),
      onChange: (e, date) => {
        if (e.type === 'set' && date) onChange(toISODate(date));
      },
    });
  } else setIos(true);
}

export function DateField({ label, value, onChange, min, max }: { label?: string; value: ISODate; onChange: (d: ISODate) => void; min?: ISODate; max?: ISODate }) {
  const [ios, setIos] = useState(false);
  return (
    <View style={{ marginBottom: S.lg }}>
      {label && <Label>{label}</Label>}
      <Pressable onPress={() => openPicker(value, onChange, setIos, min, max)} style={[styles.input, { flexDirection: 'row', alignItems: 'center', gap: S.sm }]}>
        <Icon name="calendar-blank-outline" size={18} color={C.muted} />
        <Text style={T.body}>{formatDate(value)}</Text>
        <Text style={[T.sub, { marginLeft: 'auto' }]}>{value}</Text>
      </Pressable>
      {ios && (
        <DateTimePicker
          value={new Date(parts(value).y, parts(value).m - 1, parts(value).d)}
          mode="date"
          onChange={(_, d) => {
            setIos(false);
            if (d) onChange(toISODate(d));
          }}
        />
      )}
    </View>
  );
}

export function SwitchRow({ title, subtitle, value, onChange }: { title: string; subtitle?: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <Pressable onPress={() => onChange(!value)} style={[styles.row, { paddingHorizontal: 0 }]}>
      <View style={{ flex: 1 }}>
        <Text style={[T.body, { fontWeight: '600' }]}>{title}</Text>
        {subtitle && <Text style={[T.sub, { marginTop: 2 }]}>{subtitle}</Text>}
      </View>
      <Switch value={value} onValueChange={onChange} trackColor={{ true: C.accent, false: C.surface3 }} thumbColor={C.text} />
    </Pressable>
  );
}

export function Empty({ icon, title, subtitle, action, onAction }: { icon: string; title: string; subtitle?: string; action?: string; onAction?: () => void }) {
  return (
    <View style={{ alignItems: 'center', paddingVertical: 48, paddingHorizontal: S.xl, gap: S.sm }}>
      <Icon name={icon} size={40} color={C.faint} />
      <Text style={[T.h3, { textAlign: 'center' }]}>{title}</Text>
      {subtitle && <Text style={[T.sub, { textAlign: 'center' }]}>{subtitle}</Text>}
      {action && onAction && <Button title={action} onPress={onAction} kind="secondary" small style={{ marginTop: S.md }} />}
    </View>
  );
}

export function Bar({ value, max, color = C.accent, height = 3 }: { value: number; max: number; color?: string; height?: number }) {
  const pct = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  return (
    <View style={{ height, borderRadius: height, backgroundColor: C.surface2, overflow: 'hidden' }}>
      <View style={{ width: `${pct * 100}%`, height, backgroundColor: color, borderRadius: height }} />
    </View>
  );
}

/** Small key/value line used in breakdowns. */
export function KV({ k, v, color, hint }: { k: string; v: number; color?: string; hint?: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 10, paddingHorizontal: S.lg }}>
      <View style={{ flex: 1 }}>
        <Text style={[T.body, { color: C.muted }]}>{k}</Text>
        {hint && <Text style={T.caption}>{hint}</Text>}
      </View>
      <Money value={v} size="md" color={color} />
    </View>
  );
}

/** Form layout: scrolling content + a sticky save button. */
export function Form({ children, onSave, saveLabel = 'Save', saveDisabled, extra }: { children: ReactNode; onSave: () => void; saveLabel?: string; saveDisabled?: boolean; extra?: ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: C.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={{ padding: S.lg, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
        {children}
      </ScrollView>
      <View style={{ padding: S.lg, paddingBottom: Math.max(insets.bottom, S.lg), borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border, gap: S.sm }}>
        {extra}
        <Button title={saveLabel} onPress={onSave} disabled={saveDisabled} />
      </View>
    </KeyboardAvoidingView>
  );
}

export function Pad({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[{ paddingHorizontal: S.lg }, style]}>{children}</View>;
}

export function Tag({ label, color = C.muted }: { label: string; color?: string }) {
  return (
    <View style={{ paddingHorizontal: 6, paddingVertical: 2, borderRadius: R.sm, backgroundColor: tint(color.startsWith('#') ? color : '#8B949E', 0.16) }}>
      <Text style={{ color, fontSize: 11, fontWeight: '800', letterSpacing: 0.3 }}>{label}</Text>
    </View>
  );
}

export const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.bg },
  row: { flexDirection: 'row', alignItems: 'center', gap: S.md, paddingHorizontal: S.lg, paddingVertical: 10, minHeight: 56 },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: S.lg, marginBottom: S.sm },
  button: { height: 50, borderRadius: R.pill, borderWidth: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: S.sm, paddingHorizontal: S.xl },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 34, paddingHorizontal: 14, borderRadius: R.pill, backgroundColor: C.surface2, borderWidth: 1, borderColor: C.surface2 },
  segmented: { flexDirection: 'row', backgroundColor: C.surface, borderRadius: R.md, padding: 3, marginBottom: S.lg },
  segment: { flex: 1, height: 34, alignItems: 'center', justifyContent: 'center', borderRadius: R.sm },
  input: { backgroundColor: C.surface, borderRadius: R.md, height: 50, paddingHorizontal: S.md, color: C.text, fontSize: 15, fontWeight: '500', borderWidth: 1, borderColor: C.surface2 },
});

/**
 * Whole-number input that lets you clear and retype freely. Only valid values
 * (within min..max) are passed on; leaving the field restores the last valid one.
 */
export function IntField({ label, value, onChange, min = 1, max = 9999 }: { label?: string; value: number; onChange: (n: number) => void; min?: number; max?: number }) {
  const [text, setText] = useState(String(value));
  const [focused, setFocused] = useState(false);
  const shown = focused ? text : String(value);
  return (
    <Field
      label={label}
      value={shown}
      keyboardType="number-pad"
      onFocus={() => {
        setText(String(value));
        setFocused(true);
      }}
      onBlur={() => setFocused(false)}
      onChangeText={(s) => {
        const digits = s.replace(/[^0-9]/g, '').slice(0, 4);
        setText(digits);
        const n = Number(digits);
        if (digits !== '' && n >= min && n <= max) onChange(n);
      }}
    />
  );
}
