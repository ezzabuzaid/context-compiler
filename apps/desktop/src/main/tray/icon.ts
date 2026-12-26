import { type NativeImage, nativeImage } from 'electron';

// The icon's height in the menu bar, in points.
const height = 16;

// A template image: macOS draws it in the color that the menu bar needs, and
// keeps its opacity, from 0 to 1.
export function icon(opacity: number): NativeImage {
  const symbol = nativeImage.createFromNamedImage('cylinder.split.1x2', {
    pointSize: 13,
  });
  // Electron gives the pixels of the symbol as if each were a point, which is
  // twice too large on a Retina display.
  const pixels = symbol.getSize();
  const image = nativeImage.createFromBitmap(
    Buffer.from(symbol.toBitmap().map((byte) => byte * opacity)),
    { ...pixels, scaleFactor: pixels.height / height },
  );
  image.setTemplateImage(true);
  return image;
}
