/* eslint-disable @typescript-eslint/no-empty-object-type */
/**
 * Types an addon extends by declaration merging, so shared types never name what an addon adds. An addon is code that
 * some trees leave out (see `src/api/addons.ts`); each interface maps a name to the addon's own type.
 */
export interface ApiAddonOperations {}

export interface ApiAddonUpdates {}

export interface ApiAddonStorageKeys {}

export interface ApiAddonMethods {}

/** Fields an addon adds to `updateConfig`, which the native apps read */
export interface ApiAddonConfigFields {}

export type ApiAddonOperation = ApiAddonOperations[keyof ApiAddonOperations];
export type ApiAddonUpdate = ApiAddonUpdates[keyof ApiAddonUpdates];
export type ApiAddonStorageKey = keyof ApiAddonStorageKeys;
