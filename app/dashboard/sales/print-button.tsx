'use client';

export function PrintButton() { return <button type="button" className="outline-button print-button" onClick={() => window.print()}>Print invoice</button>; }
