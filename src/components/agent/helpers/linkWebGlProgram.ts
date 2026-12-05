/**
 * Compiles and links a WebGL program, binding its attributes first with `bindAttributes`. The shaders are deleted
 * once linked, and whatever was created is deleted when a shader does not compile or the program does not link.
 */
export default function linkWebGlProgram(
  gl: WebGLRenderingContextBase,
  vertexSource: string,
  fragmentSource: string,
  bindAttributes?: (program: WebGLProgram) => void,
) {
  const vertexShader = compileShader(gl, gl.VERTEX_SHADER, vertexSource);
  const fragmentShader = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSource);
  const program = vertexShader && fragmentShader ? gl.createProgram() : undefined;
  if (!vertexShader || !fragmentShader || !program) {
    if (vertexShader) gl.deleteShader(vertexShader);
    if (fragmentShader) gl.deleteShader(fragmentShader);
    return undefined;
  }

  gl.attachShader(program, vertexShader);
  gl.attachShader(program, fragmentShader);
  bindAttributes?.(program);
  gl.linkProgram(program);
  gl.deleteShader(vertexShader);
  gl.deleteShader(fragmentShader);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return undefined;
  }

  return program;
}

function compileShader(gl: WebGLRenderingContextBase, type: number, source: string) {
  const shader = gl.createShader(type);
  if (!shader) return undefined;

  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return undefined;
  }

  return shader;
}
