/**
 * plan.json schema (see docs/SCENE_SCHEMA.md).
 *
 * Structural rules live in zod (hard errors). Editorial rules (scene count,
 * word count, visual variety) live in `lintPlan()` and produce warnings, so a
 * short hand-written sample can still render.
 *
 * This file is imported by both the Node pipeline and the Remotion bundle, so
 * it must stay free of Node-only imports.
 */
import {z} from 'zod';

export const SCENE_ROLES = ['hook', 'intro', 'point', 'stat', 'story', 'outro', 'cta'] as const;
export const VISUAL_TYPES = ['stock_video', 'stock_image', 'ai_image', 'three', 'stat', 'text'] as const;
export const THREE_TEMPLATES = ['planet', 'globe', 'particles', 'model', 'bar3d', 'camera_flythrough'] as const;
export const MOTIONS = ['zoom_in', 'zoom_out', 'pan_left', 'pan_right', 'parallax', 'none'] as const;
export const TRANSITIONS = ['cut', 'fade', 'slide', 'zoom', 'whip'] as const;
export const SFX = ['whoosh', 'pop', 'riser'] as const;
export const PACES = ['slow', 'normal', 'fast'] as const;
/** Speed multiplier per pace (on top of voice.speed). */
export const PACE_SPEED: Record<(typeof PACES)[number], number> = {slow: 0.9, normal: 1, fast: 1.08};
export const MUSIC_MOODS = ['ambient', 'epic', 'upbeat', 'mysterious'] as const;
/** Music under a scene: off = silence behind the voice, low = barely there, normal, swell = up front for a big moment. */
export const MUSIC_CUES = ['off', 'low', 'normal', 'swell'] as const;
export const PALETTES = ['nebula', 'ember', 'ocean', 'aurora', 'mono'] as const;
export const CAPTION_STYLES = ['pop', 'box', 'underline'] as const;

/** Local file path relative to the render's public dir (e.g. "assets/clip1.mp4"). */
const localPath = z
  .string()
  .min(1)
  .refine((p) => !/^[a-zA-Z]:[\\/]/.test(p) && !p.startsWith('/') && !p.includes('..'), {
    message: 'must be a relative path inside the public dir (no drive letters, leading "/" or "..")',
  });

export const VisualSchema = z
  .object({
    type: z.enum(VISUAL_TYPES),
    /** stock_*: search query (2-4 concrete nouns). */
    query: z.string().optional(),
    /** stock_image: id of an exact image from <run>/images.json (the catalogue); `query` is the backup. */
    pick: z.string().optional(),
    /** ai_image: detailed image prompt. */
    prompt: z.string().optional(),
    /** three: which 3D template to use. */
    template: z.enum(THREE_TEMPLATES).optional(),
    /** Template-specific params (three, stat, ...). */
    params: z.record(z.string(), z.unknown()).optional(),
    motion: z.enum(MOTIONS).default('zoom_in'),
    /** Filled by the assets stage: resolved local file (image / video / gltf). */
    src: localPath.optional(),
    /** Filled by the assets stage: a 9:16-friendly version for Shorts (falls back to `src`, center-cropped). */
    srcPortrait: localPath.optional(),
    /** Filled by the assets stage: where to start playing a video file (skips intros). */
    startSec: z.number().min(0).optional(),
    /** Filled by the assets stage: credit line for the asset (photographer, license). */
    credit: z.string().optional(),
    /** Filled at render time: width / height of the image. */
    aspect: z.number().positive().optional(),
    /** Filled at render time: too small to fill the frame, so it is shown as a framed photo. */
    small: z.boolean().optional(),
  })
  .superRefine((v, ctx) => {
    if ((v.type === 'stock_video' || v.type === 'stock_image') && !v.query && !v.src) {
      ctx.addIssue({code: 'custom', message: `${v.type} needs "query" (or a resolved "src")`, path: ['query']});
    }
    if (v.type === 'ai_image' && !v.prompt && !v.src) {
      ctx.addIssue({code: 'custom', message: 'ai_image needs "prompt" (or a resolved "src")', path: ['prompt']});
    }
    if (v.type === 'three' && !v.template) {
      ctx.addIssue({code: 'custom', message: 'three needs "template"', path: ['template']});
    }
  });

export const SceneSchema = z.object({
  id: z.string().regex(/^[a-zA-Z0-9_-]+$/, 'ids may only contain letters, digits, "_" and "-"'),
  role: z.enum(SCENE_ROLES),
  narration: z.string().min(1),
  onScreenText: z.string().optional(),
  /** Set on the first scene of each chapter: its title. YouTube chapters are built from real timings at upload. */
  chapter: z.string().max(60).optional(),
  visual: VisualSchema,
  /** How this scene ENTERS (transition from the previous scene). Ignored on the first scene. */
  transition: z.enum(TRANSITIONS).default('fade'),
  sfx: z.enum(SFX).optional(),
  /** Delivery speed for this scene's narration: slow (hook, reveals, solemn), normal, fast (quick lists). */
  pace: z.enum(PACES).optional(),
  /** Music level under this scene (default normal). Holds for this scene only. */
  music: z.enum(MUSIC_CUES).optional(),
  /** Filled by the voice stage: narration wav, relative to the public dir. */
  audio: localPath.optional(),
  /** Filled by the voice stage: exact narration length in seconds. Overrides the word-count estimate. */
  durationSec: z.number().positive().optional(),
});

export const ShortSchema = z.object({
  id: z.string().regex(/^[a-zA-Z0-9_-]+$/),
  title: z.string().min(1).max(100),
  hook: z.string().min(1),
  sceneIds: z.array(z.string()).min(1),
  extraNarration: z.string().optional(),
  caption: z.string().default(''),
  /** Filled by the voice stage. */
  hookAudio: localPath.optional(),
  hookDurationSec: z.number().positive().optional(),
  extraAudio: localPath.optional(),
  extraDurationSec: z.number().positive().optional(),
});

