import type { UniformShape } from './glsl.ts';

export function sendUniform(gl: WebGL2RenderingContext, u: { at: WebGLUniformLocation; shape: UniformShape }, n: number[]) {
  const at = u.at;
  if (u.shape.send === 'float') {
    const list = new Float32Array(n);
    if (u.shape.count === 1) gl.uniform1fv(at, list);
    else if (u.shape.count === 2) gl.uniform2fv(at, list);
    else if (u.shape.count === 3) gl.uniform3fv(at, list);
    else gl.uniform4fv(at, list);
  } else if (u.shape.send === 'int') {
    const list = new Int32Array(n);
    if (u.shape.count === 1) gl.uniform1iv(at, list);
    else if (u.shape.count === 2) gl.uniform2iv(at, list);
    else if (u.shape.count === 3) gl.uniform3iv(at, list);
    else gl.uniform4iv(at, list);
  } else if (u.shape.send === 'uint') {
    const list = new Uint32Array(n);
    if (u.shape.count === 1) gl.uniform1uiv(at, list);
    else if (u.shape.count === 2) gl.uniform2uiv(at, list);
    else if (u.shape.count === 3) gl.uniform3uiv(at, list);
    else gl.uniform4uiv(at, list);
  } else if (u.shape.send === 'matrix') {
    const list = new Float32Array(n);
    if (u.shape.count === 4) gl.uniformMatrix2fv(at, false, list);
    else if (u.shape.count === 9) gl.uniformMatrix3fv(at, false, list);
    else gl.uniformMatrix4fv(at, false, list);
  }
}
