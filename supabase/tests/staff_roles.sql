\set ON_ERROR_STOP on
-- Staff roles (migration 011): system roles unchanged, custom roles limited to their permissions,
-- staff and role management guards. Run only against an isolated local test database; fixtures roll back.
-- PostgREST runs each RPC in its own transaction; here several calls share one, so the per-transaction
-- grant is cleared (no_grant) before every check that a custom role is refused.
BEGIN;
INSERT INTO auth.users(id,email) VALUES
 ('30000000-0000-0000-0000-000000000001','owner@kinga.test'),('30000000-0000-0000-0000-000000000002','sales@kinga.test'),
 ('30000000-0000-0000-0000-000000000003','caller@kinga.test'),('30000000-0000-0000-0000-000000000004','counter@kinga.test'),
 ('30000000-0000-0000-0000-000000000005','manager@kinga.test');
INSERT INTO public.profiles(id,full_name,role) VALUES('30000000-0000-0000-0000-000000000001','Test owner','admin'),('30000000-0000-0000-0000-000000000002','Test sales','sales');
CREATE FUNCTION pg_temp.as_user(u text) RETURNS void LANGUAGE sql AS $$ SELECT set_config('request.jwt.claim.sub',u,true),set_config('kinga.authorized','',true) $$;
CREATE FUNCTION pg_temp.no_grant() RETURNS void LANGUAGE sql AS $$ SELECT set_config('kinga.authorized','',true) $$;
SET LOCAL ROLE authenticated;
DO $$ DECLARE owner text:='30000000-0000-0000-0000-000000000001';sales text:='30000000-0000-0000-0000-000000000002';
 caller text:='30000000-0000-0000-0000-000000000003';counter text:='30000000-0000-0000-0000-000000000004';manager text:='30000000-0000-0000-0000-000000000005';
 caller_role text;counter_role text;manager_role text;p uuid;o uuid;o2 uuid;snap jsonb;denied boolean;
