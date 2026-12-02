BEGIN;
CREATE OR REPLACE FUNCTION get_loyalty_summary(p_org_id UUID)
RETURNS TABLE(total_programs INTEGER,active_cards INTEGER,total_points_issued BIGINT,avg_points_per_card DECIMAL,redemptions_this_month INTEGER)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 PERFORM assert_org_permission(p_org_id,'loyalty.view');
 -- Each aggregate has its own grain. Joining cards to their transactions would
 -- count one card and its lifetime points again for every historical operation.
 RETURN QUERY
 WITH programs AS MATERIALIZED (
  SELECT id FROM loyalty_programs WHERE organization_id=p_org_id AND is_active
 ), cards AS MATERIALIZED (
  SELECT card.id,card.current_points,card.lifetime_points FROM loyalty_cards card JOIN programs program ON program.id=card.loyalty_program_id
  WHERE card.organization_id=p_org_id AND card.card_status='active'
 ) SELECT
  (SELECT count(*)::INTEGER FROM programs),
  (SELECT count(*)::INTEGER FROM cards),
  coalesce((SELECT sum(card.lifetime_points) FROM cards card),0)::BIGINT,
  coalesce((SELECT avg(card.current_points) FROM cards card),0)::DECIMAL,
  (SELECT count(*)::INTEGER FROM loyalty_transactions transaction JOIN cards card ON card.id=transaction.loyalty_card_id
   WHERE transaction.organization_id=p_org_id AND transaction.transaction_type='redeem' AND transaction.created_at>=date_trunc('month',CURRENT_DATE));
END; $$;
REVOKE ALL ON FUNCTION get_loyalty_summary(UUID) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION get_loyalty_summary(UUID) TO service_role;
COMMIT;
