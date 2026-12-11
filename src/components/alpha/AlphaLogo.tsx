/* eslint-disable @next/next/no-img-element */
'use client';

interface AlphaLogoProps {
  sizeClass?: string;
  className?: string;
  alt?: string;
}

/**
 * Emblema oficial de Alpha (Obsidian & Primordial Seed).
 */
export function AlphaLogo({
  sizeClass = 'w-16 h-16',
  className = '',
  alt = 'Alpha Logo'
}: AlphaLogoProps) {
  return (
    <img
      src="/alpha-logo.png"
      alt={alt}
      draggable={false}
      className={`${sizeClass} rounded-full object-cover select-none ${className}`.trim()}
    />
  );
}
