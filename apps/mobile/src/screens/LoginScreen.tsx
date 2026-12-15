import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { ErrorNotice } from '../components/ErrorNotice';
import type { UiError } from '../errors';
import { colors, shared } from '../theme';

interface LoginScreenProps {
  busy: boolean;
  error: UiError | null;
  onSubmit: (email: string, password: string) => void;
}

export function LoginScreen({ busy, error, onSubmit }: LoginScreenProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  function handleSubmit(): void {
    onSubmit(email.trim(), password);
  }

  return (
    <ScrollView
      contentContainerStyle={styles.container}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
    >
      <View style={styles.card}>
        <Text style={styles.title}>Вход в Reels Factory</Text>
        <Text style={shared.muted}>
          Учётная запись выдаётся администратором. Публичной регистрации нет.
        </Text>
        {error ? <ErrorNotice error={error} /> : null}

        <Text style={shared.label}>Email</Text>
        <TextInput
          value={email}
          onChangeText={setEmail}
          style={shared.input}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="email-address"
          autoComplete="email"
          placeholder="author@example.org"
          placeholderTextColor={colors.muted}
          editable={!busy}
        />

        <Text style={shared.label}>Пароль</Text>
        <TextInput
          value={password}
          onChangeText={setPassword}
          style={shared.input}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="password"
          editable={!busy}
          onSubmitEditing={handleSubmit}
          returnKeyType="done"
        />

        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: busy }}
          disabled={busy}
          onPress={handleSubmit}
          style={[shared.primaryButton, styles.submit, busy && shared.buttonDisabled]}
        >
          <Text style={shared.primaryButtonText}>{busy ? 'Вход…' : 'Войти'}</Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: 16,
  },
  card: {
    backgroundColor: colors.card,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 10,
    padding: 16,
    gap: 6,
  },
  title: {
    color: colors.text,
    fontSize: 20,
    fontWeight: '700',
  },
  submit: {
    marginTop: 16,
  },
});
