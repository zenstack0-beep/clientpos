import type { Metadata, Viewport } from 'next';
import './globals.css';
import './application.css';
import './records.css';
import './barcode-print.css';
import './erp.css';
import './erp-custom.css';
import './workspace-functional.css';
import './workspace-template.css';
import './pos-main-layout.css';
import './responsive-ui.css';
import './workspace-standard.css';
import './centered-dialogs.css';
import { OfflineRegistration } from './offline-registration';

export const metadata: Metadata = {
  title: 'Blue Water Aquarium',
  description: 'Business management for Blue Water Aquarium',
  applicationName: 'Blue Water Aquarium',
  manifest: '/manifest.webmanifest',
  icons: { icon: '/api/settings/icon' }
};

export const viewport: Viewport = {
  themeColor: '#103b51',
  width: 'device-width',
  initialScale: 1
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body><OfflineRegistration />{children}</body></html>;
}