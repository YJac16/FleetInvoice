import { mergeOrgSettings } from "@/features/settings/lib/org-settings-merge";
import { createClient } from "@/lib/supabase/client";
import { writeAuditLog } from "@/services/audit.service";
import type { Organisation } from "@/types";
import { slugify } from "@/utils/format";

export async function listOrganisations(): Promise<Organisation[]> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("organisations")
    .select("*")
    .is("deleted_at", null)
    .order("name");
  if (error) throw error;
  return (data ?? []) as Organisation[];
}

export async function createOrganisation(input: {
  name: string;
  slug?: string;
}): Promise<Organisation> {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const slug = input.slug?.trim() || slugify(input.name);
  const { data, error } = await supabase
    .from("organisations")
    .insert({
      name: input.name.trim(),
      slug,
      created_by: user?.id ?? null,
    })
    .select("*")
    .single();
  if (error) throw error;

  if (user?.id) {
    const { error: memberError } = await supabase
      .from("organisation_members")
      .insert({
        organisation_id: data.id,
        user_id: user.id,
        role: "organisation_admin",
        status: "active",
        created_by: user.id,
      });
    if (memberError) {
      console.warn(memberError.message);
    }
  }

  try {
    await writeAuditLog({
      organisationId: data.id,
      action: "organisation.created",
      entityType: "organisation",
      entityId: data.id,
      metadata: { name: data.name, slug: data.slug },
    });
  } catch {
    // best-effort
  }

  return data as Organisation;
}

export async function updateOrganisation(
  id: string,
  input: Partial<
    Pick<Organisation, "name" | "slug" | "logo_url" | "status" | "settings">
  >
): Promise<Organisation> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("organisations")
    .update(input)
    .eq("id", id)
    .is("deleted_at", null)
    .select("*")
    .single();
  if (error) throw error;

  try {
    await writeAuditLog({
      organisationId: id,
      action: "organisation.updated",
      entityType: "organisation",
      entityId: id,
      metadata: input as Record<string, unknown>,
    });
  } catch {
    // best-effort
  }

  return data as Organisation;
}

export async function softDeleteOrganisation(id: string): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase
    .from("organisations")
    .update({ deleted_at: new Date().toISOString(), status: "inactive" })
    .eq("id", id);
  if (error) throw error;

  try {
    await writeAuditLog({
      organisationId: id,
      action: "organisation.deleted",
      entityType: "organisation",
      entityId: id,
    });
  } catch {
    // best-effort
  }
}

export async function getOrganisation(
  id: string
): Promise<Organisation | null> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("organisations")
    .select("*")
    .eq("id", id)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) throw error;
  return data as Organisation | null;
}

/**
 * Organisation row with invoice banking restored through the safe path
 * (00118). Only call with canReadBanking for platform owner, organisation_admin
 * and manager; everyone else gets the row with no banking. An RPC error or NULL
 * means no bank details, never a fallback to organisations.settings.
 */
export async function getOrganisationWithBanking(
  id: string,
  canReadBanking: boolean
): Promise<Organisation | null> {
  const org = await getOrganisation(id);
  if (!org) return null;
  let rpc: unknown = null;
  if (canReadBanking) {
    const supabase = createClient();
    const { data, error } = await supabase.rpc("settings_get_org_settings", {
      p_organisation_id: id,
    });
    rpc = error ? null : data;
  }
  return { ...org, settings: mergeOrgSettings(org.settings, rpc) } as Organisation;
}

export async function updateOrgProfile(id: string, name: string): Promise<void> {
  const { error } = await createClient().rpc("settings_update_org_profile", {
    p_organisation_id: id,
    p_name: name,
  });
  if (error) throw error;
}

export async function updateOrgLogo(id: string, logoUrl: string | null): Promise<void> {
  const { error } = await createClient().rpc("settings_update_org_logo", {
    p_organisation_id: id,
    p_logo_url: logoUrl,
  });
  if (error) throw error;
}

export async function updateInvoicePrint(
  id: string,
  invoicePrint: Record<string, unknown>,
  supplier: Record<string, unknown>
): Promise<void> {
  const { error } = await createClient().rpc("settings_update_invoice_print", {
    p_organisation_id: id,
    p_invoice_print: invoicePrint,
    p_supplier: supplier,
  });
  if (error) throw error;
}

export async function updateInvoiceBanking(
  id: string,
  banking: Record<string, unknown>,
  ownerTag: string | null = null
): Promise<void> {
  const { error } = await createClient().rpc("settings_update_invoice_banking", {
    p_organisation_id: id,
    p_banking: banking,
    p_owner_tag: ownerTag,
  });
  if (error) throw error;
}
