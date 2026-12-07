import type { AgentMessageAttachment } from '../../global/types';

import {
  AGENT_SUPPORT_MAX_ATTACHMENT_BYTES,
  encodeAgentSupportImage,
  getIsAgentAttachmentLinkExpired,
} from './agentSupportAttachments';

describe('encodeAgentSupportImage', () => {
  it('fits a large picture\'s longest side into 2560 px, keeping its shape', async () => {
    const encode = jest.fn(() => Promise.resolve(new Blob(['small'])));

    const image = await encodeAgentSupportImage(4000, 3000, encode);

    expect(image).toMatchObject({ width: 2560, height: 1920 });
    expect(encode).toHaveBeenCalledWith(2560, 1920, 0.85);
  });

  it('lowers the quality before the size until the picture fits 2 MiB', async () => {
    const encode = jest.fn((width: number, _height: number, quality: number) => Promise.resolve(
      new Blob([new Uint8Array(width === 1000 && quality <= 0.65 ? 10 : AGENT_SUPPORT_MAX_ATTACHMENT_BYTES + 1)]),
    ));

    const image = await encodeAgentSupportImage(1000, 500, encode);

    expect(encode.mock.calls.map(([width, , quality]) => [width, quality])).toEqual([
      [1000, 0.85], [1000, 0.75], [1000, 0.65],
    ]);
    expect(image).toMatchObject({ width: 1000, height: 500 });
  });

  it('makes the picture smaller once the lowest quality is still too large', async () => {
    const encode = jest.fn((width: number) => Promise.resolve(
      new Blob([new Uint8Array(width > 1000 ? AGENT_SUPPORT_MAX_ATTACHMENT_BYTES + 1 : 10)]),
    ));

    const image = await encodeAgentSupportImage(1200, 800, encode);

    expect(encode).toHaveBeenCalledTimes(5);
    expect(image).toMatchObject({ width: 900, height: 600 });
  });
});

describe('getIsAgentAttachmentLinkExpired', () => {
  const NOW = Date.UTC(2026, 10, 28, 12);

  it.each([
    ['2026-11-28T11:59:59.000Z', true],
    ['2026-11-28T12:00:00.000Z', true],
    ['2026-11-28T12:09:59.000Z', true],
    ['2026-11-28T12:10:01.000Z', false],
    ['2026-11-28T12:30:00.000Z', false],
    [undefined, false],
  ])('reads a link that expires at %s as expired: %s', (urlExpiresAt, isExpired) => {
    const attachment = {
      id: 'file', kind: 'image', mime: 'image/jpeg', byteSize: 1, url: 'https://example.com/file', urlExpiresAt,
    } as AgentMessageAttachment;

    expect(getIsAgentAttachmentLinkExpired(attachment, NOW)).toBe(isExpired);
  });
});
