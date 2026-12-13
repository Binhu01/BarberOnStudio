import { Metadata } from "next";
import Link from "next/link";
import Image from "next/image";
import { Suspense } from "react";
import { connection } from "next/server";
import { Scissors, Instagram, ChevronRight, Gem, CalendarDays } from "lucide-react";
import { LandingBookingWidget } from "./_components/landing-booking-widget";
import { BarberCardsSection } from "./_components/barber-cards-section";
import { LandingClubPlans } from "./_components/landing-club-plans";
import { MobileLandingNav } from "./_components/mobile-landing-nav";
import { HeroVideoCarousel } from "./_components/hero-video-carousel";
import { LandingIcon } from "./_components/landing-icon";
import { getLandingData } from "./actions";
import { formatBRL } from "@/lib/currency";
import { isLocalPublicPreview } from '@/lib/preview/public-catalog';

export const metadata: Metadata = {
  title: { absolute: "Barbearia em Maceió | Barber On Studio" },
  description:
    "Barber On Studio na Cidade Universitária, em Maceió. Veja os serviços de corte e barba, conheça os planos Club On e agende seu horário online.",
  alternates: { canonical: "/" },
  openGraph: {
    url: "/",
    title: "Barbearia em Maceió | Barber On Studio",
    description:
      "Agende seu horário online. Profissionais especializados, qualidade em cada detalhe e experiência única.",
    type: "website",
  },
};

