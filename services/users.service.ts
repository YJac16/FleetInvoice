import {
  createInvitationAction,
  hydrateMemberProfiles,
  updateMemberRoleAction,
} from "@/features/users/actions";
import {
  attachMemberProfiles,
  normalizeProfileEmbed,
  type MemberProfile,
} from "@/features/users/lib/member-profile";
import type { AppRole } from "@/lib/constants";
import { ROLE_LABELS } from "@/lib/constants";
import { env } from "@/lib/env";
import { buildInvitationEmail } from "@/lib/notifications/invitation-email";
import { createClient } from "@/lib/supabase/client";
import { writeAuditLog } from "@/services/audit.service";
import { enqueueNotification } from "@/services/notifications.service";
import type { Invitation, OrganisationMember } from "@/types";

export async function listMembers(
  organisationId: string
): Promise<OrganisationMember[]> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("organisation_members")
    .select(
      "*, profiles:user_id (id, email, full_name, avatar_url, phone)"
    )
    .eq("organisation_id", organisationId)
    .is("deleted_at", null)
    .order("created_at", { ascending: false });
  if (error) throw error;

  const members = ((data ?? []) as OrganisationMember[]).map((member) => ({
    ...member,
    profiles: normalizeProfileEmbed(member.profiles),
  }));

  const missingIds = members
    .filter((member) => !member.profiles)
    .map((member) => member.user_id);
  if (missingIds.length === 0) return members;

  const extras: MemberProfile[] = [];
  try {
    extras.push(
      ...(await hydrateMemberProfiles(organisationId, missingIds))
    );
  } catch {
    // Service-role hydrate is best-effort; ops-table fallback still runs.
  }

  const stillMissing = missingIds.filter(
    (id) => !extras.some((profile) => profile.id === id)
  );
  if (stillMissing.length > 0) {
    extras.push(
      ...(await listLinkedOpsProfiles(organisationId, stillMissing))
    );
  }

  return attachMemberProfiles(members, extras);
}

async function listLinkedOpsProfiles(
  organisationId: string,
  userIds: string[]
): Promise<MemberProfile[]> {
  if (userIds.length === 0) return [];
  const supabase = createClient();
  const [drivers, employees] = await Promise.all([
    supabase
      .from("drivers")
      .select("profile_id, full_name, email")
      .eq("organisation_id", organisationId)
      .in("profile_id", userIds)
      .is("deleted_at", null),
    supabase
      .from("employees")
      .select("profile_id, full_name, email")
      .eq("organisation_id", organisationId)
      .in("profile_id", userIds)
      .is("deleted_at", null),
  ]);

  const byId = new Map<string, MemberProfile>();
  for (const row of [
    ...(drivers.data ?? []),
    ...(employees.data ?? []),
  ] as Array<{
    profile_id: string | null;
    full_name: string | null;
    email: string | null;
  }>) {
    if (!row.profile_id || byId.has(row.profile_id)) continue;
    byId.set(row.profile_id, {
      id: row.profile_id,
      email: row.email,
      full_name: row.full_name,
      avatar_url: null,
      phone: null,
    });
  }
  return [...byId.values()];
}

export async function updateMemberRole(
  memberId: string,
  role: AppRole
): Promise<void> {
  const result = await updateMemberRoleAction({ memberId, role });
  if (!result.ok) throw new Error(result.message);
  const data = result.data;

  try {
    await writeAuditLog({
      organisationId: data.organisation_id,
      action: "member.role_updated",
      entityType: "organisation_member",
      entityId: memberId,
      metadata: { role },
    });
  } catch {
    // Audit is best-effort; never block the primary mutation.
  }
}

export async function suspendMember(memberId: string): Promise<void> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("organisation_members")
    .update({ status: "suspended" })
    .eq("id", memberId)
    .select("id, organisation_id")
    .single();
  if (error) throw error;

  try {
    await writeAuditLog({
      organisationId: data.organisation_id,
      action: "member.suspended",
      entityType: "organisation_member",
      entityId: memberId,
    });
  } catch {
    // best-effort
  }
}

