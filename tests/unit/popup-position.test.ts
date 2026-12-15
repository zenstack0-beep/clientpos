import { describe, expect, it } from 'vitest';
import { centeredPopupFeatures } from '@/lib/ui-popup-position';

describe('workspace popup positioning', () => {
  it('centers a popup over the app window', () => {
    expect(centeredPopupFeatures({ screenX: 100, screenY: 50, outerWidth: 1200, outerHeight: 1000, screen: { availWidth: 1920, availHeight: 1080, availLeft: 0, availTop: 0 } }, { width: 760, height: 790 }))
      .toBe('popup,width=760,height=790,left=320,top=155');
  });

  it('keeps the popup on a left-side monitor with negative coordinates', () => {
    expect(centeredPopupFeatures({ screenX: -1300, screenY: 20, outerWidth: 1300, outerHeight: 750, screen: { availWidth: 1440, availHeight: 850, availLeft: -1440, availTop: 0 } }, { width: 760, height: 790 }))
      .toBe('popup,width=760,height=790,left=-1030,top=0');
  });

  it('fits a small screen without requiring nonstandard screen origin fields', () => {
    expect(centeredPopupFeatures({ screenX: 0, screenY: 0, outerWidth: 390, outerHeight: 700, screen: { availWidth: 390, availHeight: 700 } }, { width: 760, height: 790 }))
      .toBe('popup,width=390,height=700,left=0,top=0');
  });
});
