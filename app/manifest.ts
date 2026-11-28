import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Every Dock · Citi Bike',
    short_name: 'Every Dock',
    description: "Track every Citi Bike dock you've visited and plan routes to the rest.",
    start_url: '/',
    display: 'standalone',
    background_color: '#0b3d91',
    theme_color: '#0b3d91',
    icons: [
      { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' },
      { src: '/apple-icon.png', sizes: '180x180', type: 'image/png' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    ],
  };
}
