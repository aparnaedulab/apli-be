import { z } from 'zod';
import type { Prisma } from '@prisma/client';

/**
 * Pictures and videos on a simulation, and the ones that explain a task.
 *
 * One shape for both: an ordered list of items, each a picture or a video
 * with an optional caption - on a task, the caption is the explanation of
 * what the video shows. A picture is always one of our uploads. A video is
 * one of our uploads or a YouTube or Vimeo link; nothing else is ever
 * embedded, so a company cannot frame an arbitrary page inside the app.
 */

/** Our own upload of a picture: /api/files/photo-<hex>.png and the like. */
const UPLOADED_IMAGE = /^\/api\/files\/(?:photo|cover)-[a-f0-9]{24}\.(?:png|jpg|webp|gif)$/;
/** Our own upload of a video. */
const UPLOADED_VIDEO = /^\/api\/files\/video-[a-f0-9]{24}\.(?:mp4|webm|mov)$/;
/** The two players the app frames. */
const VIDEO_LINK = /^https:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/|live\/)|youtu\.be\/|vimeo\.com\/|player\.vimeo\.com\/video\/)\S+$/i;

export const SIMULATION_MEDIA_MAX = 12;
export const TASK_MEDIA_MAX = 6;

export const mediaItemSchema = z
  .object({
    kind: z.enum(['image', 'video']),
    url: z.string().trim().max(500),
    caption: z.string().trim().max(1000, 'Keep each explanation under 1,000 characters.').optional().nullable(),
  })
  .superRefine((m, ctx) => {
    const ok = m.kind === 'image' ? UPLOADED_IMAGE.test(m.url) : UPLOADED_VIDEO.test(m.url) || VIDEO_LINK.test(m.url);
    if (!ok) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['url'],
        message: m.kind === 'image' ? 'Upload the picture here.' : 'Upload the video, or paste a YouTube or Vimeo link.',
      });
    }
  })
  .transform((m) => ({ kind: m.kind, url: m.url, ...(m.caption ? { caption: m.caption } : {}) }));

export type MediaItem = z.output<typeof mediaItemSchema>;

export const simulationMediaSchema = z
  .array(mediaItemSchema)
  .max(SIMULATION_MEDIA_MAX, `At most ${SIMULATION_MEDIA_MAX} pictures and videos on a simulation.`)
  .default([]);

export const taskMediaSchema = z
  .array(mediaItemSchema)
  .max(TASK_MEDIA_MAX, `At most ${TASK_MEDIA_MAX} pictures and videos on a task.`)
  .default([]);

/** A stored list, as items; anything malformed is left out rather than shown. */
export function readMedia(value: Prisma.JsonValue | null | undefined): MediaItem[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((v) => {
    const r = mediaItemSchema.safeParse(v);
    return r.success ? [r.data] : [];
  });
}