export async function activateMember(memberId: string): Promise<void> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("organisation_members")
    .update({ status: "active" })
    .eq("id", memberId)
    .select("id, organisation_id")
    .single();
  if (error) throw error;

  try {
    await writeAuditLog({
      organisationId: data.organisation_id,
      action: "member.activated",
      entityType: "organisation_member",
      entityId: memberId,
    });
  } catch {
    // best-effort
  }
}

export async function listInvitations(
  organisationId: string
): Promise<Invitation[]> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("invitations")
    .select("*")
    .eq("organisation_id", organisationId)
    .is("deleted_at", null)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as Invitation[];
}

export async function createInvitation(input: {
  organisationId: string;
  email: string;
  role: AppRole;
}): Promise<Invitation & { inviteUrl: string }> {
  const result = await createInvitationAction(input);
  if (!result.ok) throw new Error(result.message);
  const row = result.data;
  const supabase = createClient();
  const inviteUrl = `${env.NEXT_PUBLIC_APP_URL}/invite/${row.token}`;

  const { data: org } = await supabase
    .from("organisations")
    .select("name")
    .eq("id", input.organisationId)
    .maybeSingle();

  const organisationName = org?.name ?? "your organisation";
  const roleLabel = ROLE_LABELS[input.role] ?? input.role;
  const emailContent = buildInvitationEmail({
    organisationName,
    inviteUrl,
    roleLabel,
  });

  try {
    await enqueueNotification({
      organisationId: input.organisationId,
      channel: "email",
      recipient: input.email,
      subject: emailContent.subject,
      body: emailContent.body,
      templateKey: "invitation",
      payload: {
        invitation_id: row.id,
        invite_url: inviteUrl,
        role: input.role,
      },
    });
  } catch {
    // Invite row exists; email enqueue is best-effort.
  }

  try {
    await writeAuditLog({
      organisationId: input.organisationId,
      action: "invitation.created",
      entityType: "invitation",
      entityId: row.id,
      metadata: { email: input.email, role: input.role },
    });
  } catch {
    // best-effort
  }

  return { ...row, inviteUrl };
}

/**
 * Re-send access for a pending invite: same link again (the token never changes and is never logged),
 * and a fresh email row queued in notification_outbox. Whether it is actually sent is the outbox
 * processor's call (it only sends where email is configured; the demo sends none).
 */
export async function resendInvitation(invitationId: string): Promise<{ inviteUrl: string }> {
  const supabase = createClient();
  const { data: inv, error } = await supabase
    .from("invitations")
    .select("id, organisation_id, email, role, token, status, expires_at")
    .eq("id", invitationId)
    .single();
  if (error) throw error;
  if (inv.status !== "pending") throw new Error("Only pending invitations can be re-sent");
  if (inv.expires_at && Date.parse(inv.expires_at) < Date.now()) throw new Error("This invitation has expired. Revoke it and invite again.");
  const inviteUrl = `${env.NEXT_PUBLIC_APP_URL}/invite/${inv.token}`;
  const { data: org } = await supabase.from("organisations").select("name").eq("id", inv.organisation_id).maybeSingle();
  const content = buildInvitationEmail({
    organisationName: org?.name ?? "your organisation",
    inviteUrl,
    roleLabel: ROLE_LABELS[inv.role as AppRole] ?? inv.role,
  });
  try {
    await enqueueNotification({
      organisationId: inv.organisation_id,
      channel: "email",
      recipient: inv.email,
      subject: content.subject,
      body: content.body,
      templateKey: "invitation",
      payload: { invitation_id: inv.id, invite_url: inviteUrl, role: inv.role, resend: true },
    });
  } catch {
    // link still works; queueing is best-effort
  }
  try {
    await writeAuditLog({ organisationId: inv.organisation_id, action: "invitation.resent", entityType: "invitation", entityId: inv.id, metadata: { role: inv.role } });
  } catch {
    // best-effort
  }
  return { inviteUrl };
}

export async function revokeInvitation(invitationId: string): Promise<void> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("invitations")
    .update({ status: "revoked" })
    .eq("id", invitationId)
    .select("id, organisation_id")
    .single();
  if (error) throw error;

  try {
    await writeAuditLog({
      organisationId: data.organisation_id,
      action: "invitation.revoked",
      entityType: "invitation",
      entityId: invitationId,
    });
  } catch {
    // best-effort
  }
}
