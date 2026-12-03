"use client";
import { useLinkStatus } from "next/link";
import { Loader2 } from "lucide-react";

export function NavigationFeedback() {
  const { pending } = useLinkStatus();
  return <span data-navigation-pending={pending} className="ml-auto h-3.5 w-3.5 shrink-0" role={pending ? "status" : undefined}>
    {pending && <>
      <Loader2 aria-hidden="true" className="h-3.5 w-3.5 motion-safe:animate-spin" />
      <span className="sr-only">Carregando página</span>
    </>}
  </span>;
}
