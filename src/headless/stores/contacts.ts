import { randomUUID } from 'node:crypto';

import type { ApiChain } from '../../api/types';
import type { ProfilePaths } from '../runtime/paths';
import type { OwnerProof } from './ownerProof';

import { isValidAddress } from '../../util/isValidAddress';
import { createLockedJsonFileStore } from '../../util/lockedJsonFile';
import { sanitizeText } from '../../util/untrustedText';
import { HeadlessError } from '../runtime/errors';
import { appendAudit } from './audit';

const MAX_NAME_LENGTH = 32;

export interface Contact {
  id: string;
  name: string;
  chain: ApiChain;
  /**
   * The address as the owner gave it, which is what transfers go to. Its form can matter: on TON a non-bounceable
   * address lets a transfer reach a wallet that is not deployed yet.
   */
  address: string;
  /** The same address in canonical form, for recognizing it; absent in contacts saved before it was kept */
  canonicalAddress?: string;
  createdAt: number;
}

interface ContactsFile {
  contacts?: Contact[];
}

/**
 * Addresses the owner named. They are owner data: an agent can read them, and later policy rules such as "contacts
 * only" rely on them, so only the owner can change them.
 */
export async function readContacts(paths: ProfilePaths, chain?: ApiChain) {
  const { contacts = [] } = await createContactsStore(paths).read();

  return chain ? contacts.filter((contact) => contact.chain === chain) : contacts;
}

/** Whether the contact is this address, given in canonical form */
export function isContactAddress(contact: Contact, canonicalAddress: string) {
  return (contact.canonicalAddress ?? contact.address) === canonicalAddress;
}

/** The name as it is stored and shown: control and formatting characters dropped, length capped */
export function normalizeContactName(name: string) {
  if (!name.replace(/[\p{Cc}\p{Cf}\s]/gu, '')) {
    throw new HeadlessError('invalid_input', 'The contact name is empty');
  }

  return sanitizeText(name, MAX_NAME_LENGTH);
}

/** Adds a contact. `canonicalAddress` must be the canonical form the chain SDK gives for `address`. */
export async function addContact(
  paths: ProfilePaths,
  input: { name: string; chain: ApiChain; address: string; canonicalAddress: string },
  proof: OwnerProof,
) {
  const name = normalizeContactName(input.name);

  if (!isValidAddress(input.address, input.chain)) {
    throw new HeadlessError('invalid_input', `The address is not a valid ${input.chain} address`);
  }

  const contact = await createContactsStore(paths).mutate((data) => {
    const contacts = data.contacts ?? [];
    const isSaved = contacts.some((contact) => (
      contact.chain === input.chain && isContactAddress(contact, input.canonicalAddress)
    ));
    if (isSaved) {
      throw new HeadlessError('conflict', 'This address is already a contact');
    }

    const newContact: Contact = {
      id: randomUUID(),
      name,
      chain: input.chain,
      address: input.address,
      canonicalAddress: input.canonicalAddress,
      createdAt: Date.now(),
    };
    data.contacts = [...contacts, newContact];

    return newContact;
  });

  await appendAudit(paths, { event: 'contactAdded', chain: contact.chain, address: contact.address, via: proof.via });

  return contact;
}

export async function removeContact(paths: ProfilePaths, id: string, proof: OwnerProof) {
  const removed = await createContactsStore(paths).mutate((data) => {
    const contacts = data.contacts ?? [];
    const found = contacts.find((contact) => contact.id === id);
    data.contacts = contacts.filter((contact) => contact.id !== id);

    return found;
  });

  if (!removed) {
    throw new HeadlessError('not_found', 'No contact has this id');
  }

  await appendAudit(paths, { event: 'contactRemoved', chain: removed.chain, address: removed.address, via: proof.via });

  return removed;
}

function createContactsStore(paths: ProfilePaths) {
  return createLockedJsonFileStore<ContactsFile>({ filePath: paths.contactsFile });
}
