import Link from "next/link";
import { getAuthenticatedUser } from "@/lib/auth-user";
import { InvitationForm } from "./form";

export default async function InvitationPage() {
  const user = await getAuthenticatedUser();
  return <main className="mx-auto max-w-lg space-y-5 p-6 text-barber-white">
    <h1 className="font-display text-2xl font-bold">Aceitar convite</h1>
    {user ? <InvitationForm/> : <p>Entre com o e-mail que recebeu o convite e depois informe o código. <Link href="/login" className="text-barber-gold">Entrar</Link></p>}
  </main>;
}
