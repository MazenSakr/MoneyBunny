import { eq } from 'drizzle-orm';
import { Stack } from 'expo-router';
import React, { useState } from 'react';
import { Pressable, View } from 'react-native';
import { categories, Category } from '../db/schema';
import { act, confirmAction, useData } from '../lib/store';
import { AppError, logAudit, now } from '../services/core';
import { lookups } from '../services/queries';
import { Button, Field, Icon, Label, Pad, Row, Screen, Section } from '../ui/kit';
import { C, CATEGORY_ICONS, S } from '../ui/theme';

export default function Categories() {
  const L = useData(lookups);
  const [editing, setEditing] = useState<Category | 'new' | null>(null);
  const [name, setName] = useState('');
  const [icon, setIcon] = useState('tag-outline');
  const open = (c: Category | 'new') => {
    setEditing(c);
    setName(c === 'new' ? '' : c.name);
    setIcon(c === 'new' ? 'tag-outline' : c.icon);
  };
  const save = () => {
    const ok = act((d) => {
      if (!name.trim()) throw new AppError('Enter a name.');
      if (editing === 'new') return d.insert(categories).values({ name: name.trim(), icon, kind: 'expense', createdAt: now() }).run();
      d.update(categories).set({ name: name.trim(), icon }).where(eq(categories.id, (editing as Category).id)).run();
      logAudit(d, 'categories', (editing as Category).id, editing, { name, icon });
      return true;
    });
    if (ok) setEditing(null);
  };
  const archive = () =>
    confirmAction('Archive category?', 'Past expenses keep it. It just disappears from pickers.', 'Archive', () => {
      if (act((d) => d.update(categories).set({ archivedAt: now() }).where(eq(categories.id, (editing as Category).id)).run())) setEditing(null);
    });

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Categories' }} />
      {editing ? (
        <Pad style={{ marginTop: S.md }}>
          <Field label="Name" value={name} onChangeText={setName} autoFocus />
          <Label>Icon</Label>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: S.sm, marginBottom: S.lg }}>
            {CATEGORY_ICONS.map((i) => (
              <Pressable key={i} onPress={() => setIcon(i)} style={{ width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: icon === i ? C.accent : C.surface }}>
                <Icon name={i} color={icon === i ? '#fff' : C.muted} />
              </Pressable>
            ))}
          </View>
          <View style={{ gap: S.sm }}>
            <Button title="Save" onPress={save} />
            {editing !== 'new' && <Button kind="danger" title="Archive" onPress={archive} />}
            <Button kind="ghost" title="Cancel" onPress={() => setEditing(null)} />
          </View>
        </Pad>
      ) : (
        <Section style={{ marginTop: S.sm }}>
            <Row icon="plus" iconColor={C.accent} title="New category" onPress={() => open('new')} />
            {L.expenseCategories.map((c) => (
              <Row key={c.id} icon={c.icon} title={c.name} onPress={() => open(c)} chevron />
            ))}
        </Section>
      )}
    </Screen>
  );
}
