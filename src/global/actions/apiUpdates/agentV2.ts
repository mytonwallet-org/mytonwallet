import { publishAgentV2Update } from '../../../util/agentV2Updates';
import { logDebugError } from '../../../util/logs';
import { addActionHandler } from '../../index';
import { initAgentV2HostContext } from '../../initAgentV2HostContext';

addActionHandler('apiUpdate', (global, actions, update) => {
  if (update.type !== 'agentV2') return;
  publishAgentV2Update(update.update);
  if (update.update.kind === 'runStarted') {
    void initAgentV2HostContext().catch((err: unknown) => logDebugError('Agent V2 host context', err));
  }
});
