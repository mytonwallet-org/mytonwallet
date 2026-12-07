import React from '../../../../lib/teact/teact';
import TeactDOM from '../../../../lib/teact/teact-dom';

import type { UserToken } from '../../../../global/types';

import { TONCOIN } from '../../../../config';
import { INITIAL_STATE } from '../../../../global/initialState';
import { buildUserTokenFromTokenInfo } from '../../../../global/selectors/tokens';
import { fromDecimal } from '../../../../util/decimals';
import { pause } from '../../../../util/schedulers';

import Token from './Token';

const RENDER_DELAY = 20;
const HUNDRED_TONS = fromDecimal(100, TONCOIN.decimals);

function buildToken(percentChange24h: number, amount = 1n) {
  return buildUserTokenFromTokenInfo(
    { ...TONCOIN, priceUsd: 1, percentChange24h },
    amount,
    'USD',
    INITIAL_STATE.currencyRates,
  );
}

describe('Token', () => {
  let root: HTMLDivElement;

  beforeEach(() => {
    root = document.createElement('div');
    document.body.appendChild(root);
  });

  afterEach(() => {
    TeactDOM.render(undefined, root);
    root.remove();
  });

  async function renderToken(
    token: UserToken,
    changeThreshold: number,
    isInvestorView?: boolean,
    onClick: (tokenId: string) => void = jest.fn(),
  ) {
    TeactDOM.render(
      <Token
        token={token}
        isInvestorView={isInvestorView}
        changeThreshold={changeThreshold}
        baseCurrency="USD"
        appTheme="light"
        onClick={onClick}
      />,
      root,
    );
    await pause(RENDER_DELAY);

    return root.textContent;
  }

  it('opens the clicked staking position, keeping the base token identity separate', async () => {
    const onClick = jest.fn();
    for (const positionId of [undefined, 'staking-position-one', 'staking-position-two']) {
      await renderToken({ ...buildToken(0), positionId }, 0, undefined, onClick);
      root.querySelector('button')!.click();
      expect(onClick).toHaveBeenLastCalledWith(positionId ?? TONCOIN.tokenId);
    }
  });

  it('shows a 24-hour change that reaches the threshold, whatever its sign', async () => {
    expect(await renderToken(buildToken(2), 2)).toContain('2%');
    expect(await renderToken(buildToken(-2), 2)).toContain('2%');
  });

  it('hides a 24-hour change below the threshold, whatever its sign', async () => {
    expect(await renderToken(buildToken(1.99), 2)).not.toContain('%');
    expect(await renderToken(buildToken(-1.99), 2)).not.toContain('%');
  });

  it('hides a 24-hour change below the threshold that rounds to the threshold', async () => {
    expect(await renderToken(buildToken(1.996), 2)).not.toContain('%');
    expect(await renderToken(buildToken(-1.996), 2)).not.toContain('%');
  });

  it('shows the smallest 24-hour change when the threshold is off', async () => {
    expect(await renderToken(buildToken(0.01), 0)).toContain('0.01%');
  });

  it('hides both the percentage and the base-currency change below the threshold in Investor View', async () => {
    const token = buildToken(1, HUNDRED_TONS);

    expect(await renderToken(token, 1, true)).toContain('0.99');

    const text = await renderToken(token, 2, true);
    expect(text).not.toContain('%');
    expect(text).not.toContain('0.99');
  });
});
