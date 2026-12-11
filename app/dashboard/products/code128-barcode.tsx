import { encodeCode128B, getCode128Pattern } from '@/lib/catalog/code128';
import styles from './barcode-labels.module.css';

export function Code128Barcode({ value }: { value: string }) {
  const patterns = encodeCode128B(value).map(symbol => getCode128Pattern(symbol)!);
  let cursor = 10;
  const bars: Array<{ x: number; width: number }> = [];
  for (const pattern of patterns) {
    for (let index = 0; index < pattern.length; index += 1) {
      const width = Number(pattern[index]);
      if (index % 2 === 0) bars.push({ x: cursor, width });
      cursor += width;
    }
  }
  const viewBoxWidth = cursor + 10;

  return <svg className={`${styles.barcode} barcode-svg`} viewBox={`0 0 ${viewBoxWidth} 40`} role="img" aria-label={`Code 128 barcode ${value}`} preserveAspectRatio="none">
    {bars.map((bar, index) => <rect key={index} x={bar.x} y="1" width={bar.width} height="38" fill="#111" shapeRendering="crispEdges"/>)}
  </svg>;
}
