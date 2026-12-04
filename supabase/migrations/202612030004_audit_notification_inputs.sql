BEGIN;

-- These tables feed the server's notification queue. The dashboard already
-- checks automations.view or automations.manage before accessing them.
REVOKE ALL ON automation_rules,campaigns,campaign_recipients,v_automation_stats FROM PUBLIC,anon,authenticated;
GRANT ALL ON automation_rules,campaigns,campaign_recipients TO service_role;
GRANT SELECT ON v_automation_stats TO service_role;

DROP POLICY IF EXISTS "Members can view automation rules" ON automation_rules;
DROP POLICY IF EXISTS "Members can manage automation rules" ON automation_rules;
DROP POLICY IF EXISTS "Members can view campaigns" ON campaigns;
DROP POLICY IF EXISTS "Members can manage campaigns" ON campaigns;
DROP POLICY IF EXISTS "Members can view campaign recipients" ON campaign_recipients;
DROP POLICY IF EXISTS "Members can manage campaign recipients" ON campaign_recipients;

COMMIT;
