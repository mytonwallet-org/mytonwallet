export interface ApiAddressInfo {
  /** The actual address. Is different from the input address if the input address is a domain name. */
  resolvedAddress: string;
  /** The name of the wallet behind the address */
  addressName?: string;
  /** Whether the backend lists the address as a scam; only chains with a known-address list report it */
  isScam?: boolean;
  /** Whether transfers to the address need a memo, as exchange deposit addresses often do */
  isMemoRequired?: boolean;
  /**
   * The backend's known-address list has not loaded in this process, so `isScam` and `isMemoRequired` are unknown
   * rather than false. Only chains that take these flags from the list report it.
   */
  isKnownAddressListMissing?: boolean;
}
