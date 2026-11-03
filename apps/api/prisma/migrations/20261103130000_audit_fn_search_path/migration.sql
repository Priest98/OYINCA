-- Supabase security advisor 0011: pin the trigger function's search_path so
-- it can't be redirected by a role-level search_path change. The body only
-- raises an exception and references no objects, so an empty path is safe.
ALTER FUNCTION public.audit_log_append_only() SET search_path = '';
