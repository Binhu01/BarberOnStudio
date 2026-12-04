import Image from "next/image";
// This page uses dynamic server data

import { requireAdminClient } from "@/lib/supabase/admin";
import { getUserIdFromHeader } from "@/lib/auth-user";
import { getOrgFromHeader } from "@/lib/organizations";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { User, Mail, Shield, LogOut } from "lucide-react";

export default async function PerfilPage() {
  await connection();
  let userId: string;
  try {
    userId = await getUserIdFromHeader();
  } catch {
    redirect("/login");
  }

  const supabase = requireAdminClient();
  const activeData = await getOrgFromHeader();

  // Get profile data
  const { data: profile } = await supabase
    .from("profiles")
    .select("full_name, email, avatar_url")
    .eq("id", userId)
    .single();

  const roleName: Record<string, string> = {
    OWNER: "Proprietário",
    ADMIN: "Administrador",
    MANAGER: "Gestor",
    EMPLOYEE: "Colaborador",
  };

  return (
    <div className="mx-auto max-w-2xl space-y-8">
      <div>
        <h1 className="font-display text-2xl font-bold text-barber-white">
          Meu Perfil
        </h1>
        <p className="mt-1 text-barber-muted">
          Informações da sua conta na plataforma Barber-On.
        </p>
      </div>

      {/* Profile Card */}
      <div className="rounded-xl border border-barber-border bg-barber-graphite p-8 shadow-sm">
        <div className="flex items-center gap-6">
          <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-full bg-barber-gold/10 text-barber-gold">
            {profile?.avatar_url ? (
              <Image unoptimized width={80} height={80}
                src={profile.avatar_url}
                alt="Avatar"
                className="h-20 w-20 rounded-full object-cover"
              />
            ) : (
              <span className="font-display text-2xl font-bold">
                {(profile?.full_name ?? profile?.email ?? "U")?.charAt(0).toUpperCase()}
              </span>
            )}
          </div>
          <div className="space-y-1">
            <h2 className="font-display text-xl font-semibold text-barber-white">
              {profile?.full_name || "Usuário"}
            </h2>
            <p className="text-sm text-barber-muted">{profile?.email ?? ""}</p>
            {activeData && (
              <span className="inline-flex items-center gap-1 rounded-full bg-barber-gold/10 px-2.5 py-0.5 text-xs font-medium text-barber-gold">
                <Shield className="h-3 w-3" />
                {roleName[activeData.org.membership.role] ??
                  activeData.org.membership.role}
              </span>
            )}
          </div>
        </div>

        <div className="mt-8 space-y-4 border-t border-barber-border pt-6">
          <div className="flex items-center gap-3">
            <User className="h-4 w-4 text-barber-muted" />
            <div>
              <p className="text-xs text-barber-muted">Nome</p>
              <p className="text-sm font-medium text-barber-light">
                {profile?.full_name || "—"}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <Mail className="h-4 w-4 text-barber-muted" />
            <div>
              <p className="text-xs text-barber-muted">E-mail</p>
              <p className="text-sm font-medium text-barber-light">
                {profile?.email ?? ""}
              </p>
            </div>
          </div>
          {activeData && (
            <div className="flex items-center gap-3">
              <Shield className="h-4 w-4 text-barber-muted" />
              <div>
                <p className="text-xs text-barber-muted">
                  Organização ativa
                </p>
                <p className="text-sm font-medium text-barber-light">
                  {activeData.org.name}
                </p>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Session Info */}
      <div className="rounded-xl border border-barber-border bg-barber-graphite p-6 shadow-sm">
        <h3 className="font-display text-sm font-semibold text-barber-white">
          Sessão
        </h3>
        <p className="mt-2 text-sm text-barber-muted">
          Sua sessão está ativa e segura. O logout encerrará o acesso em todos
          os dispositivos deste navegador.
        </p>
        <form action="/api/auth/signout" method="POST" className="mt-4">
          <button
            type="submit"
            className="inline-flex items-center gap-2 rounded-lg border border-barber-border px-4 py-2 text-sm font-medium text-barber-muted transition-colors hover:bg-barber-error/10 hover:text-barber-error"
          >
            <LogOut className="h-4 w-4" />
            Encerrar sessão
          </button>
        </form>
      </div>
    </div>
  );
}
