"use client";

import { useRef } from "react";
import { Menu } from "lucide-react";

export function MobileLandingNav({ links }: { links: { label: string; href: string }[] }) {
  const details = useRef<HTMLDetailsElement>(null);
  const summary = useRef<HTMLElement>(null);

  function close() {
    if (details.current) details.current.open = false;
  }

  return (
    <details
      ref={details}
      className="relative lg:hidden"
      onKeyDown={event => {
        if (event.key === "Escape" && details.current?.open) {
          close();
          summary.current?.focus();
        }
      }}
    >
      <summary ref={summary} className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-lg px-3 text-sm font-semibold text-bo-white hover:bg-bo-graphite focus-visible:outline-2 focus-visible:outline-bo-blue-bright [&::-webkit-details-marker]:hidden">
        <Menu className="size-5" aria-hidden /> Menu
      </summary>
      <nav aria-label="Menu principal" className="absolute top-full right-0 mt-2 max-h-[calc(100dvh-6rem)] w-56 overflow-y-auto rounded-xl border border-bo-border bg-bo-card p-2 shadow-xl">
        {links.map(link => (
          <a key={link.href} href={link.href} onClick={close} className="flex min-h-11 items-center rounded-lg px-3 text-sm font-medium text-bo-white hover:bg-bo-graphite focus-visible:outline-2 focus-visible:outline-bo-blue-bright">
            {link.label}
          </a>
        ))}
      </nav>
    </details>
  );
}
