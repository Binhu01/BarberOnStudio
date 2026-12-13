import Image from "next/image";

import Link from 'next/link';
import { getBarbershopBySlug, getPublicServices, getPublicBarbers } from "@/app/dashboard/bloqueios/public-booking-actions";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { addCalendarDays, businessDate } from "@/lib/business-date";
import { BookingForm } from "./_components/booking-form";

// This page is fully dynamic (depends on barbershop slug + DB data)

interface Props {
  params: Promise<{ slug: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const settings = await getBarbershopBySlug(slug);

  if (!settings) {
    return { title: "Agendamento não encontrado" };
  }

  return {
    title: `Agendar — ${settings.shop_name}`,
    description:
      settings.shop_description ??
      `Agende seu horário na ${settings.shop_name}. Rápido, fácil e sem cadastro.`,
    openGraph: {
      title: `Agendar — ${settings.shop_name}`,
      description:
        settings.shop_description ??
        `Agende seu horário na ${settings.shop_name}.`,
      images: settings.shop_logo_url ? [settings.shop_logo_url] : [],
    },
  };
}

export default async function PublicBookingPage({ params }: Props) {
  const { slug } = await params;
  const settings = await getBarbershopBySlug(slug);

  if (!settings || !settings.booking_enabled) {
    notFound();
  }

  // Always fetch barbers — the booking form needs at least one barber ID to query available slots,
  // even when barber selection UI is hidden from the customer
  const [services, barbers] = await Promise.all([
    getPublicServices(settings.organization_id),
    getPublicBarbers(settings.organization_id),
  ]);
  const now = new Date();
  const today = businessDate(now, settings.default_timezone);
  const firstAllowed = new Date(now.getTime() + settings.min_advance_hours * 3_600_000);

  return (
    <div className="min-h-screen bg-barber-dark">
      {/* Header */}
      <header className="border-b border-barber-border bg-barber-graphite px-6 py-5">
        <div className="mx-auto max-w-2xl text-center">
          {settings.shop_logo_url && (
            <Image unoptimized width={64} height={64}
              src={settings.shop_logo_url}
              alt={settings.shop_name}
              className="mx-auto mb-3 h-16 w-16 rounded-full object-cover"
            />
          )}
          <h1 className="font-display text-2xl font-bold text-barber-white">
            {settings.shop_name}
          </h1>
          {settings.shop_description && (
            <p className="mt-1 text-sm text-barber-muted">
              {settings.shop_description}
            </p>
          )}
          {settings.shop_address && (
            <p className="mt-1 text-xs text-barber-muted">
              📍 {settings.shop_address}
            </p>
          )}
        </div>
      </header>

      {/* Main */}
      <main className="mx-auto max-w-2xl px-4 py-8">
        <BookingForm
          orgId={settings.organization_id}
          services={services}
          barbers={barbers}
          allowBarberSelection={settings.allow_barber_selection}
          minDate={businessDate(firstAllowed, settings.default_timezone)}
          maxDate={addCalendarDays(today, settings.advance_booking_days)}
          timeZone={settings.default_timezone}
          primaryColor={settings.primary_color}
        />
      </main>

      {/* Footer */}
      <footer className="border-t border-barber-border px-6 py-6 text-center">
        <p className="text-xs text-barber-muted">
          Agendamento via Barber-On Studio ·{" "}
          <Link href="/" className="hover:text-barber-gold">
            Barber On Studio
          </Link>
        </p>
      </footer>
    </div>
  );
}
