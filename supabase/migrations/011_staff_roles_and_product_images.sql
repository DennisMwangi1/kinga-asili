-- Staff roles with permissions, staff invitations and uploaded product images.
--
-- System roles (admin, sales, cashier, stock_keeper, driver) keep exactly the access they had:
-- every existing check still compares the role name. Custom roles are made of permissions and
-- reach only the actions whose entry point checks that permission (kinga_authorize below).
-- Anything without such a check stays closed to custom roles.
BEGIN;

CREATE TABLE public.roles(
 id text PRIMARY KEY CHECK(id ~ '^[a-z][a-z0-9_]{1,39}$'),
 name text NOT NULL UNIQUE CHECK(length(trim(name)) BETWEEN 2 AND 40),
 description text NOT NULL DEFAULT '',
 system boolean NOT NULL DEFAULT false,
 permissions text[] NOT NULL DEFAULT '{}',
 created_at timestamptz NOT NULL DEFAULT now()
);

/** Every permission a role can hold. Keep in step with permissionCatalogue in lib/workspace-navigation.ts. */
CREATE FUNCTION public.kinga_permissions() RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path=public AS $$
 SELECT ARRAY['orders.manage','check_ins.manage','customers.manage','payments.record','overview.view','catalogue.manage','staff.manage']
$$;

INSERT INTO public.roles(id,name,description,system,permissions) VALUES
 ('admin','Admin','The owner. Full access, including staff and roles.',true,public.kinga_permissions()),
 ('sales','Sales','Takes orders, delivers them, checks in and keeps customer details.',true,ARRAY['orders.manage','check_ins.manage','customers.manage']),
 ('cashier','Cashier','Everything Sales does, plus recording payments.',true,ARRAY['orders.manage','check_ins.manage','customers.manage','payments.record']),
 ('stock_keeper','Stock keeper','Production, stock and purchases (parked for now).',true,'{}'),
 ('driver','Driver','Retired: kept for historical deliveries.',true,'{}');

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_role_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_role_fkey FOREIGN KEY(role) REFERENCES public.roles(id) ON UPDATE CASCADE;
ALTER TABLE public.profiles
 ADD COLUMN email text,
 ADD COLUMN active boolean NOT NULL DEFAULT true,
 ADD COLUMN invited_at timestamptz,
 ADD COLUMN invited_by uuid REFERENCES auth.users(id);
UPDATE public.profiles p SET email=u.email FROM auth.users u WHERE u.id=p.id AND p.email IS NULL;

ALTER TABLE public.roles ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.roles FROM anon,authenticated;
GRANT SELECT ON public.roles TO authenticated;
CREATE POLICY read_roles ON public.roles FOR SELECT TO authenticated USING(auth.uid() IS NOT NULL);

