import { getLatestAgentV2RuntimeGeneration, subscribeToAgentV2RuntimeReady } from '../../../util/agentV2Updates';
import { callApi } from '../../../api';

/**
 * Reads whether the user allowed the Agent, and again once the SDK is ready: before that the question has no answer.
 * `onReadFailed` hears each read that ends without an answer once the SDK is ready.
 */
export default function subscribeToAgentV2Consent(
  onConsent: (isAccepted: boolean) => void,
  onReadFailed?: NoneToVoidFunction,
) {
  let isCurrent = true;
  const checkConsent = () => {
    void callApi('getAgentV2Consent').then((isAccepted) => {
      if (!isCurrent) return;
      if (typeof isAccepted !== 'boolean') {
        if (getLatestAgentV2RuntimeGeneration() !== undefined) onReadFailed?.();
        return;
      }
      onConsent(isAccepted);
    });
  };
  const unsubscribe = subscribeToAgentV2RuntimeReady(checkConsent);
  checkConsent();

  return () => {
    isCurrent = false;
    unsubscribe();
  };
}
