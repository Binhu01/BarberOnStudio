-- SCRIPT LEGADO BLOQUEADO: restaurava políticas, funções ou privilégios inseguros.
-- Use exclusivamente as migrações versionadas de supabase/migrations, em ordem.
-- Para desenvolvimento local, use npm run local:migrate com a stack local.
-- Revise e autorize a aplicação das migrações antes de alterar qualquer ambiente remoto.
DO $$ BEGIN
 RAISE EXCEPTION 'Script legado desativado por segurança. Use as migrações versionadas de supabase/migrations.';
END; $$;
