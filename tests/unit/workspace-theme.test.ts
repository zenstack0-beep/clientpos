import { describe, expect, it } from 'vitest';
import { workspaceThemeStyle } from '@/lib/settings/workspace-theme';

describe('workspace theme', () => {
  it.each([
    ['#f8e02a', '#000'], ['#144487', '#fff'], ['#000000', '#fff'], ['#ffffff', '#000'],
    ['#777777', '#000'], ['#ff0000', '#000']
  ])('keeps the chosen %s on branded surfaces with readable %s labels', (colour, foreground) => {
    const style = workspaceThemeStyle(colour);
    expect(style['--workspace-primary']).toBe(colour);
    expect(style['--erp-accent']).toBe(colour);
    expect(style['--workspace-on-fill']).toBe(foreground);
  });

  it('falls back safely for an invalid colour', () => {
    expect(workspaceThemeStyle('blue; opacity: 0')['--workspace-primary']).toBe('#0b8d80');
  });
});
