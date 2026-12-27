import { Stack } from 'expo-router';
import { File, Paths } from 'expo-file-system';
import { shareAsync } from 'expo-sharing';
import React, { useEffect, useState } from 'react';
import { Alert, Text, TextInput, View } from 'react-native';
import { hasSmsPermission, listSenders, requestSmsPermission, smsAvailable } from '../../modules/sms-reader';
import { toISODate } from '../domain/dates';
import { db } from '../lib/db';
import { syncSms } from '../lib/smsSync';
import { importSmsCsv } from '../lib/csvImport';
import { useData, useStore } from '../lib/store';
import { getSenders, labelingExport, reparseAll, setSenders } from '../services/sms';
import { Button, Empty, Icon, Pad, Row, Screen, Section, styles as kit } from '../ui/kit';
import { C, S, T } from '../ui/theme';

type Sender = { address: string; count: number; sample: string | null };

export default function SmsSettings() {
  const chosen = useData(getSenders);
  const [granted, setGranted] = useState(hasSmsPermission());
  const [senders, setDeviceSenders] = useState<Sender[]>([]);
  const [manual, setManual] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    if (!granted) return;
    let alive = true;
    listSenders(40)
      .then((list) => {
        if (!alive) return;
        setDeviceSenders(list);
        // First time: pre-select Al Ahly's sender if it's on the phone.
        if (getSenders(db).length === 0) {
          const ahly = list.find((s) => /ahly|nbe/i.test(s.address));
          if (ahly) {
            setSenders(db, [ahly.address]);
            useStore.getState().bump();
          }
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [granted]);

  const toggle = (address: string) => {
    const next = chosen.includes(address) ? chosen.filter((a) => a !== address) : [...chosen, address];
    setSenders(db, next);
    useStore.getState().bump();
  };
  const run = (label: string, fn: () => Promise<string | void>) => async () => {
    setBusy(label);
    try {
      const msg = await fn();
      useStore.getState().bump();
      if (msg) Alert.alert('Done', msg);
    } catch (e) {
      console.error(`[${label}]`, e, (e as { cause?: unknown })?.cause);
      Alert.alert('Something went wrong', e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };
  const describe = (r: { added: number; inbox: number; history: number; skipped: number }) =>
    `${r.added} new message(s): ${r.inbox} to review, ${r.history} added to your spending history${r.skipped ? `, ${r.skipped} already imported` : ''}.`;
  const scan = run('scan', async () => describe(await syncSms(db)));
  const full = run('full', async () => describe(await syncSms(db, { full: true })));
  const csv = run('csv', async () => {
    const r = await importSmsCsv(db);
    return r ? describe(r) : undefined;
  });
  const exportLabels = run('export', async () => {
    const file = new File(Paths.cache, `moneybunny-sms-${toISODate()}.json`);
    if (file.exists) file.delete();
    file.create();
    await file.write(JSON.stringify(labelingExport(db), null, 1));
    await shareAsync(file.uri, { mimeType: 'application/json', dialogTitle: 'Bank messages for labeling' });
  });
  const reparse = run('reparse', async () => {
    reparseAll(db);
    return 'Messages in the inbox were re-read with the latest parser.';
  });

  if (!smsAvailable)
    return (
      <Screen>
        <Stack.Screen options={{ title: 'Bank messages' }} />
        <Empty icon="cellphone-off" title="Can't read SMS here" subtitle="Reading bank SMS needs the Android app. You can still import an SMS Exporter CSV." action={busy === 'csv' ? 'Importing…' : 'Import from a CSV export'} onAction={csv} />
      </Screen>
    );

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Bank messages' }} />
      <Pad>
        <Text style={T.sub}>
          MoneyBunny reads messages only from the senders you pick, turns them into draft transactions and waits for you to confirm or label them. Nothing leaves your phone unless you export it.
        </Text>
      </Pad>

      {!granted ? (
        <Pad style={{ marginTop: S.xl }}>
          <Button icon="message-lock-outline" title="Allow reading SMS" onPress={async () => setGranted(await requestSmsPermission())} />
        </Pad>
      ) : (
        <>
          <Section title="Your bank's sender">
            {senders.length === 0 && <Text style={[T.sub, { paddingHorizontal: S.lg }]}>No messages found yet.</Text>}
            {senders.map((s) => {
              const on = chosen.includes(s.address);
              return (
                <Row
                  key={s.address}
                  left={<Icon name={on ? 'checkbox-marked' : 'checkbox-blank-outline'} color={on ? C.accent : C.faint} />}
                  title={`${s.address} · ${s.count}`}
                  subtitle={s.sample ?? undefined}
                  onPress={() => toggle(s.address)}
                />
              );
            })}
            {chosen
              .filter((a) => !senders.some((s) => s.address === a))
              .map((a) => (
                <Row key={a} left={<Icon name="checkbox-marked" color={C.accent} />} title={a} subtitle="Added by hand" onPress={() => toggle(a)} />
              ))}
            <Pad style={{ flexDirection: 'row', gap: S.sm, marginTop: S.sm }}>
              <TextInput value={manual} onChangeText={setManual} placeholder="Add sender (e.g. BanK-AlAhly)" placeholderTextColor={C.faint} style={[kit.input, { flex: 1, minWidth: 0 }]} autoCapitalize="characters" />
              <Button
                small
                title="Add"
                onPress={() => {
                  if (manual.trim()) toggle(manual.trim());
                  setManual('');
                }}
                style={{ height: 50 }}
              />
            </Pad>
          </Section>

          <Section title="Import">
            <View style={{ paddingHorizontal: S.lg, gap: S.sm }}>
              <Button icon="refresh" title={busy === 'scan' ? 'Checking…' : 'Check for new messages'} onPress={scan} disabled={!chosen.length || !!busy} />
              <Button kind="secondary" icon="history" title={busy === 'full' ? 'Importing…' : 'Re-import full history'} onPress={full} disabled={!chosen.length || !!busy} />
              <Button kind="secondary" icon="file-delimited-outline" title={busy === 'csv' ? 'Importing…' : 'Import from a CSV export'} onPress={csv} disabled={!!busy} />
              <Text style={T.caption}>
                Messages from before you started MoneyBunny become your spending history (for reports, never your balances). Newer ones go to the inbox. Duplicates are skipped.
              </Text>
            </View>
          </Section>

          <Section title="Teach the parser">
            <View style={{ paddingHorizontal: S.lg, gap: S.sm }}>
              <Button kind="secondary" icon="tag-multiple-outline" title={busy === 'export' ? 'Preparing…' : 'Export messages for labeling'} onPress={exportLabels} disabled={!!busy} />
              <Button kind="ghost" icon="auto-fix" title="Re-read inbox with latest parser" onPress={reparse} disabled={!!busy} />
              <Text style={T.caption}>The export has the raw messages, what the app understood and your labels. Share it in our chat and we'll write exact Al Ahly parsers from it.</Text>
            </View>
          </Section>
        </>
      )}
    </Screen>
  );
}