-- A removed staff member has no role, so every check and policy denies them.
CREATE OR REPLACE FUNCTION public.kinga_role() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT role FROM public.profiles WHERE id=auth.uid() AND active
$$;
CREATE FUNCTION public.kinga_can(p text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT coalesce((SELECT p=ANY(r.permissions) FROM public.profiles pr JOIN public.roles r ON r.id=pr.role WHERE pr.id=auth.uid() AND pr.active),false)
$$;
CREATE FUNCTION public.kinga_custom_role() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT coalesce((SELECT NOT r.system FROM public.profiles pr JOIN public.roles r ON r.id=pr.role WHERE pr.id=auth.uid() AND pr.active),false)
$$;

/**
 * Entry-point permission check. Custom roles must hold the permission; the grant is bound to this
 * transaction so the role-name checks further down (kinga_require) let it through. System roles are
 * left to their unchanged role-name checks.
 */
CREATE FUNCTION public.kinga_authorize(p text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF auth.uid() IS NULL OR public.kinga_role() IS NULL THEN RAISE EXCEPTION 'This operation is outside your role' USING ERRCODE='42501';END IF;
 IF public.kinga_custom_role() THEN
  IF NOT public.kinga_can(p) THEN RAISE EXCEPTION 'This operation is outside your role' USING ERRCODE='42501';END IF;
  PERFORM set_config('kinga.authorized',txid_current()::text,true);
 END IF;
END $$;

CREATE OR REPLACE FUNCTION public.kinga_require(roles text[]) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE r text:=public.kinga_role();
BEGIN
 IF auth.uid() IS NULL OR r IS NULL THEN RAISE EXCEPTION 'This operation is outside your role' USING ERRCODE='42501';END IF;
 IF public.kinga_custom_role() THEN
  IF coalesce(current_setting('kinga.authorized',true),'')<>txid_current()::text THEN RAISE EXCEPTION 'This operation is outside your role' USING ERRCODE='42501';END IF;
 ELSIF NOT r=ANY(roles) THEN RAISE EXCEPTION 'This operation is outside your role' USING ERRCODE='42501';
 END IF;
END $$;

-- Entry points that go through kinga_mutate: authorize, then run the unchanged mutation.
DO $$ DECLARE op text; perm text; BEGIN
 FOR op,perm IN SELECT * FROM (VALUES('save_order','orders.manage'),('transition_order','orders.manage'),('update_delivery','orders.manage'),('save_bundle','catalogue.manage')) v LOOP
  EXECUTE format('CREATE OR REPLACE FUNCTION public.kinga_%I(p_data jsonb) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $fn$ BEGIN PERFORM public.kinga_authorize(%L); RETURN public.kinga_mutate(%L,p_data); END $fn$',op,perm,op);
 END LOOP;
END $$;

-- Entry points with their own body: keep the body under an internal name and put the check in front.
DO $$ DECLARE op text; perm text; ret text; BEGIN
 FOR op,perm IN SELECT * FROM (VALUES('deliver_order','orders.manage'),('update_request','orders.manage'),('check_in','check_ins.manage'),('save_customer','customers.manage'),('update_customer','customers.manage'),('record_payment','payments.record'),('save_product','catalogue.manage')) v LOOP
  SELECT pg_get_function_result(('public.kinga_'||op||'(jsonb)')::regprocedure) INTO ret;
  EXECUTE format('ALTER FUNCTION public.kinga_%I(jsonb) RENAME TO kinga__%s_impl',op,op);
  EXECUTE format('REVOKE ALL ON FUNCTION public.kinga__%s_impl(jsonb) FROM PUBLIC,anon,authenticated',op);
  EXECUTE format('CREATE FUNCTION public.kinga_%I(p_data jsonb) RETURNS %s LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $fn$ BEGIN PERFORM public.kinga_authorize(%L); RETURN public.kinga__%s_impl(p_data); END $fn$',op,ret,perm,op);
  EXECUTE format('REVOKE ALL ON FUNCTION public.kinga_%I(jsonb) FROM PUBLIC,anon',op);
  EXECUTE format('GRANT EXECUTE ON FUNCTION public.kinga_%I(jsonb) TO authenticated',op);
 END LOOP;
END $$;

-- Custom roles read the core workspace records; money and staff need the matching permission.
DROP POLICY IF EXISTS read_products ON public.products;
CREATE POLICY read_products ON public.products FOR SELECT TO authenticated USING(public.kinga_role() IN ('admin','sales','cashier','stock_keeper') OR public.kinga_custom_role());
DROP POLICY IF EXISTS read_bundles ON public.bundles;
CREATE POLICY read_bundles ON public.bundles FOR SELECT TO authenticated USING(public.kinga_role() IN ('admin','sales','cashier') OR public.kinga_custom_role());
DROP POLICY IF EXISTS read_customers ON public.customers;
CREATE POLICY read_customers ON public.customers FOR SELECT TO authenticated USING(public.kinga_role() IN ('admin','sales','cashier') OR public.kinga_custom_role());
DROP POLICY IF EXISTS read_orders ON public.orders;
CREATE POLICY read_orders ON public.orders FOR SELECT TO authenticated USING(public.kinga_role() IN ('admin','sales','cashier') OR public.kinga_custom_role());
DROP POLICY IF EXISTS read_payments ON public.payments;
CREATE POLICY read_payments ON public.payments FOR SELECT TO authenticated USING(public.kinga_role() IN ('admin','cashier') OR public.kinga_custom_role() AND (public.kinga_can('payments.record') OR public.kinga_can('overview.view')));
DROP POLICY IF EXISTS read_profiles ON public.profiles;
CREATE POLICY read_profiles ON public.profiles FOR SELECT TO authenticated USING(id=auth.uid() OR public.kinga_role()='admin' OR public.kinga_can('staff.manage'));

-- The workspace snapshot: unchanged records, plus the viewer's role name, permissions and the role list.
CREATE OR REPLACE FUNCTION public.kinga_snapshot() RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$ BEGIN
 IF auth.uid() IS NULL OR public.kinga_role() IS NULL THEN RAISE EXCEPTION 'This operation is outside your role' USING ERRCODE='42501';END IF;
 RETURN jsonb_build_object('role',public.kinga_role(),'name',(SELECT full_name FROM public.profiles WHERE id=auth.uid()),
 'role_name',(SELECT r.name FROM public.roles r WHERE r.id=public.kinga_role()),
 'permissions',to_jsonb((SELECT r.permissions FROM public.roles r WHERE r.id=public.kinga_role())),
 'roles',coalesce((SELECT jsonb_agg(r ORDER BY r.system DESC,r.name) FROM public.roles r),'[]'),
 'products',coalesce((SELECT jsonb_agg(to_jsonb(p)||jsonb_build_object('available',coalesce((SELECT sum(l.quantity-l.reserved) FROM public.stock_lots l WHERE l.product_id=p.id AND NOT l.held AND l.use_by>=public.kinga_today()),0))) FROM public.products p),'[]'),
 'orders',coalesce((SELECT jsonb_agg(o ORDER BY created_at DESC) FROM public.orders o),'[]'),'batches',coalesce((SELECT jsonb_agg(b ORDER BY created_at DESC) FROM public.batches b),'[]'),
 'materials',coalesce((SELECT jsonb_agg(m ORDER BY name) FROM public.materials m),'[]'),'lots',coalesce((SELECT jsonb_agg(l ORDER BY use_by) FROM public.stock_lots l),'[]'),
 'movements',coalesce((SELECT jsonb_agg(m ORDER BY created_at DESC) FROM public.movements m),'[]'),'purchases',coalesce((SELECT jsonb_agg(p ORDER BY date DESC) FROM public.purchases p),'[]'),
 'customers',coalesce((SELECT jsonb_agg(c ORDER BY name) FROM public.customers c),'[]'),'payments',coalesce((SELECT jsonb_agg(p ORDER BY created_at DESC) FROM public.payments p),'[]'),
 'reviews',coalesce((SELECT jsonb_agg(r ORDER BY created_at DESC) FROM public.reviews r),'[]'),'profiles',coalesce((SELECT jsonb_agg(p ORDER BY p.full_name) FROM public.profiles p),'[]'),
 'bundles',coalesce((SELECT jsonb_agg(b) FROM public.bundles b),'[]'),'audit',coalesce((SELECT jsonb_agg(a ORDER BY created_at DESC) FROM public.audit a),'[]'));
 END $$;

/** Create or edit a custom role. System roles are fixed. */
CREATE FUNCTION public.kinga_save_role(p_data jsonb) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE rid text:=nullif(trim(coalesce(p_data->>'id','')),'');nm text:=trim(coalesce(p_data->>'name',''));perms text[];existing public.roles%ROWTYPE;
BEGIN
 IF NOT public.kinga_can('staff.manage') THEN RAISE EXCEPTION 'This operation is outside your role' USING ERRCODE='42501';END IF;
 IF length(nm) NOT BETWEEN 2 AND 40 THEN RAISE EXCEPTION 'Give the role a name of 2 to 40 characters';END IF;
 SELECT coalesce(array_agg(DISTINCT v ORDER BY v),'{}') INTO perms FROM jsonb_array_elements_text(coalesce(p_data->'permissions','[]'::jsonb)) v;
 IF NOT perms<@public.kinga_permissions() THEN RAISE EXCEPTION 'Choose permissions from the list';END IF;
 IF cardinality(perms)=0 THEN RAISE EXCEPTION 'Choose at least one permission';END IF;
 IF EXISTS(SELECT 1 FROM public.roles WHERE lower(name)=lower(nm) AND id IS DISTINCT FROM rid) THEN RAISE EXCEPTION 'A role with this name already exists';END IF;
 IF rid IS NULL THEN
  rid:='role_'||substr(md5(gen_random_uuid()::text),1,10);
  INSERT INTO public.roles(id,name,description,permissions) VALUES(rid,nm,left(coalesce(p_data->>'description',''),200),perms);
 ELSE
  SELECT * INTO existing FROM public.roles WHERE id=rid FOR UPDATE;
  IF existing.id IS NULL THEN RAISE EXCEPTION 'Role not found';END IF;
  IF existing.system THEN RAISE EXCEPTION 'Default roles cannot be changed';END IF;
  IF rid=public.kinga_role() AND NOT 'staff.manage'=ANY(perms) THEN RAISE EXCEPTION 'You cannot remove staff management from your own role';END IF;
  UPDATE public.roles SET name=nm,description=left(coalesce(p_data->>'description',''),200),permissions=perms WHERE id=rid;
 END IF;
 INSERT INTO public.audit(action,record_id,actor,details) VALUES('save_role',gen_random_uuid(),auth.uid(),jsonb_build_object('role',rid,'name',nm,'permissions',perms));
 RETURN rid;
END $$;

CREATE FUNCTION public.kinga_delete_role(p_data jsonb) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE rid text:=p_data->>'id';existing public.roles%ROWTYPE;
BEGIN
 IF NOT public.kinga_can('staff.manage') THEN RAISE EXCEPTION 'This operation is outside your role' USING ERRCODE='42501';END IF;
 SELECT * INTO existing FROM public.roles WHERE id=rid FOR UPDATE;
 IF existing.id IS NULL THEN RAISE EXCEPTION 'Role not found';END IF;
 IF existing.system THEN RAISE EXCEPTION 'Default roles cannot be deleted';END IF;
 IF EXISTS(SELECT 1 FROM public.profiles WHERE role=rid) THEN RAISE EXCEPTION 'Move staff off this role before deleting it';END IF;
 DELETE FROM public.roles WHERE id=rid;
 INSERT INTO public.audit(action,record_id,actor,details) VALUES('delete_role',gen_random_uuid(),auth.uid(),jsonb_build_object('role',rid,'name',existing.name));
 RETURN rid;
END $$;

/** Change a staff member's name, role or access. Only the owner (admin) can hand out the admin role. */
CREATE FUNCTION public.kinga_update_staff(p_data jsonb) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE pid uuid:=(p_data->>'id')::uuid;target public.profiles%ROWTYPE;newrole text;newactive boolean;nm text;
BEGIN
 IF NOT public.kinga_can('staff.manage') THEN RAISE EXCEPTION 'This operation is outside your role' USING ERRCODE='42501';END IF;
 PERFORM pg_advisory_xact_lock(77441127);
 SELECT * INTO target FROM public.profiles WHERE id=pid FOR UPDATE;
 IF target.id IS NULL THEN RAISE EXCEPTION 'Staff member not found';END IF;
 newrole:=coalesce(nullif(p_data->>'role',''),target.role);newactive:=coalesce((p_data->>'active')::boolean,target.active);nm:=trim(coalesce(nullif(p_data->>'full_name',''),target.full_name));
 IF NOT EXISTS(SELECT 1 FROM public.roles WHERE id=newrole) OR newrole='driver' AND target.role<>'driver' THEN RAISE EXCEPTION 'Choose a role from the list';END IF;
 IF length(nm) NOT BETWEEN 2 AND 80 THEN RAISE EXCEPTION 'Enter the staff member''s name';END IF;
 IF pid=auth.uid() AND (newrole<>target.role OR NOT newactive) THEN RAISE EXCEPTION 'You cannot change your own role or remove yourself';END IF;
 IF (newrole='admin' OR target.role='admin') AND newrole IS DISTINCT FROM target.role AND public.kinga_role()<>'admin' THEN RAISE EXCEPTION 'Only the owner can give or take away the Admin role';END IF;
 IF target.role='admin' AND target.active AND (newrole<>'admin' OR NOT newactive) AND NOT EXISTS(SELECT 1 FROM public.profiles WHERE role='admin' AND active AND id<>pid) THEN RAISE EXCEPTION 'Keep at least one active admin';END IF;
 UPDATE public.profiles SET role=newrole,active=newactive,full_name=nm WHERE id=pid;
 INSERT INTO public.audit(action,record_id,actor,details) VALUES('update_staff',pid,auth.uid(),jsonb_build_object('from_role',target.role,'role',newrole,'active',newactive));
 RETURN pid;
END $$;

/** Checks the invite-staff Edge Function runs as the inviting user, before it calls the Auth admin API. */
CREATE FUNCTION public.kinga_check_invite(p_data jsonb) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE r text:=p_data->>'role';em text:=lower(trim(coalesce(p_data->>'email','')));
BEGIN
 IF NOT public.kinga_can('staff.manage') THEN RAISE EXCEPTION 'This operation is outside your role' USING ERRCODE='42501';END IF;
 IF em !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN RAISE EXCEPTION 'Enter a valid email address';END IF;
 IF NOT EXISTS(SELECT 1 FROM public.roles WHERE id=r) OR r='driver' THEN RAISE EXCEPTION 'Choose a role from the list';END IF;
 IF r='admin' AND public.kinga_role()<>'admin' THEN RAISE EXCEPTION 'Only the owner can invite another admin';END IF;
 IF EXISTS(SELECT 1 FROM public.profiles WHERE lower(email)=em AND active) THEN RAISE EXCEPTION 'This person already has access';END IF;
 RETURN jsonb_build_object('email',em,'role',r,'invited_by',auth.uid());
END $$;

REVOKE ALL ON FUNCTION public.kinga_permissions(),public.kinga_can(text),public.kinga_custom_role(),public.kinga_authorize(text),public.kinga_save_role(jsonb),public.kinga_delete_role(jsonb),public.kinga_update_staff(jsonb),public.kinga_check_invite(jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.kinga_permissions(),public.kinga_can(text),public.kinga_custom_role(),public.kinga_save_role(jsonb),public.kinga_delete_role(jsonb),public.kinga_update_staff(jsonb),public.kinga_check_invite(jsonb) TO authenticated;

-- Product photos: a public bucket anyone can view; only catalogue managers can upload or replace.
DO $$ BEGIN
 IF to_regclass('storage.buckets') IS NOT NULL THEN
  INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
  VALUES('product-images','product-images',true,5242880,ARRAY['image/jpeg','image/png','image/webp'])
  ON CONFLICT(id) DO UPDATE SET public=true,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;
  EXECUTE 'DROP POLICY IF EXISTS kinga_product_images_insert ON storage.objects';
  EXECUTE 'DROP POLICY IF EXISTS kinga_product_images_update ON storage.objects';
  EXECUTE 'DROP POLICY IF EXISTS kinga_product_images_delete ON storage.objects';
  EXECUTE $p$CREATE POLICY kinga_product_images_insert ON storage.objects FOR INSERT TO authenticated WITH CHECK(bucket_id='product-images' AND public.kinga_can('catalogue.manage'))$p$;
  EXECUTE $p$CREATE POLICY kinga_product_images_update ON storage.objects FOR UPDATE TO authenticated USING(bucket_id='product-images' AND public.kinga_can('catalogue.manage'))$p$;
  EXECUTE $p$CREATE POLICY kinga_product_images_delete ON storage.objects FOR DELETE TO authenticated USING(bucket_id='product-images' AND public.kinga_can('catalogue.manage'))$p$;
 END IF;
END $$;

COMMIT;
