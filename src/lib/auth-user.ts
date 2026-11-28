import { headers } from "next/headers";

/**
 * Extract user_id from the x-barber-org-data middleware header.
 *
 * Server actions that use requireAdminClient() cannot call auth.getUser()
 * because the admin/service_role client has no session cookies — it always
 * returns null. The middleware already verified authentication and encoded
 * the org + membership data (including user_id) into this header.
 */
export async function getUserIdFromHeader(): Promise<string> {
  const headersList = await headers();
  const orgDataHeader = headersList.get("x-barber-org-data");
  if (orgDataHeader) {
    try {
      const decoded = Buffer.from(orgDataHeader, "base64").toString("utf-8");
      const data = JSON.parse(decoded);
      const userId = data?.org?.membership?.user_id;
      if (userId) return userId;
    } catch {
      // fall through to error
    }
  }
  throw new Error("Usuário não autenticado");
}