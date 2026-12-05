import type { AgentOutgoingAttachment } from './agentSupportAttachments';
import type { AgentSupportUploadApi } from './agentSupportUpload';

import {
  createAgentV2SupportUploads,
  getAgentSupportUploadFailure,
  getCanRetryAgentSupportUpload,
  uploadAgentSupportAttachment,
} from './agentSupportUpload';

const THREAD_ID = 'thread';
const CHUNK_SIZE = 4;

// Jsdom's `Blob` reads its bytes only through `FileReader`
beforeAll(() => {
  Blob.prototype.arrayBuffer ??= function readArrayBuffer(this: Blob) {
    return new Promise<ArrayBuffer>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.readAsArrayBuffer(this);
    });
  };
});

describe('getAgentSupportUploadFailure', () => {
  it.each([
    ['attachment_too_large', 'tooLarge', false],
    ['attachment_type_unsupported', 'unsupported', false],
    ['attachment_invalid', 'unsupported', false],
    ['support_ticket_not_open', 'supportClosed', false],
    ['attachments_not_allowed', 'supportClosed', false],
    ['network_error', 'connection', true],
    ['provider_unavailable', 'connection', true],
    ['provider_timeout', 'connection', true],
    ['internal_error', 'connection', true],
    ['support_upload_not_found', 'other', true],
  ])('reads %s as %s, which can go again: %s', (code, reason, canRetry) => {
    const failure = getAgentSupportUploadFailure(Object.assign(new Error(code), { code }), 'image');

    expect(failure).toEqual({ reason, kind: 'image' });
    expect(getCanRetryAgentSupportUpload(failure)).toBe(canRetry);
  });

  it('reads a failure that never reached the server as the connection, which can go again', () => {
    const failure = getAgentSupportUploadFailure(new TypeError('Failed to fetch'), 'video');

    expect(failure).toEqual({ reason: 'connection', kind: 'video' });
    expect(getCanRetryAgentSupportUpload(failure)).toBe(true);
  });
});

describe('createAgentV2SupportUploads', () => {
  it('lets go of a sent message\'s files once the history\'s copies of them take their place', () => {
    const revoke = jest.fn();
    URL.revokeObjectURL = revoke;
    const uploads = createAgentV2SupportUploads(createApi(), () => 'account');
    const picture = { ...createAttachment('image', 'picture'), attachmentId: 'uploaded' };
    uploads.register(1, [picture]);
    const message = { id: 1, text: '', isOutgoing: true, timestamp: 1, attachments: [picture.display] };

    uploads.releaseSent([message]);
    expect(uploads.getHasFiles(1)).toBe(true);

    uploads.releaseSent([{
      ...message,
      attachments: [{
        ...picture.display, id: 'server', url: 'https://agent/file', urlExpiresAt: '2026-11-28T12:00:00Z',
      }],
    }]);
    expect(uploads.getHasFiles(1)).toBe(false);
    expect(revoke).toHaveBeenCalledWith(picture.display.url);
  });
});

describe('uploadAgentSupportAttachment', () => {
  it('sends a picture at once, as its bytes in base64', async () => {
    const api = createApi();
    const attachment = createAttachment('image', 'abc');

    await expect(upload(api, attachment)).resolves.toBe('attachment');
    expect(api.uploadAttachment).toHaveBeenCalledWith({
      threadId: THREAD_ID, kind: 'image', mime: 'image/jpeg', fileName: 'file', dataBase64: btoa('abc'),
    });
  });

  it('goes on with a video from the chunks the server lacks once a chunk failed', async () => {
    const api = createApi();
    api.uploadChunk.mockImplementationOnce(() => Promise.resolve())
      .mockImplementationOnce(() => Promise.reject(Object.assign(new Error('offline'), { code: 'network_error' })));
    const attachment = createAttachment('video', '0123456789');

    await expect(upload(api, attachment)).rejects.toThrow('offline');
    await expect(upload(api, attachment)).resolves.toBe('attachment');

    expect(api.beginUpload).toHaveBeenCalledTimes(1);
    expect(api.uploadChunk.mock.calls.map(([{ index, dataBase64 }]) => [index, atob(dataBase64)])).toEqual([
      [0, '0123'], [1, '4567'], [1, '4567'], [2, '89'],
    ]);
  });

  it('starts again an upload the server no longer knows', async () => {
    const api = createApi();
    api.completeUpload.mockImplementationOnce(
      () => Promise.reject(Object.assign(new Error('gone'), { code: 'support_upload_not_found' })),
    );
    const attachment = createAttachment('video', '0123');

    await expect(upload(api, attachment)).resolves.toBe('attachment');

    expect(api.beginUpload).toHaveBeenCalledTimes(2);
    expect(api.uploadChunk).toHaveBeenCalledTimes(2);
  });

  it('sends every chunk again when the server lacks one it counts as sent', async () => {
    const api = createApi();
    api.completeUpload.mockImplementationOnce(
      () => Promise.reject(Object.assign(new Error('incomplete'), { code: 'support_upload_incomplete' })),
    );
    const attachment = createAttachment('video', '01234567');

    await expect(upload(api, attachment)).resolves.toBe('attachment');

    expect(api.beginUpload).toHaveBeenCalledTimes(1);
    expect(api.uploadChunk.mock.calls.map(([{ index }]) => index)).toEqual([0, 1, 0, 1]);
  });

  it('stops before the next chunk once the upload is no longer wanted', async () => {
    const api = createApi();
    let isCancelled = false;
    api.uploadChunk.mockImplementation(() => {
      isCancelled = true;
      return Promise.resolve();
    });

    await expect(uploadAgentSupportAttachment(
      api, THREAD_ID, createAttachment('video', '01234567'), jest.fn(), () => isCancelled,
    )).resolves.toBeUndefined();

    expect(api.uploadChunk).toHaveBeenCalledTimes(1);
    expect(api.completeUpload).not.toHaveBeenCalled();
  });
});

function upload(api: AgentSupportUploadApi, attachment: AgentOutgoingAttachment) {
  return uploadAgentSupportAttachment(api, THREAD_ID, attachment, jest.fn(), () => false);
}

function createApi() {
  return {
    uploadAttachment: jest.fn((_upload: Parameters<AgentSupportUploadApi['uploadAttachment']>[0]) => (
      Promise.resolve({ attachmentId: 'attachment' })
    )),
    beginUpload: jest.fn(({ byteSize }: Parameters<AgentSupportUploadApi['beginUpload']>[0]) => Promise.resolve({
      uploadId: 'upload', chunkSize: CHUNK_SIZE, chunkCount: Math.ceil(byteSize / CHUNK_SIZE),
    })),
    uploadChunk: jest.fn((_chunk: Parameters<AgentSupportUploadApi['uploadChunk']>[0]) => Promise.resolve()),
    completeUpload: jest.fn((_completion: Parameters<AgentSupportUploadApi['completeUpload']>[0]) => (
      Promise.resolve({ attachmentId: 'attachment' })
    )),
  };
}

function createAttachment(kind: 'image' | 'video', content: string): AgentOutgoingAttachment {
  const mime = kind === 'image' ? 'image/jpeg' : 'video/mp4';
  const blob = new Blob([content], { type: mime });
  return {
    kind,
    mime,
    fileName: 'file',
    blob,
    display: {
      id: 'local', kind, mime, byteSize: blob.size, url: 'blob:file',
    },
  };
}
