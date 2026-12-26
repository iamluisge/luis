-- Winkel: permisos del servidor para enviar los avisos (prefacturas, rutas, apartados, productos que
-- volvieron y problemas reportados). Solo las tablas y columnas que usa.
-- Va después de 20261226200000_news_center.sql. Se puede repetir sin problema.
begin;

grant usage on schema public to service_role;
grant select on public.customer_orders, public.customers, public.profiles, public.stock_alerts,
  public.inventory_variants, public.inventory_products, public.problem_reports to service_role;
grant update (route_whatsapp_on, route_contacted_on, route_notified_on, reminded_at) on public.customer_orders to service_role;
grant update (inactivity_whatsapp_at, inactivity_email_at) on public.customers to service_role;
grant update (emailed_at) on public.stock_alerts to service_role;
grant update (notified_at) on public.problem_reports to service_role;
grant execute on function public.order_receipt(uuid) to service_role;

commit;
select 'LISTO: permisos de avisos instalados' as resultado;
