"use client";
import Link from "next/link";
import { useState, useSyncExternalStore, type FormEvent } from "react";
import { createClient } from "@/lib/supabase/client";

const field = "mt-1 block w-full rounded-lg border border-bo-border bg-bo-graphite px-4 py-2 text-bo-white";
const subscribe = () => () => {};
const browserReady = () => true;
const serverReady = () => false;

export function PasswordRecovery({ mode, expired = false }: { mode: "request" | "update"; expired?: boolean }) {
  const changing = mode === "update";
  const interactive = useSyncExternalStore(subscribe, browserReady, serverReady);
  const [pending, setPending] = useState(false);
  const [complete, setComplete] = useState(false);
  const [error, setError] = useState(expired ? "O link expirou ou foi aberto em outro navegador. Solicite um novo link neste dispositivo." : "");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    setError("");
    setPending(true);
    try {
      const auth = createClient().auth;
      if (changing) {
        const password = String(values.get("password"));
        if (password !== values.get("confirm")) { setError("As senhas não coincidem."); return; }
        const { error } = await auth.updateUser({ password });
        if (error) { setError("Não foi possível alterar a senha. Verifique o link e escolha uma senha diferente."); return; }
        await auth.signOut({ scope: "local" });
      } else {
        const { error } = await auth.resetPasswordForEmail(String(values.get("email")).trim(), {
          redirectTo: new URL("/recuperar-senha/confirmar", window.location.origin).href,
        });
        if (error) { setError("Não foi possível solicitar o link agora. Aguarde um momento e tente novamente."); return; }
      }
      setComplete(true);
    } catch { setError("Falha de conexão. Tente novamente."); }
    finally { setPending(false); }
  }
  return <main className="flex min-h-screen items-center justify-center bg-bo-black px-4">
    <section className="w-full max-w-md space-y-6 rounded-2xl border border-bo-border bg-bo-card p-8 text-bo-white">
      <h1 className="font-display text-2xl font-bold">{changing ? "Definir nova senha" : "Recuperar senha"}</h1>
      {complete ? <p role="status">{changing ? "Senha atualizada. Entre com sua nova senha." : "Se o e-mail estiver cadastrado, você receberá um link. Abra-o neste mesmo navegador."}</p> :
        <form onSubmit={submit} method="post">
          <fieldset className="min-w-0 space-y-4" disabled={!interactive || pending}>
          {changing ? <>
            <label className="block">Nova senha<input className={field} type="password" name="password" autoComplete="new-password" required minLength={8}/></label>
            <label className="block">Confirmar nova senha<input className={field} type="password" name="confirm" autoComplete="new-password" required minLength={8}/></label>
            <p className="text-sm text-bo-gray">Use pelo menos oito caracteres.</p>
          </> : <label className="block">E-mail<input className={field} type="email" name="email" autoComplete="email" required/></label>}
          {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
          <button className="w-full rounded-lg bg-bo-blue p-3 font-semibold text-white disabled:opacity-50">
            {pending ? "Aguarde…" : changing ? "Salvar nova senha" : "Solicitar link"}
          </button>
          </fieldset>
        </form>}
      <Link className="block text-sm text-bo-blue-bright hover:underline" href="/login">Voltar ao login</Link>
    </section>
  </main>;
}
