import type { Metadata } from 'next';
import { Inter } from 'next/font/google';
import './globals.css';

const inter = Inter({ subsets: ['latin'], variable: '--font-inter' });

export const metadata: Metadata = {
  title: 'Alpha Genesis Lab | Personal & Enterprise AI OS',
  description: 'Entorno inteligente modular Alpha Desktop & Genesis Lab',
  icons: {
    icon: [{ url: '/alpha-logo.png', type: 'image/png' }],
    apple: '/alpha-logo.png',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es" className={inter.variable}>
      <body className="bg-[#05050a] text-[#f5f5f0] antialiased">
        {children}
      </body>
    </html>
  );
}
