import type { CSSProperties } from 'react';

type ThemeProperties = CSSProperties & Record<'--erp-accent' | '--teal' | '--workspace-primary' | '--workspace-on-fill', string>;

export function workspaceThemeStyle(input: string): ThemeProperties {
  const colour = /^#[0-9a-f]{6}$/i.test(input) ? input : '#0b8d80';
  const linear = (start: number) => {
    const value = Number.parseInt(colour.slice(start, start + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * linear(1) + 0.7152 * linear(3) + 0.0722 * linear(5);
  // Choose the higher contrast of black and white for the exact selected colour.
  const foreground = (luminance + 0.05) / 0.05 >= 1.05 / (luminance + 0.05) ? '#000' : '#fff';
  return { '--erp-accent': colour, '--teal': colour, '--workspace-primary': colour, '--workspace-on-fill': foreground };
}
