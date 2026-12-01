-- Trimmed MVP: know the client, what they ordered, where to deliver, and when to check in again.
-- Orders go straight from request to delivered without a stock reservation; the full
-- confirm → pack → dispatch workflow and its stock tables stay in place, unused, for later.
-- Run once in the Kinga Supabase SQL Editor after migrations 001–009.
BEGIN;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS delivered_on date;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS check_in_date date;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS checked_in_at timestamptz;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS check_in_outcome text CHECK(check_in_outcome IN ('restock','not_yet'));
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS check_in_note text NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS orders_open_check_ins ON public.orders(check_in_date) WHERE status='delivered' AND checked_in_at IS NULL;

-- One shot is 60 ml: 60 ml = 1, 120 ml = 2, 450 ml = 7. Check in once about 60% of the
-- shots should be used (one shot a day), never sooner than the day after delivery.
-- Keep in step with lib/check-ins.ts.
CREATE OR REPLACE FUNCTION public.kinga_check_in_days(p_lines jsonb) RETURNS integer LANGUAGE sql STABLE SET search_path=public AS $$
 SELECT greatest(1,round(coalesce(sum((l->>'quantity')::integer*floor(p.volume_ml/60.0)),0)*0.6))::integer
 FROM jsonb_array_elements(p_lines) l JOIN public.products p ON p.id=(l->>'product_id')::uuid
$$;

CREATE OR REPLACE FUNCTION public.kinga_deliver_order(p_data jsonb) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE o public.orders%ROWTYPE;delivered date:=coalesce(nullif(p_data->>'delivered_on','')::date,public.kinga_today());check_in date:=nullif(p_data->>'check_in_date','')::date;alloc record;
BEGIN
 PERFORM public.kinga_require(ARRAY['admin','sales','cashier']);PERFORM pg_advisory_xact_lock(77441126);
 SELECT * INTO STRICT o FROM public.orders WHERE id=(p_data->>'id')::uuid FOR UPDATE;
 IF o.status IN ('delivered','cancelled') THEN RAISE EXCEPTION 'This order is already delivered or cancelled';END IF;
 IF delivered>public.kinga_today() THEN RAISE EXCEPTION 'The delivery date cannot be in the future';END IF;
 check_in:=coalesce(check_in,delivered+public.kinga_check_in_days(o.lines));
 IF check_in<delivered THEN RAISE EXCEPTION 'The check-in date must be on or after the delivery date';END IF;
 -- Orders confirmed under the full workflow still hold reserved bottles: consume them as a dispatch would.
 FOR alloc IN SELECT * FROM public.allocations WHERE order_id=o.id AND state='reserved' FOR UPDATE LOOP
  UPDATE public.stock_lots SET quantity=quantity-alloc.quantity,reserved=reserved-alloc.quantity WHERE id=alloc.lot_id;
  UPDATE public.allocations SET state='consumed' WHERE id=alloc.id;
  INSERT INTO public.movements(item,lot_id,quantity,reason,reference,actor) VALUES('Bottles delivered',alloc.lot_id,-alloc.quantity,'delivery',o.reference,auth.uid());
 END LOOP;
 INSERT INTO public.customers(name,phone,location) VALUES(o.customer_name,o.phone,o.location) ON CONFLICT(phone) DO NOTHING;
 UPDATE public.orders SET status='delivered',delivered_on=delivered,check_in_date=check_in,checked_in_at=NULL,check_in_outcome=NULL,
  customer_id=coalesce(customer_id,(SELECT id FROM public.customers WHERE phone=o.phone)) WHERE id=o.id;
 INSERT INTO public.audit(action,record_id,actor,details) VALUES('deliver_order',o.id,auth.uid(),jsonb_build_object('delivered_on',delivered,'check_in_date',check_in));
 RETURN o.id;
END $$;

-- outcome: 'restock' or 'not_yet' closes the check-in; 'reschedule' moves it to next_date and keeps it open.
CREATE OR REPLACE FUNCTION public.kinga_check_in(p_data jsonb) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE o public.orders%ROWTYPE;outcome text:=p_data->>'outcome';note text:=trim(coalesce(p_data->>'note',''));next_date date:=nullif(p_data->>'next_date','')::date;
BEGIN
 PERFORM public.kinga_require(ARRAY['admin','sales','cashier']);
 SELECT * INTO STRICT o FROM public.orders WHERE id=(p_data->>'id')::uuid FOR UPDATE;
 IF o.status!='delivered' THEN RAISE EXCEPTION 'Check-ins apply to delivered orders';END IF;
 IF length(note)>1000 THEN RAISE EXCEPTION 'Keep the check-in note within 1000 characters';END IF;
 IF outcome IN ('restock','not_yet') THEN
  UPDATE public.orders SET checked_in_at=now(),check_in_outcome=outcome,check_in_note=note,check_in_date=coalesce(check_in_date,public.kinga_today()) WHERE id=o.id;
 ELSIF outcome='reschedule' THEN
  IF next_date IS NULL OR next_date<public.kinga_today() THEN RAISE EXCEPTION 'Choose a check-in date from today onwards';END IF;
  UPDATE public.orders SET check_in_date=next_date,checked_in_at=NULL,check_in_outcome=NULL,check_in_note=note WHERE id=o.id;
 ELSE RAISE EXCEPTION 'Choose how the check-in went';END IF;
 INSERT INTO public.audit(action,record_id,actor,details) VALUES('check_in',o.id,auth.uid(),jsonb_build_object('outcome',outcome,'note',note,'next_date',next_date));
 RETURN o.id;
END $$;

-- Payments may now be recorded on any order that is not cancelled, including a request that has
-- not been delivered yet (customers often pay by M-PESA before delivery). Replaces the
-- wrapper around kinga_mutate('record_payment'), which required a confirmed order.
CREATE OR REPLACE FUNCTION public.kinga_record_payment(p_data jsonb) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE o public.orders%ROWTYPE;amount numeric:=(p_data->>'amount')::numeric;
BEGIN
 PERFORM public.kinga_require(ARRAY['admin','cashier']);PERFORM pg_advisory_xact_lock(77441126);
 SELECT * INTO STRICT o FROM public.orders WHERE id=(p_data->>'order_id')::uuid FOR UPDATE;
 IF o.status='cancelled' OR amount IS NULL OR amount<=0 OR amount>o.total-o.paid OR length(trim(coalesce(p_data->>'reference','')))<2 THEN RAISE EXCEPTION 'Enter a valid payment within the outstanding balance and a unique reference';END IF;
 IF coalesce(p_data->>'method','') NOT IN ('M-PESA','Cash','Bank') THEN RAISE EXCEPTION 'Choose M-PESA, Cash or Bank';END IF;
 INSERT INTO public.payments(order_id,amount,method,reference,created_by) VALUES(o.id,amount,p_data->>'method',trim(p_data->>'reference'),auth.uid());
 UPDATE public.orders SET paid=paid+amount WHERE id=o.id;
 INSERT INTO public.audit(action,record_id,actor,details) VALUES('record_payment',o.id,auth.uid(),p_data);
 RETURN o.id;
END $$;

REVOKE ALL ON FUNCTION public.kinga_check_in_days(jsonb),public.kinga_deliver_order(jsonb),public.kinga_check_in(jsonb),public.kinga_record_payment(jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.kinga_check_in_days(jsonb),public.kinga_deliver_order(jsonb),public.kinga_check_in(jsonb),public.kinga_record_payment(jsonb) TO authenticated;
COMMIT;
