import { PasswordRecovery } from "./password-recovery";

export default async function RequestRecoveryPage({ searchParams }: {
  searchParams: Promise<{ expirado?: string }>
}) {
  return <PasswordRecovery mode="request" expired={(await searchParams).expirado === "1"}/>;
}
