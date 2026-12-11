import useExplorerUrl from './useExplorerUrl';

const stateValues: unknown[] = [];

jest.mock('../lib/teact/teact', () => ({
  useMemo: (fn: () => unknown) => fn(),
  useState: (initial: unknown) => [stateValues.length ? stateValues.shift() : initial, jest.fn()],
}));
jest.mock('./useEffectWithPrevDeps', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('./useLastCallback', () => ({ __esModule: true, default: (fn: AnyFunction) => fn }));

const TRACE_ID_HEX = 'cd3547d822b1f33e5825572709b9ac95e64d46680cde5fc6e5ae489ecec83b27';
const TRACE_ID = Buffer.from(TRACE_ID_HEX, 'hex').toString('base64');
const MESSAGE_HASH_HEX = 'f0ba363519a627caeda1d41d8cc7c14ba21287e719e3a8b424471e49daffcc11';

describe('useExplorerUrl', () => {
  it('should offer actonscan on a transaction page only for the trace id', () => {
    const byMessageHash = useExplorerUrl({ url: `https://tonscan.org/tx/${MESSAGE_HASH_HEX}` });
    const byTraceId = useExplorerUrl({ url: `https://tonscan.org/tx/${TRACE_ID_HEX}`, traceId: TRACE_ID });

    expect(byMessageHash.dropdownItems.map(({ value }) => value)).toEqual(['tonscan', 'tonviewer']);
    expect(byTraceId.dropdownItems.map(({ value }) => value)).toEqual(['tonscan', 'tonviewer', 'actonscan']);
  });

  it('should not switch to an explorer that may not find the transaction hash', () => {
    const onExplorerChange = jest.fn();
    const { handleExplorerChange } = useExplorerUrl({
      url: `https://tonscan.org/tx/${MESSAGE_HASH_HEX}`,
      onExplorerChange,
    });

    handleExplorerChange('actonscan');
    expect(onExplorerChange).not.toHaveBeenCalled();

    handleExplorerChange('tonviewer');
    expect(onExplorerChange).toHaveBeenCalledWith('ton', 'tonviewer');
  });

  it('should keep the explorer of the opened page after switching away from it', () => {
    const url = `https://actonscan.com/tx/${MESSAGE_HASH_HEX}?network=mainnet`;
    stateValues.push(`https://tonscan.org/tx/${MESSAGE_HASH_HEX}`, 'tonscan');
    const onExplorerChange = jest.fn();
    const { dropdownItems, handleExplorerChange } = useExplorerUrl({ url, onExplorerChange });

    expect(dropdownItems.map(({ value }) => value)).toContain('actonscan');

    handleExplorerChange('actonscan');
    expect(onExplorerChange).toHaveBeenCalledWith('ton', 'actonscan');
  });
});
