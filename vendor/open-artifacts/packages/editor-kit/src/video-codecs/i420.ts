/** RGB pictures to I420 planes, BT.709 limited range: what an H.264 encoder that takes only YUV wants. */

const KR = 0.2126;
const KB = 0.0722;
const KG = 1 - KR - KB;
/** Limited range: luma spans 16–235 and colour 16–240 of 0–255. */
const LUMA_SPAN = 219 / 255;
const CHROMA_SPAN = 224 / 255;

const LUMA = [KR * LUMA_SPAN, KG * LUMA_SPAN, KB * LUMA_SPAN] as const;
/** Blue difference: (B − Y) / (2 (1 − Kb)). */
const BLUE = [(-KR / (2 * (1 - KB))) * CHROMA_SPAN, (-KG / (2 * (1 - KB))) * CHROMA_SPAN, 0.5 * CHROMA_SPAN] as const;
/** Red difference: (R − Y) / (2 (1 − Kr)). */
const RED = [0.5 * CHROMA_SPAN, (-KG / (2 * (1 - KR))) * CHROMA_SPAN, (-KB / (2 * (1 - KR))) * CHROMA_SPAN] as const;

const clampByte = (value: number): number => (value < 0 ? 0 : value > 255 ? 255 : Math.round(value));

/**
 * Writes the RGBA picture (`width` × `height`, both even) into `planes` as I420: full-size luma, then the blue and red
 * difference planes at half size, each from the average of a 2 × 2 block.
 */
export function rgbaToI420(rgba: ArrayLike<number>, width: number, height: number, planes: Uint8Array): void {
  const lumaSize = width * height;
  const halfWidth = width / 2;
  const blueAt = lumaSize;
  const redAt = lumaSize + lumaSize / 4;
  for (let row = 0; row < height; row += 2) {
    for (let column = 0; column < width; column += 2) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (const [down, across] of [
        [0, 0],
        [0, 1],
        [1, 0],
        [1, 1],
      ] as const) {
        const pixel = (row + down) * width + column + across;
        const red = rgba[pixel * 4] ?? 0;
        const green = rgba[pixel * 4 + 1] ?? 0;
        const blue = rgba[pixel * 4 + 2] ?? 0;
        planes[pixel] = clampByte(16 + LUMA[0] * red + LUMA[1] * green + LUMA[2] * blue);
        r += red;
        g += green;
        b += blue;
      }
      const half = (row / 2) * halfWidth + column / 2;
      planes[blueAt + half] = clampByte(128 + (BLUE[0] * r + BLUE[1] * g + BLUE[2] * b) / 4);
      planes[redAt + half] = clampByte(128 + (RED[0] * r + RED[1] * g + RED[2] * b) / 4);
    }
  }
}
