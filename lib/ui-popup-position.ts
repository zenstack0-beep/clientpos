type DesktopScreen = {
  availWidth: number;
  availHeight: number;
  availLeft?: number;
  availTop?: number;
};

export function centeredPopupFeatures(
  parent: { screenX: number; screenY: number; outerWidth: number; outerHeight: number; screen: DesktopScreen },
  size: { width: number; height: number }
) {
  const screen = parent.screen;
  const width = Math.max(1, Math.min(size.width, screen.availWidth > 0 ? screen.availWidth : size.width));
  const height = Math.max(1, Math.min(size.height, screen.availHeight > 0 ? screen.availHeight : size.height));
  const left = Math.round(parent.screenX + (parent.outerWidth - width) / 2);
  const top = Math.round(parent.screenY + (parent.outerHeight - height) / 2);
  // Chromium exposes the screen origin, including negative coordinates for a left-side display.
  // When unavailable let the browser fit the centered popup to its current display.
  const fit = (value: number, start: number | undefined, available: number, length: number) =>
    start === undefined || available <= 0 ? value : Math.min(Math.max(value, start), start + available - length);
  return [
    'popup', 'width=' + width, 'height=' + height,
    'left=' + fit(left, screen.availLeft, screen.availWidth, width),
    'top=' + fit(top, screen.availTop, screen.availHeight, height)
  ].join(',');
}