async function LandingContent() {
  await connection();
  const data = await getLandingData();
  const hasClubPlans = data.clubPlans.length > 0;
  const navigation = [
    { label: "Início", href: "#inicio" },
    { label: "Barbeiros", href: "#barbeiros" },
    { label: "Agendar", href: "#agendar" },
    ...(hasClubPlans ? [{ label: "Club On", href: "#club-on" }] : []),
    { label: "Produtos", href: "#produtos" },
    { label: "Horários", href: "#horarios" },
    { label: "Localização", href: "#localizacao" },
    { label: "Instagram", href: "#instagram" },
  ];
  const bookableServices = data.services.filter(service => !data.clubPlans.some(plan => {
    const name = service.name.trim().toLowerCase();
    const clubName = plan.name.toLowerCase();
    return name === clubName || name.startsWith(`${clubName} `);
  }));

  return (
    <div className="min-h-screen bg-bo-black text-bo-white font-sans selection:bg-bo-blue/30">
      {/* ================================================================== */}
      {/* HEADER */}
      {/* ================================================================== */}
      <header className="fixed top-0 left-0 right-0 z-50 border-b border-bo-border/50 bg-bo-black/80 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-6 py-4">
          <Link href="/" className="flex items-center gap-3 group">
            <Image
              src="/images/logo-barberon.png"
              alt="Barber On Studio"
              width={120}
              height={36}
              className="h-9 w-auto transition-opacity group-hover:opacity-90"
            />
          </Link>

          <nav aria-label="Menu principal" className="hidden items-center gap-4 lg:flex xl:gap-7">
            {navigation.map((item) => (
              <a
                key={item.label}
                href={item.href}
                className="text-sm font-medium text-bo-gray transition-colors hover:text-bo-blue-bright"
              >
                {item.label}
              </a>
            ))}
          </nav>

          <div className="hidden lg:block">
            <a
              href="#agendar"
              className="inline-flex items-center gap-2 rounded-full bg-bo-blue px-6 py-2.5 text-sm font-semibold text-white transition-all hover:bg-bo-blue-bright hover:shadow-[0_0_20px_rgba(8,102,232,0.3)]"
            >
              Agendar Agora
              <ChevronRight className="h-4 w-4" />
            </a>
          </div>

          <MobileLandingNav links={navigation} />
        </div>
      </header>

      {/* ================================================================== */}
      {/* HERO SECTION */}
      {/* ================================================================== */}
      <section
        id="inicio"
        className="relative flex items-center overflow-hidden pt-24 pb-8 lg:min-h-svh lg:pb-7"
      >
        {/* Background gradient effects */}
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,_rgba(8,102,232,0.15)_0%,_transparent_60%)]" />
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_bottom_left,_rgba(22,132,255,0.08)_0%,_transparent_50%)]" />

        <div className="relative mx-auto grid w-full max-w-7xl grid-cols-1 gap-7 px-4 sm:px-6 lg:grid-cols-[minmax(0,1fr)_clamp(17rem,45svh,28rem)] lg:gap-12 lg:px-8 xl:gap-16 xl:px-10">
          {/* Left content */}
          <div className="flex flex-col justify-center space-y-6 lg:space-y-8">
            <h1 className="font-display text-[clamp(1.8rem,8.6vw,3.125rem)] font-bold italic leading-tight tracking-tight sm:text-5xl lg:text-[clamp(2.65rem,4.15vw,4rem)]">
              ESTILO,{" "}
              <span className="text-bo-blue-bright">CONFIANÇA</span>
              <br />E ATITUDE EM UM
              <br />
              SÓ LUGAR.
            </h1>

            <p className="max-w-lg text-lg leading-relaxed text-bo-gray">
              Na Barber On Studio, cuidamos do seu visual com excelência, em um
              ambiente moderno e feito para você se sentir bem.
            </p>

            <div className="flex flex-wrap items-center gap-3">
              <a
                href="#barbeiros"
                className="inline-flex min-h-11 items-center gap-2 rounded-full bg-bo-blue px-4 py-3 text-sm font-semibold text-white transition-all hover:bg-bo-blue-bright hover:shadow-[0_0_30px_rgba(8,102,232,0.4)] sm:gap-3 sm:px-8 sm:py-4 sm:text-base"
              >
                Agendar horário
                <ChevronRight className="size-4 sm:size-5" aria-hidden />
              </a>
              {hasClubPlans && <a href="#club-on" className="inline-flex min-h-11 items-center rounded-full border border-bo-border px-4 py-3 text-sm font-semibold text-bo-white hover:border-bo-blue-bright sm:px-6 sm:py-3.5">Ver planos Club On</a>}
            </div>

            {/* Differentials */}
            <div className="hidden flex-wrap gap-8 pt-4 lg:flex">
              {[
                { icon: <Gem className="mt-1 size-5 text-bo-blue-bright" aria-hidden />, label: "Qualidade", sub: "em cada detalhe" },
                { icon: <LandingIcon name="man" className="mt-1 size-5" />, label: "Profissionais", sub: "especializados" },
                { icon: <LandingIcon name="review" className="mt-1 size-5" />, label: "Experiência", sub: "única" },
              ].map((diff) => (
                <div key={diff.label} className="flex items-start gap-3">
                  {diff.icon}
                  <div>
                    <p className="text-sm font-semibold text-bo-white">
                      {diff.label}
                    </p>
                    <p className="text-xs text-bo-gray">{diff.sub}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Right - Video showcase */}
          <div className="min-w-0 self-center">
            <HeroVideoCarousel />
          </div>
        </div>
      </section>

      {/* ================================================================== */}
      {/* TAB NAVIGATION BAR */}
      {/* ================================================================== */}
      <div className="border-y border-bo-border/50 bg-bo-graphite/50 backdrop-blur-sm">
        <nav aria-label="Atalhos da página" className="mx-auto flex max-w-7xl flex-wrap items-center justify-center gap-2 px-4 py-4 sm:px-6">
          {[
            { label: "Barbeiros", icon: <Scissors className="size-4" aria-hidden />, href: "#barbeiros" },
            { label: "Agendar", icon: <CalendarDays className="size-4" aria-hidden />, href: "#agendar" },
            { label: "Horários", icon: <LandingIcon name="clock" inheritColor />, href: "#horarios" },
            ...(hasClubPlans ? [{ label: "Club On", icon: <Gem className="size-4" aria-hidden />, href: "#club-on" }] : []),
            { label: "Localização", icon: <LandingIcon name="location" inheritColor />, href: "#localizacao" },
            { label: "Instagram", icon: <Instagram className="size-4" aria-hidden />, href: "#instagram" },
            { label: "Produtos e Serviços", icon: <LandingIcon name="barber" inheritColor />, href: "#produtos" },
          ].map((tab) => (
            <a
              key={tab.label}
              href={tab.href}
              className="flex min-h-11 items-center gap-2 rounded-full border border-bo-border bg-bo-card px-3.5 py-2.5 text-sm font-medium text-bo-silver transition-colors hover:border-bo-silver/35 hover:bg-bo-silver/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-bo-silver sm:px-5"
            >
              {tab.icon}
              {tab.label}
            </a>
          ))}
        </nav>
      </div>

      {/* ================================================================== */}
      {/* PROFISSIONAIS E SERVIÇOS SECTION */}
      {/* ================================================================== */}
      <section id="barbeiros" className="scroll-mt-20 py-24">
        <div className="mx-auto max-w-7xl px-6">
          <div className="mb-12 space-y-4">
            <h2 className="font-display text-4xl font-bold">
              Nossos
              <br />
              <span className="text-bo-blue-bright">Profissionais e Serviços</span>
            </h2>
            <div className="h-1 w-12 bg-bo-blue" />
            <p className="text-sm leading-relaxed text-bo-gray">
              Escolha um serviço e agende diretamente com o profissional de sua preferência.
            </p>
          </div>

          <BarberCardsSection barbers={data.barbers} services={bookableServices} preview={isLocalPublicPreview()} />
        </div>
      </section>

      {/* ================================================================== */}
      {/* AGENDAMENTO SECTION — Modal de agendamento ao clicar no serviço */}
      {/* ================================================================== */}
      <section id="agendar" className="scroll-mt-20 border-y border-bo-border/50 bg-bo-graphite/30 py-24">
        <div className="mx-auto max-w-7xl px-6">
          <div className="mb-10 space-y-3">
            <h2 className="font-display text-4xl font-bold">
              Agende seu
              <br />
              <span className="text-bo-blue-bright">Horário</span>
            </h2>
            <div className="h-1 w-12 bg-bo-blue" />
            <p className="text-sm leading-relaxed text-bo-gray">
              Clique em um serviço abaixo para iniciar o agendamento.
            </p>
          </div>
          <LandingBookingWidget
            services={bookableServices}
            barbers={data.barbers}
            settings={data.settings}
          />
        </div>
      </section>

      {hasClubPlans && <LandingClubPlans plans={data.clubPlans} />}

      {/* ================================================================== */}
      {/* PRODUTOS E SERVIÇOS SECTION */}
      {/* ================================================================== */}
      <section id="produtos" className="scroll-mt-20 py-24">
        <div className="mx-auto max-w-7xl px-6">
          <div className="grid grid-cols-1 gap-12 lg:grid-cols-4">
            {/* Section header */}
            <div className="space-y-4">
              <h2 className="font-display text-4xl font-bold">
                Nossos
                <br />
                <span className="text-bo-blue-bright">Produtos e</span>
                <br />
                <span className="text-bo-blue-bright">Serviços</span>
              </h2>
              <div className="h-1 w-12 bg-bo-blue" />
              <p className="text-sm leading-relaxed text-bo-gray">
                Tudo o que você precisa para um visual impecável.
              </p>
            </div>

            {/* Products & Services grid */}
            <div className="lg:col-span-3">
              <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
                {/* Services */}
                {bookableServices.map((service) => {
                  const svcName = service.name.toLowerCase();
                  let categoryImage = "/images/services/corte.svg";
                  if (svcName.includes("club on") || svcName.includes("club")) categoryImage = "/images/services/clubes.svg";
                  else if (svcName.includes("reflexo") || svcName.includes("alisamento") || svcName.includes("progressiva")) categoryImage = "/images/services/quimica.svg";
                  else if (svcName.includes("barba") && (svcName.includes("corte") || svcName.includes("cabelo"))) {
                    if (svcName.includes("alisamento") || svcName.includes("progressiva") || svcName.includes("pigmentacao")) categoryImage = "/images/services/combos.svg";
                    else categoryImage = "/images/services/corte-barba.svg";
                  } else if (svcName.includes("hidratacao") || svcName.includes("limpeza") || svcName.includes("pigmentacao") || svcName.includes("sobrancelha")) categoryImage = "/images/services/tratamentos.svg";
                  else if (svcName.includes("+") && svcName.split("+").length >= 3) categoryImage = "/images/services/combos.svg";

                  return (
                  <div
                    key={service.id}
                    className="group overflow-hidden rounded-2xl border border-bo-border bg-bo-card transition-all hover:border-bo-blue/50"
                  >
                    <div className="aspect-square bg-bo-graphite">
                      <Image unoptimized width={400} height={400}
                        src={categoryImage}
                        alt={service.name}
                        className="h-full w-full object-cover opacity-80 transition-opacity group-hover:opacity-100"
                      />
                    </div>
                    <div className="p-4 text-center">
                      <h3 className="text-sm font-bold uppercase tracking-wide text-bo-white">
                        {service.name}
                      </h3>
                      <p className="mt-1 text-lg font-bold text-bo-blue-bright">
                        {formatBRL(service.price)}
                      </p>
                    </div>
                  </div>
                  );
                })}

                {/* Products placeholder */}
                {data.products.map((product: { id: string; name: string; description: string | null; price: number; image_url: string | null }) => (
                  <div
                    key={product.id}
                    className="group overflow-hidden rounded-2xl border border-bo-border bg-bo-card transition-all hover:border-bo-blue/50"
                  >
                    <div className="aspect-square bg-bo-graphite">
                      {product.image_url ? (
                        <Image unoptimized width={400} height={400}
                          src={product.image_url}
                          alt={product.name}
                          className="h-full w-full object-cover opacity-80 transition-opacity group-hover:opacity-100"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center">
                          <LandingIcon name="barber" className="size-12" />
                        </div>
                      )}
                    </div>
                    <div className="p-4 text-center">
                      <h3 className="text-sm font-bold uppercase tracking-wide text-bo-white">
                        {product.name}
                      </h3>
                      <p className="mt-1 text-lg font-bold text-bo-blue-bright">
                        {formatBRL(product.price)}
                      </p>
                    </div>
                  </div>
                ))}

                {bookableServices.length === 0 && data.products.length === 0 && (
                  <div className="col-span-full flex h-40 items-center justify-center rounded-2xl border border-dashed border-bo-border bg-bo-card/50">
                    <p className="text-bo-gray">
                      Catálogo sendo configurado pelo administrador.
                    </p>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ================================================================== */}
      {/* LOCALIZAÇÃO + INSTAGRAM SECTION */}
      {/* ================================================================== */}
      <section id="localizacao" className="scroll-mt-20 border-t border-bo-border/50 bg-bo-graphite/30 py-24">
        <div className="mx-auto max-w-7xl px-6">
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
            {/* Location */}
            <div className="space-y-6">
              <div className="flex items-start gap-4">
                <LandingIcon name="location" className="mt-1 size-8" />
                <div>
                  <h2 className="font-display text-3xl font-bold text-bo-white">
                    Nossa Localização
                  </h2>
                  <p className="mt-2 text-bo-gray">
                    R. Celina Sacramento Silva, 429,
                    <br />
                    Cidade Universitária,
                    <br />
                    Maceió - AL, 57073-200
                  </p>
                </div>
              </div>

              <a
                href="https://www.google.com/maps/search/?api=1&query=Rua+Celina+Sacramento+Silva+429+Cidade+Universitaria+Maceio+AL"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 rounded-lg border border-bo-border bg-bo-card px-6 py-3 text-sm font-medium text-bo-white transition-all hover:border-bo-blue/50 hover:bg-bo-graphite"
              >
                Ver no Google Maps
                <ChevronRight className="h-4 w-4" />
              </a>

              <section id="horarios" aria-labelledby="horarios-titulo" className="scroll-mt-20 rounded-2xl border border-bo-border bg-bo-card p-5 sm:p-6">
                <h3 id="horarios-titulo" className="flex items-center gap-2 font-display text-xl font-semibold text-bo-white">
                  <LandingIcon name="clock" className="size-5" /> Horário de atendimento
                </h3>
                <dl className="mt-4 space-y-2 text-sm text-bo-gray">
                  <div className="flex flex-wrap justify-between gap-x-4"><dt>Segunda a quinta</dt><dd className="font-medium text-bo-white">9h às 19h</dd></div>
                  <div className="flex flex-wrap justify-between gap-x-4"><dt>Sexta e sábado</dt><dd className="font-medium text-bo-white">9h às 20h</dd></div>
                  <div className="flex flex-wrap justify-between gap-x-4"><dt>Domingo</dt><dd className="font-medium text-bo-white">Fechado</dd></div>
                </dl>
                <p className="mt-4 border-t border-bo-border pt-3 text-sm text-bo-gray">Almoço às terças e quartas, das 12h às 13h.</p>
              </section>

              {/* Embedded map */}
              <div className="overflow-hidden rounded-2xl border border-bo-border">
                <iframe
                  src="https://maps.google.com/maps?q=Rua+Celina+Sacramento+Silva%2C+429%2C+Cidade+Universit%C3%A1ria%2C+Macei%C3%B3+-+AL&t=&z=17&ie=UTF8&iwloc=&output=embed"
                  width="100%"
                  height="300"
                  style={{ border: 0 }}
                  allowFullScreen
                  loading="lazy"
                  referrerPolicy="no-referrer-when-downgrade"
                  title="Localização Barber On Studio"
                  className="invert-[0.85] hue-rotate-180 brightness-90 contrast-110"
                />
              </div>
            </div>

            {/* Instagram */}
            <div
              id="instagram"
              className="flex scroll-mt-20 flex-col justify-center rounded-3xl border border-bo-border bg-bo-card p-8 lg:p-12"
            >
              <div className="mb-6 flex h-14 w-14 items-center justify-center rounded-2xl bg-bo-blue/10">
                <Instagram className="h-7 w-7 text-bo-blue-bright" />
              </div>

              <h2 className="font-display text-3xl font-bold text-bo-white">
                Siga-nos no Instagram
              </h2>
              <p className="mt-3 text-bo-gray">
                Acompanhe nosso trabalho, novidades e inspirações.
              </p>

              <a
                href="https://instagram.com/barberonstudio"
                target="_blank"
                rel="noopener noreferrer"
                className="mt-6 inline-flex w-fit items-center gap-2 rounded-full border border-bo-border bg-bo-graphite px-6 py-3 text-sm font-medium text-bo-white transition-all hover:border-bo-blue/50 hover:bg-bo-blue/10"
              >
                <Instagram className="h-4 w-4 text-bo-blue-bright" />
                @barberonstudio
              </a>

              {/* QR Code */}
              <div className="mt-8 flex justify-end">
                <div className="h-32 w-32 overflow-hidden rounded-xl border border-bo-border bg-bo-white p-2">
                  <Image
                    src="/images/qrcode-instagram.png"
                    alt="QR Code Instagram @barberonstudio"
                    width={128}
                    height={128}
                    className="h-full w-full rounded-lg object-contain"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ================================================================== */}
      {/* FOOTER */}
      {/* ================================================================== */}
      {isLocalPublicPreview() && (
        <div role="status" className="fixed bottom-4 right-4 z-40 rounded-full border border-bo-border bg-bo-black/95 px-4 py-2 text-xs text-bo-silver shadow-lg">
          Prévia local · reservas desativadas
        </div>
      )}
      <footer className="border-t border-bo-border/50 bg-bo-black py-12">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-6 px-6 md:flex-row">
          <div className="flex items-center gap-3">
            <Image
              src="/images/logo-barberon.png"
              alt="Barber On Studio"
              width={100}
              height={30}
              className="h-8 w-auto opacity-80"
            />
          </div>

          <p className="text-sm text-bo-gray">
            Barber On Studio • Estilo, confiança e atitude.
          </p>

          <div className="flex items-center gap-4">
            <a
              href="https://instagram.com/barberonstudio"
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-full border border-bo-border p-2 text-bo-gray transition-all hover:border-bo-blue/50 hover:text-bo-white"
            >
              <Instagram className="h-4 w-4" />
            </a>
          </div>

          <p className="text-xs text-bo-gray/60">
            © {new Date().getFullYear()} Barber On Studio. Todos os direitos reservados.
          </p>
        </div>
      </footer>
    </div>
  );
}

export default function HomePage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-bo-black text-bo-white font-sans flex items-center justify-center">
          <p className="text-bo-gray">Carregando...</p>
        </div>
      }
    >
      <LandingContent />
    </Suspense>
  );
}
