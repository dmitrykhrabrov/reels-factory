import type {
  ScriptV1,
  StoryboardSlot,
  StoryboardV1,
  TemplateDto,
  TemplateSpec,
} from '@reels/contracts';

/**
 * D-15: для шаблонов 4 типов сцены, тайминги, фон, переходы и медиа
 * раскадровки формирует backend из замороженной версии шаблона; модель на
 * стадии storyboard возвращает только текстовые слоты (`slot_id`/`content`).
 * `visual_kind` для таких сцен не выдаёт legacy-метки «сток»/«видео автора»;
 * сведения о фоне/медиа/переходе фиксируются в `visual_note` из шаблона.
 */
export interface StoryboardModelSlot {
  slot_id: string;
  content: string;
}

function totalStart(previousStart: number, previousDuration: number): number {
  return Math.round((previousStart + previousDuration) * 1e6) / 1e6;
}

/**
 * Собирает раскадровку из композиции замороженного шаблона. Если у версии нет
 * композиции (legacy-снимок), используется совместимый путь по сценарию — он не
 * требуется MVP-правилом, но сохраняет работоспособность старых данных.
 */
export function buildStoryboard(
  template: TemplateDto,
  script: ScriptV1 | null,
  spec: TemplateSpec | null | undefined,
  modelSlots: readonly StoryboardModelSlot[],
): StoryboardV1 {
  if (spec?.composition && Array.isArray(spec.composition.scenes)) {
    return buildFromComposition(template, spec, modelSlots);
  }
  return buildFromScript(template, script, modelSlots);
}

function buildFromComposition(
  template: TemplateDto,
  spec: TemplateSpec,
  modelSlots: readonly StoryboardModelSlot[],
): StoryboardV1 {
  const composition = spec.composition!;
  const slotToScene = new Map<string, number>();
  for (const scene of composition.scenes) {
    for (const textSlot of scene.text) slotToScene.set(textSlot.slot_id, scene.ordinal);
  }
  let elapsed = 0;
  const scenes = composition.scenes.map((scene) => {
    const startSec = elapsed;
    elapsed = totalStart(elapsed, scene.duration_sec);
    const background =
      scene.background.type === 'color'
        ? `фон: цвет ${scene.background.color}`
        : 'фон: медиа шаблона';
    const media =
      scene.media.length > 0
        ? `медиа шаблона: ${scene.media.length}`
        : 'медиа нет';
    const textSlots = scene.text.map((slot) => slot.slot_id).join(', ');
    return {
      ordinal: scene.ordinal,
      start_sec: startSec,
      duration_sec: scene.duration_sec,
      visual_kind: 'text' as const,
      visual_note: `${background}; ${media}; переход: ${scene.transition}; слоты: ${textSlots}`,
    };
  });
  const slots: StoryboardSlot[] = modelSlots.map((slot) => ({
    slot_id: slot.slot_id,
    scene_ordinal: slotToScene.get(slot.slot_id) ?? 1,
    content: slot.content,
  }));
  return {
    template_id: template.id,
    template_version: template.version,
    scenes,
    slots,
  };
}

function buildFromScript(
  template: TemplateDto,
  script: ScriptV1 | null,
  modelSlots: readonly StoryboardModelSlot[],
): StoryboardV1 {
  const sourceScenes = script?.scenes ?? [];
  let elapsed = 0;
  const scenes = sourceScenes.map((scene) => {
    const startSec = elapsed;
    elapsed = totalStart(elapsed, scene.duration_sec);
    return {
      ordinal: scene.ordinal,
      start_sec: startSec,
      duration_sec: scene.duration_sec,
      visual_kind: 'text' as const,
      visual_note: scene.visual_note,
    };
  });
  const sceneCount = Math.max(1, template.scene_count);
  const slots: StoryboardSlot[] = modelSlots.map((slot, index) => ({
    slot_id: slot.slot_id,
    scene_ordinal: (index % sceneCount) + 1,
    content: slot.content,
  }));
  return {
    template_id: template.id,
    template_version: template.version,
    scenes,
    slots,
  };
}
