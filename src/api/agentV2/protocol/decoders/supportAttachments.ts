import type { AgentSupportAttachmentUploadResponseV2, AgentSupportUploadResponseV2 } from '../types';

import { integer, literal, object } from '../wireReader';
import { uuid } from './readers';

const SUPPORT_UPLOAD_CHUNK_SIZE = 8388608;

export function decodeAgentV2SupportAttachmentUpload(value: unknown): AgentSupportAttachmentUploadResponseV2 {
  const result = object(value, '$');
  return { attachmentId: uuid(result.attachmentId, '$.attachmentId') };
}

export function decodeAgentV2SupportUploadBegin(value: unknown): AgentSupportUploadResponseV2 {
  const result = object(value, '$');
  return {
    uploadId: uuid(result.uploadId, '$.uploadId'),
    chunkSize: literal(result.chunkSize, SUPPORT_UPLOAD_CHUNK_SIZE, '$.chunkSize'),
    chunkCount: integer(result.chunkCount, '$.chunkCount', 1),
  };
}

/** A chunk upload answers 204, so there is no body to read */
export function decodeAgentV2SupportUploadChunk(_value: unknown) {}
