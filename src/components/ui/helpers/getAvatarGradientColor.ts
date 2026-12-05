const gradients: [string, string][] = [
  ['#72D5FD', '#2A9EF1'],
  ['#FF885E', '#FF516A'],
  ['#A0DE7E', '#54CB68'],
  ['#FFCD6A', '#FFA85C'],
  ['#82B1FF', '#665FFF'],
  ['#53EDD6', '#28C9B7'],
  ['#E0A2F3', '#D669ED'],
];

// Telegram's name colors, one for each avatar gradient above, in the same order. A name in a bubble takes the color of
// its avatar.
const NAME_COLORS = ['#368AD1', '#CC5049', '#40A920', '#D67722', '#955CDB', '#309EBA', '#C7508B'];

/** The agent's name in a bubble, always in the avatars' blue, which the people in its chats never take */
export const AGENT_NAME_COLOR = NAME_COLORS[0];
// The other gradients in the order of the native apps' palette, so that a name takes the same one on every platform
const AGENT_CHAT_PERSON_GRADIENT_INDEXES = [1, 3, 2, 5, 4, 6];

export function getAvatarGradientColors(accountId: string): [string, string] {
  const hash = accountId.split('').reduce((acc, char) => {
    return char.charCodeAt(0) + ((acc << 5) - acc);
  }, 0);

  return gradients[Math.abs(hash) % gradients.length];
}

/** The gradient of a person in the agent's chats, as a support operator, by the sum of the name's code points */
export function getAgentChatPersonGradientColors(name: string) {
  return gradients[getAgentChatPersonGradientIndex(name)];
}

/** The name of a person in the agent's chats in a bubble, in the color of their avatar */
export function getAgentChatPersonNameColor(name: string) {
  return NAME_COLORS[getAgentChatPersonGradientIndex(name)];
}

function getAgentChatPersonGradientIndex(name: string) {
  const sum = Array.from(name).reduce((total, char) => total + char.codePointAt(0)!, 0);

  return AGENT_CHAT_PERSON_GRADIENT_INDEXES[sum % AGENT_CHAT_PERSON_GRADIENT_INDEXES.length];
}
