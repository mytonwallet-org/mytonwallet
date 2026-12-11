import type { AgentMessage, AgentMessageAttachment, MediaViewerPictures } from '../../global/types';

import { IS_GRAM_WALLET } from '../../config';
import { collectLogs } from '../../global/helpers/logsExport';
import { withTimeout } from '../../util/schedulers';
import { safeParseUrl } from '../../util/url';

/** The most files a message to support takes, as the server takes */
export const AGENT_SUPPORT_MAX_ATTACHMENTS = 4;
/** The largest file the server takes in one piece */
export const AGENT_SUPPORT_MAX_ATTACHMENT_BYTES = 2 * 1024 * 1024;
/** The largest video the server takes, which goes as picked, never transcoded */
const AGENT_SUPPORT_MAX_VIDEO_BYTES = 25 * 1024 * 1024;
/** What the file picker offers: pictures, which go as JPEG, and the videos the server takes */
export const AGENT_SUPPORT_MEDIA_ACCEPT = 'image/*,video/mp4,video/quicktime';

// A video streams over its link for as long as it plays, so a link this close to its end reads as gone
const ATTACHMENT_LINK_EXPIRY_MARGIN = 10 * 60 * 1000;

const IMAGE_MIME = 'image/jpeg';
const LOGS_MIME = 'application/zip';
// iOS cannot play WebM, so it goes on no platform
const VIDEO_MIMES = new Set<AgentMessageAttachment['mime']>(['video/mp4', 'video/quicktime']);
const VIDEO_EXTENSIONS: Record<string, string> = { 'video/mp4': 'mp4', 'video/quicktime': 'mov' };
const IMAGE_MAX_SIDE = 2560;
const IMAGE_QUALITIES = [0.85, 0.75, 0.65, 0.55];
const IMAGE_SCALE_STEP = 0.75;
const IMAGE_BACKGROUND = '#ffffff';
const POSTER_MAX_SIDE = 512;
const POSTER_QUALITY = 0.8;
const VIDEO_METADATA_TIMEOUT_MS = 10_000;
// A moment into the video, as a seek to its very start may draw nothing
const VIDEO_POSTER_TIME = 0.001;
const FILE_NAME_ID_LENGTH = 8;
const LOGS_FILE_NAME = 'logs.json';
// The share of the archive's limit the log entries kept aim at, as a JSON's compression varies with what is dropped
const LOGS_TRIM_MARGIN = 0.9;
// The server's links to its files, and the browser's own copies of the files on their way
const FILE_LINK_PROTOCOLS = new Set(['https:', 'http:', 'blob:']);

let nextLocalId = 0;

/** A video over `AGENT_SUPPORT_MAX_VIDEO_BYTES`, which the user learns of before anything uploads */
export class AgentSupportVideoTooLargeError extends Error {}

/**
 * A file the user sends to support, kept in the browser until its message goes. It uploads once: a message sent again
 * references the `attachmentId` of the first upload, and a video's upload that failed midway continues from its
 * `chunkedUpload`.
 */
export interface AgentOutgoingAttachment {
  kind: AgentMessageAttachment['kind'];
  mime: AgentMessageAttachment['mime'];
  fileName: string;
  blob: Blob;
  /** A video's first frame, which its bubble shows */
  poster?: Blob;
  /** How the file shows in the user's bubble until the server's copy of the message loads */
  display: AgentMessageAttachment;
  attachmentId?: string;
  chunkedUpload?: AgentChunkedUpload;
}

/** A chunked upload under way, which a retry continues with the chunks the server has not taken yet */
export interface AgentChunkedUpload {
  uploadId: string;
  chunkSize: number;
  chunkCount: number;
  sentIndexes: Set<number>;
}

interface EncodedImage {
  blob: Blob;
  width: number;
  height: number;
}

/** The picture or video `file` as the server takes it: a picture as a JPEG within the limit, a video as picked */
export function prepareAgentSupportMedia(file: File) {
  return file.type.startsWith('video/') ? prepareVideo(file) : prepareImage(file);
}

