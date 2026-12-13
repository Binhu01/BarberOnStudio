type LandingIconName = "clock" | "location" | "barber" | "man" | "review";

type LandingIconProps = { name: LandingIconName; className?: string; inheritColor?: boolean };

export function LandingIcon({ name, className = "size-4", inheritColor = false }: LandingIconProps) {
  const mask = `url('/images/landing-icons/${name}.png') center / contain no-repeat`;

  return (
    <span
      aria-hidden="true"
      className={`inline-block shrink-0 ${inheritColor ? "bg-current" : "bg-bo-blue-bright"} ${className}`}
      style={{ mask, WebkitMask: mask }}
    />
  );
}
