// GLSL takes a float literal only with its point
export default function formatGlslFloat(value: number) {
  return Number.isInteger(value) ? value.toFixed(1) : String(value);
}
