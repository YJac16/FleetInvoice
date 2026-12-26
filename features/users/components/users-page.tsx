"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { UserPlus, Users } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { AdminQueryGate } from "@/components/admin/admin-loading";
import { BusyButton } from "@/components/ui/busy-button";
import { useOrg } from "@/components/layout/org-context";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { DataTable } from "@/components/shared/data-table";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { FormDialog } from "@/components/forms/form-dialog";
import { SelectField, TextField } from "@/components/forms/form-fields";
import { Button } from "@/components/ui/button";
import {
  inviteSchema,
  roleSchema,
  type InviteValues,
  type RoleValues,
} from "@/features/users/schemas/user";
import { useActiveOrgId } from "@/hooks/use-active-org-id";
import {
  INVITABLE_ROLES,
  ROLE_LABELS,
  type AppRole,
  type InvitableRole,
} from "@/lib/constants";
import {
  activateMember,
  createInvitation,
  listInvitations,
  listMembers,
  resendInvitation,
  revokeInvitation,
  suspendMember,
  updateMemberRole,
} from "@/services/users.service";
import type { Invitation, OrganisationMember } from "@/types";
import { assignableRoles } from "@/lib/entitlements";
import { getErrorMessage } from "@/utils/errors";
import { formatDate } from "@/utils/format";
import { queryKeys } from "@/utils/query";
import { MemberScopesDialog } from "@/features/users/components/member-scopes-dialog";
import {
  memberDisplayEmail,
  memberDisplayName,
} from "@/features/users/lib/member-profile";

type RoleOption = { label: string; value: InvitableRole };

function InviteForm({
  onSubmit,
  submitting,
  roleOptions,
}: {
  onSubmit: (values: InviteValues) => void;
  submitting: boolean;
  roleOptions: RoleOption[];
}) {
  const form = useForm<InviteValues>({
    resolver: zodResolver(inviteSchema),
    defaultValues: { email: "", role: "driver" },
  });

  return (
    <form
      className="space-y-4"
      onSubmit={form.handleSubmit((values) => onSubmit(values))}
    >
      <TextField
        control={form.control}
        name="email"
        label="Email"
        type="email"
        placeholder="colleague@company.com"
      />
      <SelectField
        control={form.control}
        name="role"
        label="Role"
        options={roleOptions}
      />
      <BusyButton type="submit" pending={submitting} pendingLabel="Sending…" className="w-full">
        Send invitation
      </BusyButton>
    </form>
  );
}

function RoleForm({
  initialRole,
  onSubmit,
  submitting,
  roleOptions,
}: {
  initialRole: InvitableRole;
  onSubmit: (values: RoleValues) => void;
  submitting: boolean;
  roleOptions: RoleOption[];
}) {
  const form = useForm<RoleValues>({
    resolver: zodResolver(roleSchema),
    defaultValues: { role: initialRole },
  });

  return (
    <form
      className="space-y-4"
      onSubmit={form.handleSubmit((values) => onSubmit(values))}
    >
      <SelectField
        control={form.control}
        name="role"
        label="Role"
        options={roleOptions}
      />
      <BusyButton type="submit" pending={submitting} pendingLabel="Saving…" className="w-full">
        Update role
      </BusyButton>
    </form>
  );
}

function isInvitableRole(role: AppRole): role is InvitableRole {
  return (INVITABLE_ROLES as readonly string[]).includes(role);
}

