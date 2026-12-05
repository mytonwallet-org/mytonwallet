import type { Settings } from '../stores/settings';
import { defineCommand } from './types';

import { isValidAddress } from '../../util/isValidAddress';
import { createAddressNormalizer } from '../runtime/addresses';
import { HeadlessError } from '../runtime/errors';
import { addContact, normalizeContactName, readContacts, removeContact } from '../stores/contacts';
import { BASE_CURRENCIES, readSettings, updateSettings } from '../stores/settings';

export const listContactsCommand = defineCommand({
  name: 'list_contacts',
  cliPath: ['contacts'],
  title: 'Contacts',
  description: 'Lists the addresses the owner saved as contacts. Only the owner can change them, with the owner '
    + 'command `contacts add` in a terminal; if a user asks to save an address, tell them that command.',
  access: 'agent',
  surfaces: ['cli', 'mcp'],
  params: {
    chain: { type: 'chain', description: 'Only this chain' },
  },
  annotations: { readOnlyHint: true, openWorldHint: false },
  async run({ runtime }, { chain }) {
    const contacts = await readContacts(runtime.paths, chain);

    // The address transfers go to; the canonical form is only for recognizing it
    return { contacts: contacts.map(({ canonicalAddress, ...contact }) => contact) };
  },
});

export const addContactCommand = defineCommand({
  name: 'add_contact',
  cliPath: ['contacts', 'add'],
  title: 'Add a contact',
  description: 'Saves an address under a name. For the owner only.',
  access: 'owner',
  surfaces: ['cli'],
  params: {
    name: { type: 'string', isRequired: true, maxLength: 64, description: 'The contact name' },
    chain: { type: 'chain', isRequired: true, description: 'The chain of the address' },
    address: { type: 'string', isRequired: true, maxLength: 256, description: 'The address' },
  },
  /** The owner confirms the address as given, which transfers go to; its canonical form is kept for matching */
  async prepare({ runtime }, { name, chain, address }) {
    const wallet = await runtime.requireWallet();
    const input = address.trim();

    if (!isValidAddress(input, chain)) {
      throw new HeadlessError('invalid_input', `Enter a ${chain} address; domain names cannot be saved as contacts`);
    }

    const sdk = runtime.getSdk();
    const info = await sdk.call('getAddressInfo', chain, wallet.network, input);
    if ('error' in info) {
      throw new HeadlessError('invalid_input', `The address is not valid on ${chain}`);
    }

    return { name: normalizeContactName(name), chain, address: info.resolvedAddress };
  },
  describeOwnerAction: ({ name, chain, address }) => (
    `Save ${address} (${chain}) as the contact ${JSON.stringify(name)}`
  ),
  async run({ runtime, ownerProof }, input) {
    const wallet = await runtime.requireWallet();
    const normalize = createAddressNormalizer(runtime.getSdk(), wallet.network);
    const canonicalAddress = await normalize(input.chain, input.address);
    const { canonicalAddress: _, ...contact } = await addContact(
      runtime.paths, { ...input, canonicalAddress }, ownerProof,
    );

    return { contact };
  },
});

export const removeContactCommand = defineCommand({
  name: 'remove_contact',
  cliPath: ['contacts', 'remove'],
  title: 'Remove a contact',
  description: 'Removes a contact by its id. For the owner only.',
  access: 'owner',
  surfaces: ['cli'],
  params: {
    id: { type: 'string', isRequired: true, maxLength: 64, description: 'The contact id from `contacts`' },
  },
  async prepare({ runtime }, input) {
    const contact = (await readContacts(runtime.paths)).find(({ id }) => id === input.id);
    if (!contact) {
      throw new HeadlessError('not_found', 'No contact has this id');
    }

    return { ...input, contact };
  },
  describeOwnerAction: ({ contact: { name, address, chain } }) => (
    `Remove the contact ${JSON.stringify(name)}: ${address} (${chain})`
  ),
  async run({ runtime, ownerProof }, { id }) {
    return { removed: await removeContact(runtime.paths, id, ownerProof) };
  },
});

export const getSettingsCommand = defineCommand({
  name: 'get_settings',
  cliPath: ['settings'],
  title: 'Settings',
  description: 'Shows the wallet settings. Only the owner can change them, with the owner command `settings set` in a '
    + 'terminal.',
  access: 'agent',
  surfaces: ['cli', 'mcp'],
  params: {},
  annotations: { readOnlyHint: true, openWorldHint: false },
  async run({ runtime }) {
    return { settings: await readSettings(runtime.paths) };
  },
});

export const updateSettingsCommand = defineCommand({
  name: 'update_settings',
  cliPath: ['settings', 'set'],
  title: 'Change settings',
  description: 'Changes the wallet settings. For the owner only.',
  access: 'owner',
  surfaces: ['cli'],
  params: {
    base_currency: {
      type: 'string',
      enum: BASE_CURRENCIES,
      maxLength: 3,
      description: 'The currency values are shown in',
    },
    show_scam_activities: { type: 'boolean', description: 'Whether activity lists include scam transactions' },
  },
  describeOwnerAction: (input) => `Change the settings: ${JSON.stringify(input)}`,
  async run({ runtime, ownerProof }, { base_currency: baseCurrency, show_scam_activities: shouldShowScam }) {
    const patch: Partial<Settings> = {};
    if (baseCurrency !== undefined) patch.baseCurrency = baseCurrency;
    if (shouldShowScam !== undefined) patch.shouldShowScamActivities = shouldShowScam;

    return { settings: await updateSettings(runtime.paths, patch, ownerProof) };
  },
});
