import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Blue Water Aquarium Business System',
    short_name: 'Blue Water',
    description: 'Offline-first business management for Blue Water Aquarium',
    start_url: '/',
    display: 'standalone',
    background_color: '#f4f8f8',
    theme_color: '#103b51',
    orientation: 'any',
    icons: [{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'maskable' }]
  };
}
