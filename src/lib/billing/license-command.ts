import { z } from "zod";
const recover = { reactivate_owners: z.boolean().default(false) };
const command = z.discriminatedUnion("operation",[
  z.object({ operation:z.literal("grant"),payload:z.object({ plan_version_id:z.uuid(),permanent:z.boolean(),ends_at:z.iso.datetime().nullable(),...recover }).strict()
    .refine(value => value.permanent ? value.ends_at===null : value.ends_at!==null,"Informe vigência ou permanência explícita.") }),
  z.object({ operation:z.literal("renew"),payload:z.object({ months:z.number().int().min(1).max(120),...recover }).strict() }),
  z.object({ operation:z.literal("set_terms"),payload:z.object({ valid_through:z.iso.date(),amount:z.number().nonnegative().max(99_999_999).multipleOf(0.01) }).strict() }),
  z.object({ operation:z.literal("pause"),payload:z.object({}).strict() }),
  z.object({ operation:z.literal("reactivate"),payload:z.object(recover).strict() }),
  z.object({ operation:z.literal("override"),payload:z.object({ feature_key:z.string().min(1).max(100),is_enabled:z.boolean(),limit_value:z.number().int().nonnegative().max(2147483647).nullable(),expires_at:z.iso.datetime().nullable() }).strict() }),
  z.object({ operation:z.literal("clear_override"),payload:z.object({ feature_key:z.string().min(1).max(100) }).strict() }),
  z.object({ operation:z.literal("payment"),payload:z.object({ amount:z.number().positive().max(99_999_999),paid_at:z.iso.datetime(),reference:z.string().max(200),confirmed:z.literal(true) }).strict() }),
]);
export const licenseCommandSchema = z.object({ organizationId:z.uuid(),requestId:z.uuid(),reason:z.string().trim().min(5).max(1000),command });
export type LicenseCommand = z.infer<typeof licenseCommandSchema>;
