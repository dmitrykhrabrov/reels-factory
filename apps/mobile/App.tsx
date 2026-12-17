import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StatusBar as RNStatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import type { UserDto } from '@reels/api-client';
import { apiBaseUrl, getApi, setAccessToken } from './src/api';
import { ErrorNotice } from './src/components/ErrorNotice';
import { toUiError, type UiError } from './src/errors';
import { roleLabel } from './src/format';
import { JobScreen } from './src/screens/JobScreen';
import { JobsScreen } from './src/screens/JobsScreen';
import { LoginScreen } from './src/screens/LoginScreen';
import { WorkspaceScreen } from './src/screens/WorkspaceScreen';
import { AssistantScreen } from './src/screens/AssistantScreen';
import { colors, shared } from './src/theme';
import type { Profile, Template } from './src/types';

type Screen =
  | { name: 'workspace' }
  | { name: 'jobs' }
  | { name: 'job'; jobId: string }
  | { name: 'assistant' };

interface NavButtonProps {
  label: string;
  active: boolean;
  onPress: () => void;
}

function NavButton({ label, active, onPress }: NavButtonProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={[styles.navButton, active && styles.navButtonActive]}
    >
      <Text style={[styles.navButtonText, active && styles.navButtonTextActive]}>{label}</Text>
    </Pressable>
  );
}

