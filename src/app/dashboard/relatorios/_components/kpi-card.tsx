import { TrendingUp, TrendingDown } from "lucide-react";

interface KPICardProps {
  label: string;
  value: string | number;
  change?: number | null;
  changeLabel?: string;
  icon?: React.ReactNode;
  accentColor?: string;
  subtitle?: string;
}

export function KPICard({
  label,
  value,
  change,
  changeLabel,
  icon,
  accentColor = "bg-barber-blue/10 text-barber-blue",
  subtitle,
}: KPICardProps) {
  const hasChange = change !== undefined && change !== null;
  const isPositive = (change ?? 0) >= 0;

  return (
    <div className="rounded-xl border border-barber-border bg-barber-graphite p-5 shadow-sm">
      <div className="flex items-center gap-3">
        {icon && (
          <div
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${accentColor}`}
          >
            {icon}
          </div>
        )}
        <div className="min-w-0">
          <p className="text-xs font-medium text-barber-muted">{label}</p>
          <p className="truncate text-xl font-bold text-barber-white">{value}</p>
        </div>
      </div>

      {(hasChange || subtitle) && (
        <div className="mt-3 flex items-center gap-3 text-xs">
          {subtitle && (
            <span className="text-barber-muted">{subtitle}</span>
          )}
          {hasChange && (
            <span
              className={`flex items-center gap-0.5 ${
                isPositive ? "text-barber-success" : "text-barber-error"
              }`}
            >
              {isPositive ? (
                <TrendingUp className="h-3 w-3" />
              ) : (
                <TrendingDown className="h-3 w-3" />
              )}
              {isPositive ? "+" : ""}
              {change.toFixed(1)}%
              {changeLabel && (
                <span className="ml-1 text-barber-muted">
                  vs {changeLabel}
                </span>
              )}
            </span>
          )}
        </div>
      )}
    </div>
  );
}