export const PlanSchema = z
  .object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'date must be YYYY-MM-DD'),
    niche: z.string().min(1),
    topic: z.string().min(1),
    language: z.enum(['en', 'hi']).default('en'),
    contentType: z.enum(['space', 'history', 'news', 'society']).default('space'),
    format: z.string().optional(),
    long: z.object({
      title: z.string().min(1).max(100),
      description: z.string().default(''),
      tags: z.array(z.string()).default([]),
      thumbnailText: z.string().default(''),
      thumbnailPrompt: z.string().default(''),
    }),
    voice: z
      .object({
        /** Always Supertonic; plans written for an older engine are read as Supertonic too. */
        engine: z.string().default('supertonic').transform(() => 'supertonic' as const),
        voiceId: z.string().default('supertonic-0'),
        speed: z.number().min(0.5).max(2).default(1),
      })
      .default({engine: 'supertonic', voiceId: 'supertonic-0', speed: 1}),
    music: z
      .object({
        mood: z.enum(MUSIC_MOODS).default('ambient'),
        volume: z.number().min(0).max(1).default(0.12),
        /** Filled by the assets stage. */
        src: localPath.optional(),
      })
      .default({mood: 'ambient', volume: 0.12}),
    /** Per-video look, so consecutive days don't share one template. */
    style: z
      .object({
        palette: z.enum(PALETTES).default('nebula'),
        captionStyle: z.enum(CAPTION_STYLES).default('pop'),
      })
      .default({palette: 'nebula', captionStyle: 'pop'}),
    scenes: z.array(SceneSchema).min(1),
    shorts: z.array(ShortSchema).default([]),
    sources: z.array(z.string()).optional(),
    /** What this run deliberately tests (from data/insights.md "Next experiment"), for the learning loop. */
    experiment: z.string().optional(),
  })
  .superRefine((plan, ctx) => {
    const ids = new Set<string>();
    plan.scenes.forEach((s, i) => {
      if (ids.has(s.id)) ctx.addIssue({code: 'custom', message: `duplicate scene id "${s.id}"`, path: ['scenes', i, 'id']});
      ids.add(s.id);
    });
    const shortIds = new Set<string>();
    plan.shorts.forEach((sh, i) => {
      if (shortIds.has(sh.id)) ctx.addIssue({code: 'custom', message: `duplicate short id "${sh.id}"`, path: ['shorts', i, 'id']});
      shortIds.add(sh.id);
      sh.sceneIds.forEach((sid, j) => {
        if (!ids.has(sid)) {
          ctx.addIssue({code: 'custom', message: `unknown scene id "${sid}"`, path: ['shorts', i, 'sceneIds', j]});
        }
      });
    });
  });

export type Plan = z.output<typeof PlanSchema>;
export type PlanInput = z.input<typeof PlanSchema>;
export type Scene = z.output<typeof SceneSchema>;
export type Visual = z.output<typeof VisualSchema>;
export type Short = z.output<typeof ShortSchema>;
export type Transition = (typeof TRANSITIONS)[number];
export type MusicCue = (typeof MUSIC_CUES)[number];
export type PaletteName = (typeof PALETTES)[number];
export type CaptionStyle = (typeof CAPTION_STYLES)[number];

// ---------------------------------------------------------------------------
// captions.json: word timings per segment, relative to that segment's audio start.
// Keys: scene id, or "<shortId>:hook" / "<shortId>:extra" for short-only narration.
// Shape matches @remotion/captions' Caption type.
// ---------------------------------------------------------------------------
export const CaptionWordSchema = z.object({
  text: z.string(),
  startMs: z.number().min(0),
  endMs: z.number().min(0),
  timestampMs: z.number().nullable().default(null),
  confidence: z.number().nullable().default(null),
});
export const CaptionsFileSchema = z.record(z.string(), z.array(CaptionWordSchema));
export type CaptionsFile = z.output<typeof CaptionsFileSchema>;

// ---------------------------------------------------------------------------
// Editorial lint (warnings, not errors)
// ---------------------------------------------------------------------------
export function lintPlan(plan: Plan): string[] {
  const warnings: string[] = [];
  const words = plan.scenes.reduce((n, s) => n + countWords(s.narration), 0);
  if (plan.scenes.length < 25 || plan.scenes.length > 60) {
    warnings.push(`long video has ${plan.scenes.length} scenes (target 25-60)`);
  }
  if (words < 1000 || words > 1500) warnings.push(`long video has ${words} spoken words (target 1,000-1,500)`);
  if (plan.long.title.length > 70) warnings.push(`title is ${plan.long.title.length} chars (max 70)`);

  let run = 1;
  for (let i = 1; i < plan.scenes.length; i++) {
    run = plan.scenes[i].visual.type === plan.scenes[i - 1].visual.type ? run + 1 : 1;
    if (run === 4) warnings.push(`more than 3 consecutive "${plan.scenes[i].visual.type}" scenes ending at ${plan.scenes[i].id}`);
  }
  for (const s of plan.scenes) {
    const sec = countWords(s.narration) / 2.6;
    if (sec > 12) warnings.push(`scene ${s.id} narration is ~${sec.toFixed(0)}s (target 3-10s)`);
  }
  for (const sh of plan.shorts) {
    if (sh.title.length > 60) warnings.push(`short ${sh.id} title is ${sh.title.length} chars (max 60)`);
  }
  if (plan.shorts.length < 3) warnings.push(`plan has ${plan.shorts.length} shorts (target 3-4)`);
  return warnings;
}

export function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}
