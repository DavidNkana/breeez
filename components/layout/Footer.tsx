import Link from 'next/link';
import Image from 'next/image';
import packageJson from '../../package.json';
import { brand } from '@/lib/brand';

const links = [
  ['About', '/about'], ['Contact', '/contact'], ['Privacy', '/legal/privacy'],
  ['Terms', '/legal/terms'], ['Returns', '/legal/returns'], ['Shipping', '/legal/shipping'],
] as const;

export function Footer() {
  return (
    <footer className="mt-16 border-t border-brand-800 bg-brand-900 md:mt-24">
      {/* The black strip carries the Evasale mark and our parent company's
          mark side by side. The Saf-AI artwork is designed for a light
          background, so it sits on a white badge — that keeps it legible on
          the black strip instead of disappearing into it. */}
      <div className="flex flex-wrap items-center justify-center gap-4 bg-black px-4 py-6 sm:gap-6">
        <Image
          src={brand.logo}
          alt={`${brand.name}`}
          width={brand.logoWidth}
          height={brand.logoHeight}
          loading="lazy"
          className="h-10 w-auto max-w-full"
        />
        <span aria-hidden className="hidden h-8 w-px bg-white/20 sm:block" />
        <span className="flex h-12 items-center rounded-md bg-white px-3">
          <Image
            src="/brand/safai-logo.jpg"
            alt="Saf-AI"
            width={1080}
            height={966}
            loading="lazy"
            className="h-9 w-auto max-w-full object-contain"
          />
        </span>
      </div>
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-center gap-x-5 gap-y-2 px-4 py-7 text-sm text-brand-700">
        {links.map(([label, href]) => <Link key={href} href={href} className="hover:text-accent-600 hover:underline">{label}</Link>)}
        <span className="text-brand-500">v{packageJson.version}</span>
      </div>
      <div className="border-t border-brand-200 px-4 py-4 text-center text-xs text-brand-500">
        <p>{brand.copyrightLine.replace('{year}', String(new Date().getFullYear()))}</p>
        <p className="mt-1">Made with love in South Africa by Saf-AI</p>
      </div>
    </footer>
  );
}
