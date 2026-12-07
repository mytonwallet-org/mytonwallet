import type { ApiActivity } from '../../api/types';

import { takeGaplessPage } from './activityPages';

function transfer(tokenId: string, timestamp: number, hash = `${tokenId}-${timestamp}`) {
  return { kind: 'transaction', id: `${hash}:0`, tokenId, timestamp } as ApiActivity;
}

function timestampsOf(activities: ApiActivity[]) {
  return activities.map(({ timestamp }) => timestamp);
}

describe('takeGaplessPage', () => {
  it('should keep only activities newer than where a chain\'s slice stopped', () => {
    // TON's slice was full and stopped at 1_140; Solana's activities below it may sit next to unloaded TON ones
    const activities = [
      transfer('ton:native', 1_150),
      transfer('ton:native', 1_140),
      transfer('sol', 1_030),
      transfer('sol', 1_020),
    ];

    expect(timestampsOf(takeGaplessPage(activities, 3, 1_140))).toEqual([1_150]);
  });

  it('should keep everything when no slice stopped early and the limit allows', () => {
    const activities = [transfer('sol', 900), transfer('ton:native', 100)];

    expect(takeGaplessPage(activities, 5)).toEqual(activities);
  });

  it('should not end a page inside a time', () => {
    const activities = [
      transfer('tron:native', 1_200),
      transfer('ton:native', 1_100),
      transfer('sol', 1_100),
      transfer('ton:native', 1_000),
    ];

    expect(timestampsOf(takeGaplessPage(activities, 2))).toEqual([1_200]);
  });

  it('should return the newest time whole when it alone exceeds the limit', () => {
    const activities = [transfer('ton:native', 1_200), transfer('sol', 1_200), transfer('ton:native', 1_100)];

    expect(timestampsOf(takeGaplessPage(activities, 1))).toEqual([1_200, 1_200]);
  });

  it('should return nothing when no activity is newer than where a slice stopped', () => {
    const activities = [transfer('ton:native', 1_140, 'a'), transfer('ton:native', 1_140, 'b')];

    expect(takeGaplessPage(activities, 3, 1_140)).toEqual([]);
  });
});
