/**
 * The colors of the Standard card's video. Unlike the other cards, it changes color in place: after a pink first
 * second, each of seven colors holds for two seconds, the loop lasting 14 seconds, and the poster shows the pink one.
 * The discount notice's ring of light takes the color the card shows at the moment, read from the video's time.
 */
const LOOP_SECONDS = 14;
const FIRST_CHANGE_SECONDS = 1;
const PHASE_SECONDS = 2;

// In the order the video shows them from its first change on, pink last
const COLORS = [
  '#6A4BFF',
  '#B6EE4E',
  '#3EFE48',
  '#3D8BFF',
  '#EBBA2D',
  '#52EAD8',
  '#FD3E76',
];

/** The color the Standard card shows `videoSeconds` into its video, or on its poster at 0 */
export function getStandardCardColor(videoSeconds: number) {
  const time = ((videoSeconds - FIRST_CHANGE_SECONDS) % LOOP_SECONDS + LOOP_SECONDS) % LOOP_SECONDS;

  return COLORS[Math.floor(time / PHASE_SECONDS) % COLORS.length];
}