/** `embedded` = inside Settings > Organisation: same lists and actions, compact header. */
export function UsersPage({ embedded = false }: { embedded?: boolean } = {}) {
  const { can, entitledModules, isPlatformOwner } = useOrg();
  const organisationId = useActiveOrgId();
  const canManage = can("users:manage");
  const canView = can("users:view");

  // company_manager / employee only when the org has portal / passengers.
  // The server re-checks (createInvitationAction / updateMemberRoleAction).
  const allowedRoles = useMemo(
    () => assignableRoles(INVITABLE_ROLES, isPlatformOwner ? "all" : entitledModules),
    [entitledModules, isPlatformOwner]
  );
  const roleOptions = useMemo<RoleOption[]>(
    () => allowedRoles.map((role) => ({ label: ROLE_LABELS[role], value: role })),
    [allowedRoles]
  );
  const canChangeRole = useCallback(
    (role: AppRole) =>
      isInvitableRole(role) && (allowedRoles as readonly AppRole[]).includes(role),
    [allowedRoles]
  );
  const queryClient = useQueryClient();

  const [inviteOpen, setInviteOpen] = useState(false);
  const [roleMember, setRoleMember] = useState<OrganisationMember | null>(null);
  const [scopeMember, setScopeMember] = useState<OrganisationMember | null>(null);
  const [revokeInvite, setRevokeInvite] = useState<Invitation | null>(null);
  const [resentLink, setResentLink] = useState<string | null>(null);

  const membersQuery = useQuery({
    queryKey: organisationId ? queryKeys.members(organisationId) : ["members", "none"],
    queryFn: () => listMembers(organisationId!),
    enabled: Boolean(organisationId) && canView,
  });

  const invitationsQuery = useQuery({
    queryKey: organisationId
      ? queryKeys.invitations(organisationId)
      : ["invitations", "none"],
    queryFn: () => listInvitations(organisationId!),
    enabled: Boolean(organisationId) && canView,
  });

  const inviteMutation = useMutation({
    mutationFn: (values: InviteValues) =>
      createInvitation({
        organisationId: organisationId!,
        email: values.email,
        role: values.role,
      }),
    onSuccess: async (result) => {
      await queryClient.invalidateQueries({
        queryKey: queryKeys.invitations(organisationId!),
      });
      toast.success(
        `Invitation created and queued for email. Link: ${result.inviteUrl}`
      );
      setInviteOpen(false);
    },
    onError: (error) => toast.error(getErrorMessage(error)),
  });

  const roleMutation = useMutation({
    mutationFn: ({ memberId, role }: { memberId: string; role: AppRole }) =>
      updateMemberRole(memberId, role),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: queryKeys.members(organisationId!),
      });
      toast.success("Role updated");
      setRoleMember(null);
    },
    onError: (error) => toast.error(getErrorMessage(error)),
  });

  const suspendMutation = useMutation({
    mutationFn: (memberId: string) => suspendMember(memberId),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: queryKeys.members(organisationId!),
      });
      toast.success("Member suspended");
    },
    onError: (error) => toast.error(getErrorMessage(error)),
  });

  const activateMutation = useMutation({
    mutationFn: (memberId: string) => activateMember(memberId),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: queryKeys.members(organisationId!),
      });
      toast.success("Member activated");
    },
    onError: (error) => toast.error(getErrorMessage(error)),
  });

  const resendMutation = useMutation({
    mutationFn: (invitationId: string) => {
      // Explicit guard (UI/client side) in addition to database RLS: only users:manage may re-send.
      if (!canManage || (embedded && !can("settings:manage"))) throw new Error("You do not have permission to re-send access.");
      return resendInvitation(invitationId);
    },
    onSuccess: async ({ inviteUrl }) => {
      let copied = false;
      try {
        await navigator.clipboard.writeText(inviteUrl);
        copied = true;
      } catch {
        // clipboard unavailable: the link is shown below
      }
      setResentLink(inviteUrl);
      toast.success(copied ? "Invite link copied. Email queued." : "Email queued. Copy the link shown below.");
    },
    onError: (error) => toast.error(getErrorMessage(error)),
  });

  const revokeMutation = useMutation({
    mutationFn: (invitationId: string) => revokeInvitation(invitationId),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: queryKeys.invitations(organisationId!),
      });
      toast.success("Invitation revoked");
      setRevokeInvite(null);
    },
    onError: (error) => toast.error(getErrorMessage(error)),
  });

  const memberColumns = useMemo<ColumnDef<OrganisationMember, unknown>[]>(
    () => [
      {
        id: "name",
        header: "Name",
        cell: ({ row }) => memberDisplayName(row.original),
      },
      {
        id: "email",
        header: "Email",
        cell: ({ row }) => memberDisplayEmail(row.original),
      },
      {
        accessorKey: "role",
        header: "Role",
        cell: ({ row }) => ROLE_LABELS[row.original.role] ?? row.original.role,
      },
      {
        accessorKey: "status",
        header: "Status",
        cell: ({ row }) => <StatusBadge status={row.original.status} />,
      },
      ...(canManage
        ? [
            {
              id: "actions",
              header: "",
              cell: ({ row }: { row: { original: OrganisationMember } }) => {
                const member = row.original;
                return (
                  <div className="flex flex-wrap justify-end gap-2">
                    {canChangeRole(member.role) ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setRoleMember(member)}
                      >
                        Change role
                      </Button>
                    ) : null}
                    {member.role === "company_manager" ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setScopeMember(member)}
                      >
                        Scopes
                      </Button>
                    ) : null}
                    {member.status === "suspended" ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => activateMutation.mutate(member.id)}
                      >
                        Activate
                      </Button>
                    ) : (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => suspendMutation.mutate(member.id)}
                      >
                        Suspend
                      </Button>
                    )}
                  </div>
                );
              },
            } satisfies ColumnDef<OrganisationMember, unknown>,
          ]
        : []),
    ],
    [canManage, canChangeRole, activateMutation, suspendMutation]
  );

  const invitationColumns = useMemo<ColumnDef<Invitation, unknown>[]>(
    () => [
      { accessorKey: "email", header: "Email" },
      {
        accessorKey: "role",
        header: "Role",
        cell: ({ row }) => ROLE_LABELS[row.original.role] ?? row.original.role,
      },
      {
        accessorKey: "status",
        header: "Status",
        cell: ({ row }) => <StatusBadge status={row.original.status} />,
      },
      {
        accessorKey: "expires_at",
        header: "Expires",
        cell: ({ row }) => formatDate(row.original.expires_at),
      },
      ...(canManage
        ? [
            {
              id: "actions",
              header: "",
              cell: ({ row }: { row: { original: Invitation } }) =>
                row.original.status === "pending" ? (
                  <div className="flex flex-wrap justify-end gap-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="min-h-9"
                      disabled={resendMutation.isPending}
                      onClick={() => resendMutation.mutate(row.original.id)}
                    >
                      Re-send access
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="min-h-9"
                      onClick={() => setRevokeInvite(row.original)}
                    >
                      Revoke
                    </Button>
                  </div>
                ) : null,
            } satisfies ColumnDef<Invitation, unknown>,
          ]
        : []),
    ],
    [canManage, resendMutation]
  );

  if (!organisationId) {
    return (
      <div>
        <PageHeader
          title="Users"
          description="Invite and manage organisation members."
        />
        <EmptyState
          title="Select an organisation"
          description="Choose an organisation from the switcher to manage users."
        />
      </div>
    );
  }

  if (!canView) {
    return (
      <div>
        <PageHeader title="Users" />
        <EmptyState
          title="Access denied"
          description="You do not have permission to view users."
        />
      </div>
    );
  }

  const pendingInvites = (invitationsQuery.data ?? []).filter(
    (invite) => invite.status === "pending"
  );

  const inviteButton = canManage ? (
    <Button className="min-h-11" onClick={() => setInviteOpen(true)}>
      <UserPlus className="size-4" />
      Invite user
    </Button>
  ) : null;

  return (
    <div>
      {embedded ? (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">Invite and manage organisation members.</p>
          {inviteButton}
        </div>
      ) : (
        <PageHeader title="Users" description="Invite and manage organisation members." actions={inviteButton} />
      )}
      {resentLink ? (
        <div className="mb-4 space-y-1 rounded-lg border bg-muted/40 p-3 text-sm" role="status" data-testid="resent-link">
          <p className="font-medium">Invite link</p>
          <p className="break-all font-mono text-xs">{resentLink}</p>
        </div>
      ) : null}

      <section className="mb-10 space-y-4">
        <h2 className="font-sans font-semibold text-xl tracking-tight">Members</h2>
        <AdminQueryGate
          label="Loading members"
          isLoading={membersQuery.isLoading}
          isFetching={membersQuery.isFetching}
          isError={membersQuery.isError}
          data={membersQuery.data}
          error={membersQuery.error}
          onRetry={() => {
            void membersQuery.refetch();
          }}
          rows={4}
        >
          {(membersQuery.data ?? []).length === 0 ? (
            <EmptyState
              icon={Users}
              title="No members yet"
              description="Invite someone to join this organisation."
              actionLabel={canManage ? "Invite user" : undefined}
              onAction={canManage ? () => setInviteOpen(true) : undefined}
            />
          ) : (
            <DataTable columns={memberColumns} data={membersQuery.data ?? []} />
          )}
        </AdminQueryGate>
      </section>

      <section className="space-y-4">
        <h2 className="font-sans font-semibold text-xl tracking-tight">Pending invitations</h2>
        <AdminQueryGate
          label="Loading invitations"
          isLoading={invitationsQuery.isLoading}
          isFetching={invitationsQuery.isFetching}
          isError={invitationsQuery.isError}
          data={invitationsQuery.data}
          error={invitationsQuery.error}
          onRetry={() => {
            void invitationsQuery.refetch();
          }}
          rows={3}
        >
          {pendingInvites.length === 0 ? (
            <EmptyState
              title="No pending invitations"
              description="Sent invitations that are still open will appear here."
            />
          ) : (
            <DataTable columns={invitationColumns} data={pendingInvites} />
          )}
        </AdminQueryGate>
      </section>

      <FormDialog
        open={inviteOpen}
        onOpenChange={setInviteOpen}
        title="Invite user"
        description="They will receive an invite link to join this organisation."
      >
        <InviteForm
          roleOptions={roleOptions}
          submitting={inviteMutation.isPending}
          onSubmit={(values) => inviteMutation.mutate(values)}
        />
      </FormDialog>

      <FormDialog
        open={Boolean(roleMember)}
        onOpenChange={(open) => !open && setRoleMember(null)}
        title="Change role"
      >
        {roleMember && isInvitableRole(roleMember.role) && canChangeRole(roleMember.role) ? (
          <RoleForm
            key={roleMember.id}
            initialRole={roleMember.role}
            roleOptions={roleOptions}
            submitting={roleMutation.isPending}
            onSubmit={(values) =>
              roleMutation.mutate({ memberId: roleMember.id, role: values.role })
            }
          />
        ) : null}
      </FormDialog>

      <ConfirmDialog
        open={Boolean(revokeInvite)}
        onOpenChange={(open) => !open && setRevokeInvite(null)}
        title="Revoke invitation?"
        description="The invite link will stop working."
        confirmLabel="Revoke"
        loading={revokeMutation.isPending}
        onConfirm={() => {
          if (!revokeInvite) return;
          revokeMutation.mutate(revokeInvite.id);
        }}
      />

      <MemberScopesDialog
        open={Boolean(scopeMember)}
        onOpenChange={(open) => !open && setScopeMember(null)}
        member={scopeMember}
        organisationId={organisationId}
      />
    </div>
  );
}