/** The archive of the app's logs within the server's limit, its oldest entries left out while it is over it */
export async function prepareAgentSupportLogs(context: Parameters<typeof collectLogs>[0]) {
  const logsDocument = JSON.parse(await collectLogs(context)) as { logs: unknown[] };
  // Fflate is loaded only when the logs are shared
  const { strToU8, zipSync } = await import('fflate');
  const time = new Date();
  let archive: Uint8Array;
  while (true) {
    archive = zipSync({ [LOGS_FILE_NAME]: [strToU8(JSON.stringify(logsDocument, undefined, 2)), { mtime: time }] });
    if (archive.length <= AGENT_SUPPORT_MAX_ATTACHMENT_BYTES) break;
    const { logs } = logsDocument;
    if (!logs.length) throw new Error('logs_too_large');
    const keptShare = (AGENT_SUPPORT_MAX_ATTACHMENT_BYTES / archive.length) * LOGS_TRIM_MARGIN;
    const keptCount = Math.min(logs.length - 1, Math.floor(logs.length * keptShare));
    logsDocument.logs = logs.slice(logs.length - keptCount);
  }
  const brandPrefix = IS_GRAM_WALLET ? 'gramwallet' : 'mytonwallet';
  const blob = new Blob([archive], { type: LOGS_MIME });
  return createOutgoingAttachment('logs', LOGS_MIME, `${brandPrefix}_logs_${time.getTime()}.zip`, blob);
}

/** The id of a picture or video in the media viewer, which its tile's picture carries so the viewer opens from it */
export function getAgentSupportMediaPictureId(attachmentId: string) {
  return `agent-support-${attachmentId}`;
}

/**
 * The pictures and videos of a message, in their order, for the media viewer; a removed file is left out. The files
 * picked for the next message have no `timestamp` yet.
 */
export function buildAgentSupportPictures(
  { attachments, timestamp }: Pick<AgentMessage, 'attachments'> & { timestamp?: number },
  getTitle: (attachment: AgentMessageAttachment) => string,
): MediaViewerPictures {
  const pictures: MediaViewerPictures = { ids: [], byId: {} };
  attachments?.forEach((attachment) => {
    if (attachment.kind === 'logs' || attachment.isRemoved) return;
    const id = getAgentSupportMediaPictureId(attachment.id);
    pictures.ids.push(id);
    pictures.byId[id] = {
      url: attachment.url,
      title: getTitle(attachment),
      timestamp,
      ...(attachment.kind === 'video' && { isVideo: true }),
    };
  });
  return pictures;
}

/**
 * The server's link of a file lasts up to an hour, and the history gives a new one; a file on its way has its own.
 * A link that ends within `ATTACHMENT_LINK_EXPIRY_MARGIN` reads as expired.
 */
export function getIsAgentAttachmentLinkExpired({ urlExpiresAt }: AgentMessageAttachment, now: number) {
  return urlExpiresAt !== undefined && Date.parse(urlExpiresAt) <= now + ATTACHMENT_LINK_EXPIRY_MARGIN;
}

/**
 * Saves a file of a message, as a log archive, under its name. The browser names only a file of the app's own origin,
 * so the server's copy opens apart from the app, which downloads it as the archive it is.
 */
export function downloadAgentSupportFile({ url, fileName }: AgentMessageAttachment) {
  if (!FILE_LINK_PROTOCOLS.has(safeParseUrl(url)?.protocol ?? '')) return;
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName ?? '';
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.click();
}

/** Lets go of the browser's copy of a file that no message holds any more */
export function releaseAgentOutgoingAttachment({ display }: AgentOutgoingAttachment) {
  URL.revokeObjectURL(display.url);
  if (display.posterUrl) URL.revokeObjectURL(display.posterUrl);
}

/** Gives a file whose links have been let go, as one another chat takes over, links of its own again */
export function renewAgentOutgoingAttachmentUrls(attachment: AgentOutgoingAttachment) {
  const { blob, poster, display } = attachment;
  attachment.display = {
    ...display,
    url: URL.createObjectURL(blob),
    ...(poster && { posterUrl: URL.createObjectURL(poster) }),
  };
}

/**
 * Encodes a picture of `width` by `height` as `encode` does, its longest side at most 2560 px, lowering the quality
 * first and then the size until it fits the server's limit
 */
export async function encodeAgentSupportImage(
  width: number,
  height: number,
  encode: (width: number, height: number, quality: number) => Promise<Blob>,
): Promise<EncodedImage> {
  const scale = Math.min(1, IMAGE_MAX_SIDE / Math.max(width, height));
  let targetWidth = Math.max(1, Math.round(width * scale));
  let targetHeight = Math.max(1, Math.round(height * scale));
  while (true) {
    for (const quality of IMAGE_QUALITIES) {
      const blob = await encode(targetWidth, targetHeight, quality);
      if (blob.size <= AGENT_SUPPORT_MAX_ATTACHMENT_BYTES) return { blob, width: targetWidth, height: targetHeight };
    }
    if (targetWidth === 1 && targetHeight === 1) throw new Error('image_too_large');
    targetWidth = Math.max(1, Math.round(targetWidth * IMAGE_SCALE_STEP));
    targetHeight = Math.max(1, Math.round(targetHeight * IMAGE_SCALE_STEP));
  }
}

