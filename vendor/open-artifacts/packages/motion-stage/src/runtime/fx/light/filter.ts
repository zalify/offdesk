/** Two sliding windows. Each pass extends a constant border by repeating the outermost sample. */
export function softenField(field: Float32Array, width: number, height: number, radius: number) {
  const area = radius * 2 + 1;
  const temp = new Float32Array(field.length);
  function scan(src: Float32Array, dst: Float32Array, length: number, origin: number, step: number) {
    let value = src[origin] * radius;
    for (let n = 0; n <= radius; n++) value += src[origin + Math.min(length - 1, n) * step];
    for (let n = 0; n < length; n++) {
      dst[origin + n * step] = value / area;
      const first = origin + Math.max(0, n - radius) * step;
      const after = origin + Math.min(length - 1, n + radius + 1) * step;
      value += src[after] - src[first];
    }
  }
  for (let row = 0; row < field.length; row += width) scan(field, temp, width, row, 1);
  for (let col = 0; col < width; col++) scan(temp, field, height, col, width);
}
