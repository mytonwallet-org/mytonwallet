import type { AgentV2Transcription } from '../../../api/agentV2/types';

import { IS_AIR_APP, IS_EXTENSION, IS_TELEGRAM_APP } from '../../../config';
import { IS_ELECTRON } from '../../../util/windowEnvironment';

export type DictationFormat = AgentV2Transcription['format'];

// The first container this browser records goes; the agent reads all three
const RECORDER_FORMATS: readonly { mimeType: string; format: DictationFormat }[] = [
  { mimeType: 'audio/webm;codecs=opus', format: 'webm' },
  { mimeType: 'audio/mp4', format: 'm4a' },
  { mimeType: 'audio/ogg;codecs=opus', format: 'ogg_opus' },
];
// The extension popup cannot show the microphone prompt
const IS_DICTATION_PLATFORM = !IS_EXTENSION && !IS_AIR_APP && !IS_TELEGRAM_APP;

/** Where the microphone is allowed again: the desktop app asks the system, the web the browser */
export function getMicrophoneDeniedLangKey() {
  return IS_ELECTRON ? '$agent_dictation_microphone_denied_system' : '$agent_dictation_microphone_denied_browser';
}

export function getIsAgentDictationSupported() {
  return IS_DICTATION_PLATFORM
    && (!IS_ELECTRON || Boolean(window.electron?.requestMicrophoneAccess))
    && Boolean(getDictationRecorderFormat());
}

export function getDictationRecorderFormat() {
  if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) return undefined;
  return RECORDER_FORMATS.find(({ mimeType }) => MediaRecorder.isTypeSupported(mimeType));
}
