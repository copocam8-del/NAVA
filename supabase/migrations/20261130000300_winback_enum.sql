-- =====================================================================
-- Email «Te extrañamos» (1/2): tipo nuevo de email. Va aparte porque PostgreSQL no deja usar un
-- valor de enum recién agregado en la misma transacción (la 2/2 lo usa en un índice y un check).
-- =====================================================================
alter type public.email_kind add value if not exists 'winback';
