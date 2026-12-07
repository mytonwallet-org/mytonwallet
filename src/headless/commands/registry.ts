import type { AgentCommandSpec, CommandSpec, CommandSurface } from './types';

import {
  approveOperationCommand,
  cancelOperationCommand,
  confirmOperationCommand,
  executeOperationCommand,
  listOperationsCommand,
  prepareTransferCommand,
  resolveOperationCommand,
} from './operations';
import {
  addContactCommand,
  getSettingsCommand,
  listContactsCommand,
  removeContactCommand,
  updateSettingsCommand,
} from './profile';
import {
  getActivityCommand,
  getBalancesCommand,
  getTransactionCommand,
  resolveAddressCommand,
} from './reads';
import {
  freezeCommand,
  getLimitsCommand,
  requestTrustChangeCommand,
  setAgentConfirmCommand,
  setLimitsCommand,
  setModeCommand,
  setPolicyCommand,
  unfreezeCommand,
} from './trust';
import { backupCommand, createWalletCommand, getAddressesCommand, statusCommand } from './wallet';

const COMMANDS: CommandSpec[] = [
  statusCommand,
  createWalletCommand,
  backupCommand,
  getAddressesCommand,
  getBalancesCommand,
  getActivityCommand,
  getTransactionCommand,
  resolveAddressCommand,
  listContactsCommand,
  addContactCommand,
  removeContactCommand,
  getSettingsCommand,
  updateSettingsCommand,
  prepareTransferCommand,
  executeOperationCommand,
  confirmOperationCommand,
  cancelOperationCommand,
  listOperationsCommand,
  approveOperationCommand,
  resolveOperationCommand,
  getLimitsCommand,
  freezeCommand,
  unfreezeCommand,
  setModeCommand,
  setLimitsCommand,
  setPolicyCommand,
  setAgentConfirmCommand,
  requestTrustChangeCommand,
];

/** The commands of a front end. Owner commands never reach MCP, whatever their `surfaces` say. */
export function getCommands(surface: 'mcp'): AgentCommandSpec[];
export function getCommands(surface: CommandSurface): CommandSpec[];
export function getCommands(surface: CommandSurface) {
  return COMMANDS.filter((command) => (
    command.surfaces.includes(surface) && (surface === 'cli' || command.access === 'agent')
  ));
}
