// An unset or malformed cap reads as zero, so it allows none
export function readUnits(value) {
  return BigInt(/^\d+$/.test(value ?? '') ? value : 0);
}

export function readList(value) {
  return (value ?? '').split(',').map((item) => item.trim()).filter(Boolean);
}

// The `mainnet_dry` box sets the TON flag, so it makes every chain's pass dry
export function readIsPassDry(env, chainFlag) {
  return env[chainFlag] === '1' || env.BROADCAST_GUARD_PASS_TON_DRY === '1';
}
