import { ApiServerError } from '../../api/errors';
import { HeadlessError, toHeadlessError } from './errors';

describe('toHeadlessError', () => {
  it('should report requests the SDK threw on as network errors, retryable when the server may recover', () => {
    expect(toHeadlessError(new ApiServerError('Too Many Requests', 429)))
      .toMatchObject({ code: 'network_error', isRetryable: true });
    expect(toHeadlessError(new ApiServerError('Bad Gateway', 502))).toMatchObject({ isRetryable: true });
    expect(toHeadlessError(new ApiServerError('Forbidden', 403)))
      .toMatchObject({ code: 'network_error', isRetryable: false });
    expect(toHeadlessError(Object.assign(new Error('bad response'), { code: 'SERVER_ERROR' })))
      .toMatchObject({ code: 'network_error', isRetryable: true });
  });

  it('should keep errors it knows, and hide the message of any other', () => {
    const known = new HeadlessError('busy', 'Busy', true);

    expect(toHeadlessError(known)).toBe(known);
    expect(toHeadlessError(new Error('secret detail')))
      .toMatchObject({ code: 'internal', message: 'Unexpected error' });
  });
});
