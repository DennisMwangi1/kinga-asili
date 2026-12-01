\set ON_ERROR_STOP on
-- Trimmed MVP (migration 010): deliver without stock, shot-based check-in dates, check-in outcomes,
-- payments before delivery. Run only against an isolated local test database; fixtures roll back.
BEGIN;
INSERT INTO auth.users(id) VALUES('20000000-0000-0000-0000-000000000001'),('20000000-0000-0000-0000-000000000002'),('20000000-0000-0000-0000-000000000003');
INSERT INTO public.profiles VALUES('20000000-0000-0000-0000-000000000001','Test owner','admin'),('20000000-0000-0000-0000-000000000002','Test rider','driver'),('20000000-0000-0000-0000-000000000003','Test sales','sales');
SELECT set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000001',false);
SET LOCAL ROLE authenticated;
DO $$ DECLARE s60 uuid;s120 uuid;s450 uuid;o uuid;o2 uuid;today date:=public.kinga_today();
BEGIN
 SELECT id INTO s60 FROM public.products WHERE blend='GLT' AND volume_ml=60;
 SELECT id INTO s120 FROM public.products WHERE blend='GOT' AND volume_ml=120;
 SELECT id INTO s450 FROM public.products WHERE blend='GLT' AND volume_ml=450;
 -- Shots: 60 ml = 1, 120 ml = 2, 450 ml = 7; check in after 60% of them, at least one day.
 IF public.kinga_check_in_days(jsonb_build_array(jsonb_build_object('product_id',s450,'quantity',1)))!=4 THEN RAISE EXCEPTION '450 ml should check in on day 4';END IF;
 IF public.kinga_check_in_days(jsonb_build_array(jsonb_build_object('product_id',s120,'quantity',2)))!=2 THEN RAISE EXCEPTION '2 x 120 ml should check in on day 2';END IF;
 IF public.kinga_check_in_days(jsonb_build_array(jsonb_build_object('product_id',s60,'quantity',10)))!=6 THEN RAISE EXCEPTION '10 x 60 ml should check in on day 6';END IF;
 IF public.kinga_check_in_days(jsonb_build_array(jsonb_build_object('product_id',s450,'quantity',2)))!=8 THEN RAISE EXCEPTION '2 x 450 ml should check in on day 8';END IF;
 IF public.kinga_check_in_days(jsonb_build_array(jsonb_build_object('product_id',s450,'quantity',1),jsonb_build_object('product_id',s60,'quantity',4)))!=7 THEN RAISE EXCEPTION 'mixed order should check in on day 7';END IF;
 IF public.kinga_check_in_days(jsonb_build_array(jsonb_build_object('product_id',s60,'quantity',1)))!=1 THEN RAISE EXCEPTION 'a single shot should check in after one day';END IF;

 o:=public.kinga_save_order(jsonb_build_object('customer_name','Check-in buyer','phone','0712000001','location','Runda Paradise','delivery_date',today,'lines',jsonb_build_array(jsonb_build_object('product_id',s450,'quantity',1,'unit_price',700))));
 -- Customers often pay by M-PESA before delivery: a request can take a payment without confirmation.
 PERFORM public.kinga_record_payment(jsonb_build_object('order_id',o,'amount',700,'method','M-PESA','reference','CHECKIN-PAY1'));
 IF (SELECT paid FROM public.orders WHERE id=o)!=700 THEN RAISE EXCEPTION 'payment before delivery was not recorded';END IF;
 BEGIN PERFORM public.kinga_record_payment(jsonb_build_object('order_id',o,'amount',1,'method','Cash','reference','CHECKIN-OVER'));RAISE EXCEPTION 'expected overpayment guard';EXCEPTION WHEN OTHERS THEN IF SQLERRM='expected overpayment guard' THEN RAISE;END IF;END;

 -- Check-ins only exist once an order is delivered.
 BEGIN PERFORM public.kinga_check_in(jsonb_build_object('id',o,'outcome','restock'));RAISE EXCEPTION 'expected delivered guard';EXCEPTION WHEN OTHERS THEN IF SQLERRM='expected delivered guard' THEN RAISE;END IF;END;
 BEGIN PERFORM public.kinga_deliver_order(jsonb_build_object('id',o,'delivered_on',today+1));RAISE EXCEPTION 'expected future delivery guard';EXCEPTION WHEN OTHERS THEN IF SQLERRM='expected future delivery guard' THEN RAISE;END IF;END;
 BEGIN PERFORM public.kinga_deliver_order(jsonb_build_object('id',o,'delivered_on',today-2,'check_in_date',today-3));RAISE EXCEPTION 'expected check-in before delivery guard';EXCEPTION WHEN OTHERS THEN IF SQLERRM='expected check-in before delivery guard' THEN RAISE;END IF;END;

 -- A request goes straight to delivered with no stock recorded anywhere.
 PERFORM public.kinga_deliver_order(jsonb_build_object('id',o,'delivered_on',today-2));
 IF (SELECT status FROM public.orders WHERE id=o)!='delivered' OR (SELECT delivered_on FROM public.orders WHERE id=o)!=today-2 OR (SELECT check_in_date FROM public.orders WHERE id=o)!=today+2 THEN RAISE EXCEPTION 'delivery did not set the suggested check-in date';END IF;
 IF (SELECT customer_id FROM public.orders WHERE id=o) IS NULL THEN RAISE EXCEPTION 'delivered order is not linked to its customer';END IF;
 BEGIN PERFORM public.kinga_deliver_order(jsonb_build_object('id',o));RAISE EXCEPTION 'expected repeat delivery guard';EXCEPTION WHEN OTHERS THEN IF SQLERRM='expected repeat delivery guard' THEN RAISE;END IF;END;

 -- Couldn't reach them: move the check-in, keep it open.
 BEGIN PERFORM public.kinga_check_in(jsonb_build_object('id',o,'outcome','reschedule','next_date',today-1));RAISE EXCEPTION 'expected past reschedule guard';EXCEPTION WHEN OTHERS THEN IF SQLERRM='expected past reschedule guard' THEN RAISE;END IF;END;
 PERFORM public.kinga_check_in(jsonb_build_object('id',o,'outcome','reschedule','next_date',today+1,'note','No answer'));
 IF (SELECT check_in_date FROM public.orders WHERE id=o)!=today+1 OR (SELECT checked_in_at FROM public.orders WHERE id=o) IS NOT NULL THEN RAISE EXCEPTION 'reschedule did not keep the check-in open';END IF;
 BEGIN PERFORM public.kinga_check_in(jsonb_build_object('id',o,'outcome','maybe'));RAISE EXCEPTION 'expected outcome guard';EXCEPTION WHEN OTHERS THEN IF SQLERRM='expected outcome guard' THEN RAISE;END IF;END;
 PERFORM public.kinga_check_in(jsonb_build_object('id',o,'outcome','restock','note','Loving it, wants 2 more'));
 IF (SELECT check_in_outcome FROM public.orders WHERE id=o)!='restock' OR (SELECT checked_in_at FROM public.orders WHERE id=o) IS NULL OR (SELECT check_in_note FROM public.orders WHERE id=o)!='Loving it, wants 2 more' THEN RAISE EXCEPTION 'check-in outcome not recorded';END IF;
 IF (SELECT count(*) FROM public.audit WHERE record_id=o AND action IN ('deliver_order','check_in'))!=3 THEN RAISE EXCEPTION 'delivery and check-ins are not audited';END IF;

 -- Cancelled orders take no payment; sales staff can deliver, drivers cannot.
 o2:=public.kinga_save_order(jsonb_build_object('customer_name','Cancelled buyer','phone','0712000002','location','Kileleshwa','delivery_date',today,'lines',jsonb_build_array(jsonb_build_object('product_id',s60,'quantity',7,'unit_price',100))));
 PERFORM public.kinga_transition_order(jsonb_build_object('id',o2,'status','cancelled'));
 BEGIN PERFORM public.kinga_record_payment(jsonb_build_object('order_id',o2,'amount',100,'method','Cash','reference','CHECKIN-CANCELLED'));RAISE EXCEPTION 'expected cancelled payment guard';EXCEPTION WHEN OTHERS THEN IF SQLERRM='expected cancelled payment guard' THEN RAISE;END IF;END;
 BEGIN PERFORM public.kinga_deliver_order(jsonb_build_object('id',o2));RAISE EXCEPTION 'expected cancelled delivery guard';EXCEPTION WHEN OTHERS THEN IF SQLERRM='expected cancelled delivery guard' THEN RAISE;END IF;END;
 o2:=public.kinga_save_order(jsonb_build_object('customer_name','Sales buyer','phone','0712000003','location','Westlands','delivery_date',today,'lines',jsonb_build_array(jsonb_build_object('product_id',s60,'quantity',7,'unit_price',100))));
 PERFORM set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000002',true);
 BEGIN PERFORM public.kinga_deliver_order(jsonb_build_object('id',o2));RAISE EXCEPTION 'expected driver role guard';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000003',true);
 PERFORM public.kinga_deliver_order(jsonb_build_object('id',o2));
 IF (SELECT check_in_date FROM public.orders WHERE id=o2)!=today+4 THEN RAISE EXCEPTION 'seven 60 ml shots should check in on day 4';END IF;
 RAISE NOTICE 'PASS: shot-based check-in days; payment before delivery; delivery without stock; check-in reschedule and outcomes; audit; roles';
END $$;
ROLLBACK;
