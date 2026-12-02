// @vitest-environment node
import {beforeEach,it,expect,vi} from 'vitest';
const mock=vi.hoisted(()=>({resource:true,rpc:vi.fn(),tables:[] as string[]}));
vi.mock('@/lib/auth-user',()=>({requireAuthenticatedUser:async()=>({id:'user-local'})}));
vi.mock('@/lib/organizations',()=>({getActiveOrganization:async()=>({org:{id:'org-local'}})}));
vi.mock('@/lib/supabase/admin',()=>({requireAdminClient:()=>({rpc:mock.rpc,from:(table:string)=>{mock.tables.push(table);return{select(){return this},eq(){return this},maybeSingle:async()=>({data:mock.resource?{id:'resource-local'}:null,error:null})}}})}));
import {tenantRpc} from '../tenant-rpc';
beforeEach(()=>{mock.resource=true;mock.tables=[];mock.rpc.mockReset();mock.rpc.mockResolvedValue({data:null,error:null});});
it('always scopes a dashboard renewal batch to the verified organization',async()=>{await tenantRpc('process_subscription_renewals');expect(mock.rpc).toHaveBeenCalledWith('process_subscription_renewals',{p_org_id:'org-local'});});
it('rejects spoofed tenant and actor IDs',async()=>{await expect(tenantRpc('log_audit',{p_org_id:'foreign',p_actor:'user-local',p_action:'test',p_module:'test'})).rejects.toThrow('Organização inválida');await expect(tenantRpc('log_audit',{p_org_id:'org-local',p_actor:'foreign',p_action:'test',p_module:'test'})).rejects.toThrow('Autor inválido');expect(mock.rpc).not.toHaveBeenCalled();});
it('rejects foreign resources before the service-role RPC is executed',async()=>{mock.resource=false;await expect(tenantRpc('consume_stock_for_order',{p_order_id:'foreign-order'})).rejects.toThrow('Recurso fora');expect(mock.rpc).not.toHaveBeenCalled();});
it('allows only verified resources and actors',async()=>{await tenantRpc('change_appointment_status',{p_event_id:'resource-local',p_new_status:'cancelled',p_changed_by:'user-local'});expect(mock.rpc).toHaveBeenCalledOnce();});
it('validates notification recipients as members instead of treating them as the actor',async()=>{await tenantRpc('create_notification',{p_org_id:'org-local',p_recipient_id:'recipient-local',p_type:'test',p_title:'test'});expect(mock.rpc).toHaveBeenCalledOnce();mock.resource=false;await expect(tenantRpc('create_notification',{p_org_id:'org-local',p_recipient_id:'foreign-recipient',p_type:'test',p_title:'test'})).rejects.toThrow('Destinatário fora');});
it('accepts a loyalty idempotency ID while still checking card ownership',async()=>{
 const args={p_org_id:'org-local',p_user_id:'user-local',p_card_id:'card-local',p_request_id:'retry-id',p_kind:'add',p_points:10};
 await tenantRpc('mutate_loyalty_points',args);
 expect(mock.tables).toEqual(['loyalty_cards']);
 expect(mock.rpc).toHaveBeenCalledWith('mutate_loyalty_points',args);
 mock.resource=false;mock.rpc.mockClear();
 await expect(tenantRpc('mutate_loyalty_points',args)).rejects.toThrow('Recurso fora da organização: p_card_id');
 expect(mock.rpc).not.toHaveBeenCalled();
});
it('continues rejecting foreign approval request IDs',async()=>{
 mock.resource=false;
 await expect(tenantRpc('resolve_approval',{p_request_id:'foreign-request'})).rejects.toThrow('Recurso fora da organização: p_request_id');
 expect(mock.tables).toEqual(['approval_requests']);expect(mock.rpc).not.toHaveBeenCalled();
});
