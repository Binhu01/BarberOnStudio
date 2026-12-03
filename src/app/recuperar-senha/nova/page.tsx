import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { PasswordRecovery } from "../password-recovery";

export default async function NewPasswordPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/recuperar-senha?expirado=1");
  return <PasswordRecovery mode="update"/>;
}
