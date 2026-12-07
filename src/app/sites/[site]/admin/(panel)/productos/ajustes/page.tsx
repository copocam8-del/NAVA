import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/panel/panel-ui";
import { requirePermission } from "@/lib/auth";
import { loadShopSettings } from "@/lib/shop-panel";
import { serverSupabase } from "@/lib/supabase/server";
import { ShopTabs } from "../shop-tabs";
import { ShopSettingsForm } from "./settings-form";

export const metadata: Metadata = { title: "Ajustes de la tienda" };

export default async function ShopSettingsPage({ params }: PageProps<"/sites/[site]/admin/productos/ajustes">) {
  const { site } = await params;
  const ctx = await requirePermission(site, "shop.manage", "/admin/productos/ajustes");
  const supabase = await serverSupabase();
  const [settings, { data: ts }] = await Promise.all([
    loadShopSettings(ctx),
    supabase.from("tenant_settings").select("payments_connected, mercadopago_enabled, transfer_enabled").eq("tenant_id", ctx.tenantId).maybeSingle(),
  ]);
  if (!settings) notFound();
  return (
    <>
      <PageHeader title="Ajustes de la tienda" description="Prender la tienda, formas de entrega y envío." />
      <ShopTabs ctx={ctx} active="ajustes" />
      <div className="glass rounded-[1.1rem] p-5">
        <ShopSettingsForm s={settings} currency={ctx.studio.currency} paymentsConnected={Boolean(ts && ((ts.mercadopago_enabled && ts.payments_connected) || ts.transfer_enabled))} />
      </div>
    </>
  );
}