export default function App() {
  const [user, setUser] = useState<UserDto | null>(null);
  const [busy, setBusy] = useState(false);
  const [authError, setAuthError] = useState<UiError | null>(null);
  const [screen, setScreen] = useState<Screen>({ name: 'workspace' });
  const [assistantThreadId, setAssistantThreadId] = useState<string | null>(null);

  const [profile, setProfile] = useState<Profile | null>(null);
  const [templates, setTemplates] = useState<Template[] | null>(null);
  const [workspaceLoading, setWorkspaceLoading] = useState(false);
  const [workspaceError, setWorkspaceError] = useState<UiError | null>(null);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const workspaceSeqRef = useRef(0);

  useEffect(() => {
    if (!user) return;

    const seq = ++workspaceSeqRef.current;
    let cancelled = false;
    setWorkspaceLoading(true);
    setWorkspaceError(null);

    void Promise.all([getApi().getProfile(), getApi().listTemplates()])
      .then(([profileResponse, templatesResponse]) => {
        if (cancelled || workspaceSeqRef.current !== seq) return;
        setProfile(profileResponse);
        setTemplates(templatesResponse.items);
      })
      .catch((error: unknown) => {
        if (cancelled || workspaceSeqRef.current !== seq) return;
        const uiError = toUiError(error);
        if (uiError.status === 401) {
          setAccessToken(null);
          setProfile(null);
          setTemplates(null);
          setWorkspaceError(null);
          setAuthError(uiError);
          setUser(null);
          return;
        }
        setWorkspaceError(uiError);
      })
      .finally(() => {
        if (!cancelled && workspaceSeqRef.current === seq) setWorkspaceLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [user, refreshNonce]);

  async function handleLogin(email: string, password: string): Promise<void> {
    setBusy(true);
    setAuthError(null);
    try {
      const response = await getApi().login({ email, password });
      setAccessToken(response.access_token);
      setProfile(null);
      setTemplates(null);
      setWorkspaceError(null);
      setAssistantThreadId(null);
      setScreen({ name: 'workspace' });
      setUser(response.user);
    } catch (error: unknown) {
      setAuthError(toUiError(error));
    } finally {
      setBusy(false);
    }
  }

  function handleLogout(): void {
    workspaceSeqRef.current += 1;
    setAccessToken(null);
    setUser(null);
    setProfile(null);
    setTemplates(null);
    setWorkspaceError(null);
    setWorkspaceLoading(false);
    setAuthError(null);
    setBusy(false);
    setAssistantThreadId(null);
    setScreen({ name: 'workspace' });
  }

  const topInset = Platform.OS === 'android' ? (RNStatusBar.currentHeight ?? 0) : 0;

  let content: ReactNode;
  if (apiBaseUrl.length === 0) {
    content = (
      <ScrollView contentContainerStyle={styles.stateContainer}>
        <View style={shared.card}>
          <Text style={shared.sectionTitle}>API не настроен</Text>
          <Text style={shared.muted}>
            Задайте публичный базовый URL API (обычно https://домен/api) в переменной
            EXPO_PUBLIC_API_BASE_URL при сборке или запуске приложения.
          </Text>
        </View>
      </ScrollView>
    );
  } else if (!user) {
    content = (
      <LoginScreen
        busy={busy}
        error={authError}
        onSubmit={(email, password) => {
          void handleLogin(email, password);
        }}
      />
    );
  } else if (screen.name === 'workspace') {
    if (workspaceError) {
      content = (
        <ScrollView contentContainerStyle={styles.stateContainer}>
          <ErrorNotice error={workspaceError}>
            <Pressable
              accessibilityRole="button"
              disabled={workspaceLoading}
              onPress={() => setRefreshNonce((value) => value + 1)}
              style={[shared.secondaryButton, workspaceLoading && shared.buttonDisabled]}
            >
              <Text style={shared.secondaryButtonText}>Повторить</Text>
            </Pressable>
          </ErrorNotice>
        </ScrollView>
      );
    } else if (profile === null || templates === null) {
      content = (
        <View style={styles.stateContainer}>
          <Text style={shared.muted}>Загрузка профиля и шаблонов…</Text>
        </View>
      );
    } else {
      content = (
        <WorkspaceScreen
          profile={profile}
          templates={templates}
          onCreated={(accepted) => setScreen({ name: 'job', jobId: accepted.job_id })}
        />
      );
    }
  } else if (screen.name === 'jobs') {
    content = <JobsScreen onOpenJob={(jobId) => setScreen({ name: 'job', jobId })} />;
  } else if (screen.name === 'assistant') {
    content = (
      <AssistantScreen
        threadId={assistantThreadId}
        onThreadIdChange={setAssistantThreadId}
        onOpenJob={(jobId) => setScreen({ name: 'job', jobId })}
      />
    );
  } else {
    content = (
      <JobScreen
        key={screen.jobId}
        jobId={screen.jobId}
        profile={profile}
        onBack={() => setScreen({ name: 'jobs' })}
      />
    );
  }

  return (
    <View style={[styles.root, { paddingTop: topInset }]}>
      <StatusBar style="dark" />
      <View style={styles.header}>
        <View style={styles.headerRow}>
          <Text style={styles.brand}>Reels Factory</Text>
          {user ? (
            <Pressable
              accessibilityRole="button"
              onPress={handleLogout}
              style={styles.logoutButton}
            >
              <Text style={styles.logoutText}>Выйти</Text>
            </Pressable>
          ) : null}
        </View>
        {user ? (
          <>
            <Text style={styles.user} numberOfLines={1}>
              {user.email} · {roleLabel(user.role)}
            </Text>
            <View style={styles.navRow}>
              <NavButton
                label="Генерация"
                active={screen.name === 'workspace'}
                onPress={() => setScreen({ name: 'workspace' })}
              />
              <NavButton
                label="Мои job"
                active={screen.name === 'jobs' || screen.name === 'job'}
                onPress={() => setScreen({ name: 'jobs' })}
              />
              <NavButton
                label="Помощник"
                active={screen.name === 'assistant'}
                onPress={() => setScreen({ name: 'assistant' })}
              />
            </View>
          </>
        ) : null}
      </View>
      <View style={styles.body}>{content}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.background,
  },
  header: {
    paddingHorizontal: 12,
    paddingBottom: 8,
    backgroundColor: colors.card,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    gap: 4,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  brand: {
    color: colors.text,
    fontSize: 18,
    fontWeight: '700',
  },
  user: {
    color: colors.muted,
    fontSize: 12,
  },
  navRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 2,
  },
  navButton: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    paddingVertical: 6,
    paddingHorizontal: 10,
    backgroundColor: colors.card,
  },
  navButtonActive: {
    borderColor: colors.primary,
    backgroundColor: colors.primary,
  },
  navButtonText: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '600',
  },
  navButtonTextActive: {
    color: colors.primaryText,
  },
  logoutButton: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    paddingVertical: 5,
    paddingHorizontal: 10,
  },
  logoutText: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '600',
  },
  body: {
    flex: 1,
  },
  stateContainer: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: 16,
  },
});