BEGIN
 -- Default roles are seeded and fixed.
 PERFORM pg_temp.as_user(owner);
 IF (SELECT count(*) FROM public.roles WHERE system)!=5 THEN RAISE EXCEPTION 'expected five default roles';END IF;
 IF (SELECT permissions FROM public.roles WHERE id='admin')<>public.kinga_permissions() THEN RAISE EXCEPTION 'admin must hold every permission';END IF;
 PERFORM pg_temp.as_user(owner);
 BEGIN PERFORM public.kinga_save_role(jsonb_build_object('id','sales','name','Sales','permissions',jsonb_build_array('orders.manage')));denied:=false;EXCEPTION WHEN OTHERS THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'default roles must not be editable';END IF;
 BEGIN PERFORM public.kinga_save_role(jsonb_build_object('name','Bad','permissions',jsonb_build_array('stock.delete')));denied:=false;EXCEPTION WHEN OTHERS THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'unknown permissions must be refused';END IF;

 -- The owner creates custom roles and staff hold them.
 caller_role:=public.kinga_save_role(jsonb_build_object('name','Check-in caller','permissions',jsonb_build_array('check_ins.manage')));
 counter_role:=public.kinga_save_role(jsonb_build_object('name','Counter','permissions',jsonb_build_array('orders.manage','payments.record')));
 manager_role:=public.kinga_save_role(jsonb_build_object('name','Office manager','permissions',jsonb_build_array('staff.manage','customers.manage')));
 BEGIN PERFORM public.kinga_save_role(jsonb_build_object('name','counter','permissions',jsonb_build_array('orders.manage')));denied:=false;EXCEPTION WHEN OTHERS THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'role names must be unique ignoring case';END IF;
 RESET ROLE;
 INSERT INTO public.profiles(id,full_name,role,email) VALUES(caller::uuid,'Test caller',caller_role,'caller@kinga.test'),(counter::uuid,'Test counter',counter_role,'counter@kinga.test'),(manager::uuid,'Test manager',manager_role,'manager@kinga.test');
 SET LOCAL ROLE authenticated;

 -- A system role keeps its old access: sales takes orders but cannot record payments or edit the catalogue.
 PERFORM pg_temp.as_user(sales);
 SELECT id INTO p FROM public.products WHERE blend='GLT' AND volume_ml=450;
 o:=public.kinga_save_order(jsonb_build_object('customer_name','Role Test','phone','0712345678','location','Kilimani','delivery_date',public.kinga_today(),'delivery_fee',0,'discount',0,'notes','','idempotency_key',gen_random_uuid(),'lines',jsonb_build_array(jsonb_build_object('product_id',p,'quantity',1,'unit_price',700))));
 BEGIN PERFORM public.kinga_record_payment(jsonb_build_object('order_id',o,'amount',100,'method','M-PESA','reference','T'||upper(substr(md5(gen_random_uuid()::text),1,9))));denied:=false;EXCEPTION WHEN OTHERS THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'sales must not record payments';END IF;
 BEGIN PERFORM public.kinga_save_role(jsonb_build_object('name','Sneaky','permissions',jsonb_build_array('staff.manage')));denied:=false;EXCEPTION WHEN OTHERS THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'sales must not manage roles';END IF;

 -- Counter (orders + payments): takes an order, takes payment, delivers; cannot check in or touch the catalogue.
 PERFORM pg_temp.as_user(counter);
 o2:=public.kinga_save_order(jsonb_build_object('customer_name','Counter Test','phone','0722345678','location','Westlands','delivery_date',public.kinga_today(),'delivery_fee',0,'discount',0,'notes','','idempotency_key',gen_random_uuid(),'lines',jsonb_build_array(jsonb_build_object('product_id',p,'quantity',1,'unit_price',700))));
 PERFORM pg_temp.no_grant();PERFORM public.kinga_record_payment(jsonb_build_object('order_id',o2,'amount',700,'method','M-PESA','reference','T'||upper(substr(md5(gen_random_uuid()::text),1,9))));
 PERFORM pg_temp.no_grant();PERFORM public.kinga_deliver_order(jsonb_build_object('id',o2));
 IF (SELECT status FROM public.orders WHERE id=o2)!='delivered' THEN RAISE EXCEPTION 'counter should deliver';END IF;
 PERFORM pg_temp.no_grant();
 BEGIN PERFORM public.kinga_check_in(jsonb_build_object('id',o2,'outcome','not_yet'));denied:=false;EXCEPTION WHEN OTHERS THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'counter must not check in';END IF;
 PERFORM pg_temp.no_grant();
 BEGIN PERFORM public.kinga_save_product(jsonb_build_object('id',p,'name','Renamed','price',1));denied:=false;EXCEPTION WHEN OTHERS THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'counter must not edit the catalogue';END IF;
 PERFORM pg_temp.no_grant();
 BEGIN PERFORM public.kinga_save_batch(jsonb_build_object('blend','GLT'));denied:=false;EXCEPTION WHEN OTHERS THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'custom roles must not reach parked modules';END IF;
 PERFORM pg_temp.no_grant();
 BEGIN PERFORM public.kinga_require(ARRAY['admin']);denied:=false;EXCEPTION WHEN OTHERS THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'role checks must refuse a custom role without a grant';END IF;
 snap:=public.kinga_snapshot();
 IF snap->>'role_name'!='Counter' OR NOT (snap->'permissions') ? 'payments.record' OR jsonb_array_length(snap->'orders')<2 OR jsonb_array_length(snap->'payments')<1 THEN RAISE EXCEPTION 'counter snapshot should carry role, permissions, orders and payments';END IF;
 IF jsonb_array_length(snap->'profiles')!=1 THEN RAISE EXCEPTION 'counter should only see their own profile';END IF;

 -- Check-in caller: records a check-in, sees orders but not payments, cannot take orders.
 PERFORM pg_temp.as_user(caller);
 PERFORM public.kinga_check_in(jsonb_build_object('id',o2,'outcome','restock','note','Wants two'));
 IF (SELECT check_in_outcome FROM public.orders WHERE id=o2)!='restock' THEN RAISE EXCEPTION 'caller should check in';END IF;
 PERFORM pg_temp.no_grant();
 BEGIN PERFORM public.kinga_save_order(jsonb_build_object('customer_name','x'));denied:=false;EXCEPTION WHEN OTHERS THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'caller must not take orders';END IF;
 snap:=public.kinga_snapshot();
 IF jsonb_array_length(snap->'payments')!=0 OR jsonb_array_length(snap->'orders')<2 THEN RAISE EXCEPTION 'caller sees orders but not payments';END IF;

 -- Office manager (staff.manage, not admin): manages staff but cannot hand out Admin or change themselves.
 PERFORM pg_temp.as_user(manager);
 IF jsonb_array_length(public.kinga_snapshot()->'profiles')<5 THEN RAISE EXCEPTION 'staff managers see all staff';END IF;
 PERFORM public.kinga_update_staff(jsonb_build_object('id',caller,'role','sales'));
 IF (SELECT role FROM public.profiles WHERE id=caller::uuid)!='sales' THEN RAISE EXCEPTION 'manager should change a role';END IF;
 BEGIN PERFORM public.kinga_update_staff(jsonb_build_object('id',caller,'role','admin'));denied:=false;EXCEPTION WHEN OTHERS THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'only the owner may give Admin';END IF;
 BEGIN PERFORM public.kinga_update_staff(jsonb_build_object('id',manager,'active',false));denied:=false;EXCEPTION WHEN OTHERS THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'staff must not remove themselves';END IF;
 BEGIN PERFORM public.kinga_check_invite(jsonb_build_object('email','new@kinga.test','role','admin'));denied:=false;EXCEPTION WHEN OTHERS THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'only the owner may invite an admin';END IF;
 IF public.kinga_check_invite(jsonb_build_object('email',' New@Kinga.test ','role',counter_role))->>'email'!='new@kinga.test' THEN RAISE EXCEPTION 'invite email should be normalised';END IF;
 BEGIN PERFORM public.kinga_check_invite(jsonb_build_object('email','counter@kinga.test','role','sales'));denied:=false;EXCEPTION WHEN OTHERS THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'existing staff must not be invited again';END IF;
 BEGIN PERFORM public.kinga_check_invite(jsonb_build_object('email','not-an-email','role','sales'));denied:=false;EXCEPTION WHEN OTHERS THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'invalid emails must be refused';END IF;
 BEGIN PERFORM public.kinga_save_role(jsonb_build_object('id',manager_role,'name','Office manager','permissions',jsonb_build_array('customers.manage')));denied:=false;EXCEPTION WHEN OTHERS THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'a manager must not drop staff management from their own role';END IF;

 -- Removing someone shuts them out; roles in use cannot be deleted; the last admin is protected.
 PERFORM public.kinga_update_staff(jsonb_build_object('id',counter,'active',false));
 BEGIN PERFORM public.kinga_delete_role(jsonb_build_object('id',counter_role));denied:=false;EXCEPTION WHEN OTHERS THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'a role still assigned must not be deleted';END IF;
 PERFORM pg_temp.as_user(counter);
 BEGIN PERFORM public.kinga_snapshot();denied:=false;EXCEPTION WHEN OTHERS THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'removed staff must lose access';END IF;
 PERFORM pg_temp.as_user(owner);
 PERFORM public.kinga_update_staff(jsonb_build_object('id',counter,'role','sales'));
 PERFORM public.kinga_delete_role(jsonb_build_object('id',counter_role));
 IF EXISTS(SELECT 1 FROM public.roles WHERE id=counter_role) THEN RAISE EXCEPTION 'unused custom role should delete';END IF;
 BEGIN PERFORM public.kinga_update_staff(jsonb_build_object('id',owner,'role','sales'));denied:=false;EXCEPTION WHEN OTHERS THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'the owner must not demote themselves';END IF;
 IF (SELECT count(*) FROM public.audit WHERE action IN ('save_role','delete_role','update_staff'))<6 THEN RAISE EXCEPTION 'staff and role changes must be audited';END IF;
 RAISE NOTICE 'PASS: default roles fixed; custom roles limited to their permissions; staff and role guards; removal revokes access';
END $$;
ROLLBACK;
