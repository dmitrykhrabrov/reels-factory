import { useEffect, useRef, useState } from 'react';
import {
  ApiError,
  type CreateJobDto,
  type JobAcceptedResponseDto,
} from '@reels/api-client';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { getApi } from '../api';
import { ErrorNotice } from '../components/ErrorNotice';
import { ScaleField } from '../components/ScaleField';
import { toUiError, type UiError } from '../errors';
import { promptKindLabel } from '../format';
import { newIdempotencyKey } from '../idempotency';
import { colors, shared } from '../theme';
import type { Profile, ScaleKey, Settings, Template } from '../types';

interface WorkspaceScreenProps {
  profile: Profile;
  templates: Template[];
  onCreated: (accepted: JobAcceptedResponseDto) => void;
}

export function WorkspaceScreen({ profile, templates, onCreated }: WorkspaceScreenProps) {
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(null);
  const [templateDetail, setTemplateDetail] = useState<Template | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<UiError | null>(null);

  const [topic, setTopic] = useState('');
  const [audience, setAudience] = useState('');
  const [link, setLink] = useState('');
  const [ownText, setOwnText] = useState('');
  const [settings, setSettings] = useState<Settings>(() => ({ ...profile.defaults }));
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<UiError | null>(null);

  const pendingCreateRef = useRef<{ signature: string; key: string } | null>(null);

  useEffect(() => {
    if (selectedTemplateId === null) {
      setTemplateDetail(null);
      setDetailError(null);
      setDetailLoading(false);
      return;
    }

    let cancelled = false;
    setTemplateDetail(null);
    setDetailError(null);
    setDetailLoading(true);
    void getApi()
      .getTemplate(selectedTemplateId)
      .then((template) => {
        if (!cancelled) setTemplateDetail(template);
      })
      .catch((error: unknown) => {
        if (!cancelled) setDetailError(toUiError(error));
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedTemplateId]);

  function setScaleValue(key: ScaleKey, value: string | number): void {
    if (key === 'length') {
      if (value === 'short' || value === 'medium' || value === 'long') {
        setSettings((previous) => ({ ...previous, length: value }));
      }
      return;
    }
    if (typeof value !== 'number' || !Number.isFinite(value)) return;
    setSettings((previous) => {
      switch (key) {
        case 'temperature':
          return { ...previous, temperature: value };
        case 'tone':
          return { ...previous, tone: value };
        case 'humor':
          return { ...previous, humor: value };
        case 'harshness':
          return { ...previous, harshness: value };
        case 'seriousness':
          return { ...previous, seriousness: value };
        case 'formality':
          return { ...previous, formality: value };
        default:
          return previous;
      }
    });
  }

  function buildPayload(): CreateJobDto | null {
    if (selectedTemplateId === null) return null;
    const payload: CreateJobDto = {
      template_id: selectedTemplateId,
      topic,
      settings,
    };
    if (audience.length > 0) payload.audience = audience;
    if (link.length > 0) payload.link = link;
    if (ownText.length > 0) payload.own_text = ownText;
    return payload;
  }

  async function handleCreate(): Promise<void> {
    setSubmitError(null);
    if (selectedTemplateId === null) {
      setSubmitError({ message: 'Сначала выберите шаблон.' });
      return;
    }
    if (topic.trim().length === 0) {
      setSubmitError({ message: 'Заполните поле «Тема».' });
      return;
    }
    const payload = buildPayload();
    if (!payload) return;

    const signature = JSON.stringify(payload);
    const pending = pendingCreateRef.current;
    const key = pending && pending.signature === signature ? pending.key : newIdempotencyKey();
    pendingCreateRef.current = { signature, key };

    setSubmitting(true);
    try {
      const accepted = await getApi().createJob(payload, key);
      pendingCreateRef.current = null;
      onCreated(accepted);
    } catch (error: unknown) {
      if (error instanceof ApiError && error.status === 409) {
        pendingCreateRef.current = null;
      }
      setSubmitError(toUiError(error));
    } finally {
      setSubmitting(false);
    }
  }

  const ready = selectedTemplateId !== null && topic.trim().length > 0;

  return (
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <View style={shared.card}>
        <View style={styles.titleRow}>
          <Text style={shared.sectionTitle}>Профиль: {profile.name}</Text>
          <Text style={shared.muted}>только просмотр</Text>
        </View>
        <Text style={styles.line}>
          <Text style={styles.bold}>Язык: </Text>
          {profile.language}
        </Text>
        <Text style={styles.line}>
          <Text style={styles.bold}>Аудитория: </Text>
          {profile.audience}
        </Text>
        <Text style={styles.line}>
          <Text style={styles.bold}>Темы: </Text>
          {profile.themes.length > 0 ? profile.themes.join(' · ') : '—'}
        </Text>
        <Text style={styles.line}>
          <Text style={styles.bold}>Запрещённые темы: </Text>
          {profile.taboos.length > 0 ? profile.taboos.join(' · ') : '—'}
        </Text>
        <Text style={styles.line}>
          <Text style={styles.bold}>CTA: </Text>
          {profile.cta}
        </Text>
        <Text style={styles.line}>
          <Text style={styles.bold}>Дисклеймер: </Text>
          {profile.disclaimer}
        </Text>
        <Text style={shared.subTitle}>Активные версии промптов</Text>
        {profile.active_prompts.length === 0 ? (
          <Text style={shared.muted}>Нет данных об активных промптах.</Text>
        ) : (
          profile.active_prompts.map((prompt) => (
            <Text key={`${prompt.kind}:${prompt.prompt_id}`} style={shared.muted}>
              {promptKindLabel(prompt.kind)} — {prompt.name}, v{prompt.version}
            </Text>
          ))
        )}
      </View>

      <View style={shared.card}>
        <Text style={shared.sectionTitle}>Шаблон</Text>
        {templates.length === 0 ? (
          <Text style={shared.muted}>Активных шаблонов нет.</Text>
        ) : (
          templates.map((template) => {
            const selected = selectedTemplateId === template.id;
            return (
              <Pressable
                key={template.id}
                accessibilityRole="radio"
                accessibilityState={{ checked: selected }}
                onPress={() => setSelectedTemplateId(template.id)}
                style={[styles.templateCard, selected && styles.templateCardSelected]}
              >
                <View style={[styles.radioOuter, selected && styles.radioOuterSelected]}>
                  {selected ? <View style={styles.radioInner} /> : null}
                </View>
                <View style={styles.templateBody}>
                  <Text style={styles.templateTitle}>{template.title}</Text>
                  <Text style={shared.muted}>
                    {template.category} · {template.style} · {template.duration_sec} с ·{' '}
                    {template.scene_count} сцен · v{template.version}
                  </Text>
                  <Text style={shared.muted}>{template.description}</Text>
                </View>
              </Pressable>
            );
          })
        )}
        {selectedTemplateId === null && templates.length > 0 ? (
          <Text style={shared.muted}>Выберите шаблон, чтобы увидеть его контракт.</Text>
        ) : null}
        {detailLoading ? <Text style={shared.muted}>Загрузка карточки шаблона…</Text> : null}
        {detailError ? <ErrorNotice error={detailError} /> : null}
        {templateDetail ? (
          <View style={styles.templateDetail}>
            <Text style={shared.subTitle}>
              {templateDetail.title} (v{templateDetail.version})
            </Text>
            <Text style={shared.muted}>{templateDetail.description}</Text>
            <Text style={styles.line}>
              <Text style={styles.bold}>Формат: </Text>
              {templateDetail.aspect_ratio}, {templateDetail.resolution}, {templateDetail.fps} fps
            </Text>
            <Text style={styles.line}>
              <Text style={styles.bold}>Длительность: </Text>
              {templateDetail.duration_sec} с, сцен: {templateDetail.scene_count}
            </Text>
            <Text style={styles.line}>
              <Text style={styles.bold}>Статус: </Text>
              {templateDetail.status}
            </Text>
            <Text style={styles.line}>
              <Text style={styles.bold}>Права: </Text>
              {templateDetail.rights}
            </Text>
            <Text style={styles.line}>
              <Text style={styles.bold}>Источник: </Text>
              {templateDetail.source}
            </Text>
            {templateDetail.schema.scene_note ? (
              <Text style={shared.muted}>{templateDetail.schema.scene_note}</Text>
            ) : null}
            <Text style={shared.subTitle}>Слоты шаблона</Text>
            {templateDetail.schema.slots.length === 0 ? (
              <Text style={shared.muted}>Слотов нет.</Text>
            ) : (
              templateDetail.schema.slots.map((slot) => (
                <Text key={slot.id} style={shared.muted}>
                  {slot.id}
                  {slot.required ? ' · обязательный' : ' · необязательный'} · до {slot.maxChars}{' '}
                  симв. — {slot.description}
                </Text>
              ))
            )}
          </View>
        ) : null}
      </View>

      <View style={shared.card}>
        <Text style={shared.sectionTitle}>Промпт видео</Text>

        <Text style={shared.label}>Тема (обязательно)</Text>
        <TextInput
          value={topic}
          onChangeText={setTopic}
          style={[shared.input, shared.inputMultiline]}
          multiline
          autoCapitalize="sentences"
          placeholder="О чём видео"
          placeholderTextColor={colors.muted}
        />

        <Text style={shared.label}>Аудитория</Text>
        <TextInput
          value={audience}
          onChangeText={setAudience}
          style={shared.input}
          placeholder="Для кого видео"
          placeholderTextColor={colors.muted}
        />

        <Text style={shared.label}>Ссылка</Text>
        <TextInput
          value={link}
          onChangeText={setLink}
          style={shared.input}
          keyboardType="url"
          autoCapitalize="none"
          autoCorrect={false}
          placeholder="https://..."
          placeholderTextColor={colors.muted}
        />
        <Text style={shared.muted}>Ссылка не скачивается и не подменяет источник.</Text>

        <Text style={shared.label}>Свой текст</Text>
        <TextInput
          value={ownText}
          onChangeText={setOwnText}
          style={[shared.input, shared.inputMultiline]}
          multiline
          placeholder="Текст только для этого видео"
          placeholderTextColor={colors.muted}
        />
        <Text style={shared.muted}>
          Относится только к конкретному видео и не сохраняется в профиль.
        </Text>

        <Text style={shared.subTitle}>Шкалы</Text>
        {profile.scales.map((scale) => (
          <ScaleField
            key={scale.key}
            scale={scale}
            value={settings[scale.key]}
            onChange={(value) => setScaleValue(scale.key, value)}
          />
        ))}

        {submitError ? <ErrorNotice error={submitError} /> : null}

        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: submitting || !ready }}
          disabled={submitting || !ready}
          onPress={() => void handleCreate()}
          style={[
            shared.primaryButton,
            styles.createButton,
            (submitting || !ready) && shared.buttonDisabled,
          ]}
        >
          <Text style={shared.primaryButtonText}>
            {submitting ? 'Создание…' : 'Создать job'}
          </Text>
        </Pressable>
        <Text style={shared.muted}>
          {ready
            ? 'После создания job обрабатывается асинхронно.'
            : 'Заполните тему и выберите шаблон.'}
        </Text>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {
    padding: 12,
    gap: 12,
    paddingBottom: 32,
  },
  titleRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  line: {
    color: colors.text,
    fontSize: 14,
  },
  bold: {
    fontWeight: '700',
  },
  templateCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    padding: 10,
    backgroundColor: colors.card,
  },
  templateCardSelected: {
    borderColor: colors.primary,
    backgroundColor: colors.selectedBackground,
  },
  radioOuter: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: colors.muted,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  radioOuterSelected: {
    borderColor: colors.primary,
  },
  radioInner: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: colors.primary,
  },
  templateBody: {
    flex: 1,
    gap: 2,
  },
  templateTitle: {
    color: colors.text,
    fontSize: 15,
    fontWeight: '700',
  },
  templateDetail: {
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    gap: 4,
  },
  createButton: {
    marginTop: 14,
  },
});
