import { Code128Barcode } from './code128-barcode';
import styles from './barcode-labels.module.css';

export type BarcodeLabelProduct = { id: string; name: string; sku: string; barcode: string };

export function BarcodePrintSheet({ products, copies }: { products: BarcodeLabelProduct[]; copies: number }) {
  return <div className={`${styles.printRoot} bw-barcode-print-root`} aria-hidden="true">
    {products.flatMap(product => Array.from({ length: copies }, (_, index) => {
      const value = product.barcode || product.sku;
      return <article className={`${styles.label} bw-barcode-label`} key={`${product.id}-${index}`}>
        <strong className={styles.productName}>{product.name}</strong>
        <Code128Barcode value={value}/>
        <span className={styles.barcodeValue}>{value}</span>
      </article>;
    }))}
  </div>;
}