// The picture turned upright, as the browser shows it, and encoded anew, which carries none of its metadata, as its
// location. A JPEG has no transparency, so the picture lies on white.
async function prepareImage(file: File) {
  const sourceUrl = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = sourceUrl;
    await image.decode();
    const { blob, width, height } = await encodeAgentSupportImage(
      image.naturalWidth, image.naturalHeight, (targetWidth, targetHeight, quality) => drawToJpeg(
        image, targetWidth, targetHeight, quality,
      ),
    );
    return createOutgoingAttachment('image', IMAGE_MIME, `photo-${createFileNameId()}.jpg`, blob, { width, height });
  } finally {
    URL.revokeObjectURL(sourceUrl);
  }
}

// A video goes as picked, with its size, length and first frame read from it where the browser can play it
async function prepareVideo(file: File) {
  const mime = file.type.toLowerCase() as AgentMessageAttachment['mime'];
  if (!VIDEO_MIMES.has(mime)) throw new Error('unsupported_video');
  if (file.size > AGENT_SUPPORT_MAX_VIDEO_BYTES) throw new AgentSupportVideoTooLargeError();
  const fileName = `video-${createFileNameId()}.${VIDEO_EXTENSIONS[mime]}`;
  const attachment = createOutgoingAttachment('video', mime, fileName, file);
  const metadata = await readVideoMetadata(attachment.display.url).catch(() => undefined);
  if (!metadata) return attachment;
  const { poster, ...size } = metadata;
  Object.assign(attachment.display, size, poster && { posterUrl: URL.createObjectURL(poster) });
  attachment.poster = poster;
  return attachment;
}

async function readVideoMetadata(url: string) {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = url;
  try {
    // Safari loads only the metadata of a video outside the document, so the size and length come first, and the first
    // frame is asked for with a seek
    await withTimeout(waitForVideoEvent(video, 'loadedmetadata'), VIDEO_METADATA_TIMEOUT_MS, undefined);
    if (!video.videoWidth || !video.videoHeight) return undefined;
    const width = video.videoWidth;
    const height = video.videoHeight;
    const durationMs = Number.isFinite(video.duration) ? Math.round(video.duration * 1000) : undefined;
    const poster = await readVideoPoster(video, width, height).catch(() => undefined);
    return {
      width,
      height,
      ...(durationMs !== undefined && { durationMs }),
      poster,
    };
  } finally {
    video.removeAttribute('src');
    video.load();
  }
}

// The first frame is only a preview: a video whose frame cannot be drawn goes without it
async function readVideoPoster(video: HTMLVideoElement, width: number, height: number) {
  if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
    const frame = Promise.race([waitForVideoEvent(video, 'loadeddata'), waitForVideoEvent(video, 'seeked')]);
    video.currentTime = Math.min(VIDEO_POSTER_TIME, video.duration / 2 || 0);
    await withTimeout(frame, VIDEO_METADATA_TIMEOUT_MS, undefined);
    if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return undefined;
  }
  const scale = Math.min(1, POSTER_MAX_SIDE / Math.max(width, height));
  return drawToJpeg(
    video, Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)), POSTER_QUALITY,
  );
}

function waitForVideoEvent(video: HTMLVideoElement, eventName: 'loadedmetadata' | 'loadeddata' | 'seeked') {
  return new Promise<void>((resolve, reject) => {
    video.addEventListener(eventName, () => resolve(), { once: true });
    video.addEventListener('error', () => reject(new Error('video_unreadable')), { once: true });
  });
}

function drawToJpeg(source: CanvasImageSource, width: number, height: number, quality: number) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d')!;
  context.fillStyle = IMAGE_BACKGROUND;
  context.fillRect(0, 0, width, height);
  context.drawImage(source, 0, 0, width, height);
  return new Promise<Blob>((resolve, reject) => {
    // An encoder that fails gives no picture rather than an empty one
    canvas.toBlob(
      (blob) => (blob?.size ? resolve(blob) : reject(new Error('jpeg_encoding_failed'))), IMAGE_MIME, quality,
    );
  });
}

function createOutgoingAttachment(
  kind: AgentMessageAttachment['kind'],
  mime: AgentMessageAttachment['mime'],
  fileName: string,
  blob: Blob,
  size?: { width: number; height: number },
): AgentOutgoingAttachment {
  return {
    kind,
    mime,
    fileName,
    blob,
    display: {
      id: `local-${nextLocalId++}`,
      kind,
      mime,
      fileName,
      byteSize: blob.size,
      url: URL.createObjectURL(blob),
      ...size,
    },
  };
}

function createFileNameId() {
  return Math.random().toString(36).slice(2, 2 + FILE_NAME_ID_LENGTH);
}
