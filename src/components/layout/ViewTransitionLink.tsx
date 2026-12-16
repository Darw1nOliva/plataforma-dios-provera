'use client';

import type { MouseEvent, ReactNode } from 'react';
import Link, { type LinkProps } from 'next/link';
import { useRouter } from 'next/navigation';
import { flushSync } from 'react-dom';

type DocumentWithViewTransition = Document & {
  startViewTransition?: (updateCallback: () => void) => { finished: Promise<void> };
};

interface ViewTransitionLinkProps extends LinkProps {
  children: ReactNode;
  className?: string;
  title?: string;
  ariaLabel?: string;
}

export function navigateWithViewTransition(router: ReturnType<typeof useRouter>, href: string) {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    router.push(href);
    return;
  }

  const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const doc = document as DocumentWithViewTransition;

  if (prefersReduced || typeof doc.startViewTransition !== 'function') {
    router.push(href);
    return;
  }

  doc.startViewTransition(() => {
    flushSync(() => {
      router.push(href);
    });
  });
}

export function ViewTransitionLink({
  href,
  children,
  className,
  title,
  ariaLabel,
  ...rest
}: ViewTransitionLinkProps) {
  const router = useRouter();

  const handleClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (
      e.defaultPrevented ||
      e.button !== 0 ||
      e.metaKey ||
      e.ctrlKey ||
      e.shiftKey ||
      e.altKey
    ) {
      return;
    }

    const targetHref = typeof href === 'string' ? href : href.pathname ?? '/';
    if (!targetHref.startsWith('/') || targetHref.startsWith('//') || targetHref.startsWith('/#')) {
      return;
    }

    e.preventDefault();
    navigateWithViewTransition(router, targetHref);
  };

  return (
    <Link
      href={href}
      onClick={handleClick}
      className={className}
      title={title}
      aria-label={ariaLabel}
      {...rest}
    >
      {children}
    </Link>
  );
}