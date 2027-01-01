import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, MailPlus, Phone, ShieldCheck, Users, Wallet } from "lucide-react";
import { AvatarInitials } from "@/components/ui/avatar-initials";
import { Badge } from "@/components/ui/badge";
import { Surface } from "@/components/ui/surface";
import { EmptyState } from "@/components/feedback/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { HOUSEHOLD_ROLE_LABELS, type InvitationStatus } from "@/domain";
import { CreateInvitationForm } from "@/features/households/components/create-invitation-form";
import { RevokeInvitationButton } from "@/features/households/components/revoke-invitation-button";
import { buildHouseholdPath } from "@/features/households/constants";
import { getHouseholdMembersAndInvitationsPageData } from "@/features/households/invitation-queries";

export const metadata: Metadata = {
  title: "Anggota & Undangan · KosMate",
  description:
    "Kelola daftar anggota dan undangan penghuni kelompok kos Anda.",
};

type Params = Promise<{ householdId: string }>;

const INVITATION_STATUS_META: Record<
  InvitationStatus,
  { label: string; variant: "forest" | "sage" | "success" | "warning" | "danger" | "neutral" }
> = {
  pending: { label: "Menunggu", variant: "warning" },
  accepted: { label: "Sudah Digunakan", variant: "success" },
  revoked: { label: "Dicabut", variant: "danger" },
  expired: { label: "Kedaluwarsa", variant: "neutral" },
};

function formatDate(iso: string, timeZone: string, withTime = false): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
    ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}),
    timeZone,
  }).format(date);
}

export default async function HouseholdMembersPage({
  params,
}: {
  params: Params;
}) {
  const { householdId } = await params;
  const data = await getHouseholdMembersAndInvitationsPageData(householdId);
  const { context, members, invitations } = data;
  const isAdmin = context.membership.role === "admin";
  const overviewPath = buildHouseholdPath(context.household.id);
  const activeMembers = members.filter((m) => m.status === "active");
  const inactiveMembers = members.filter((m) => m.status === "inactive");

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Link
          href={overviewPath}
          className="inline-flex items-center gap-1.5 font-medium text-ink-secondary transition-colors hover:text-ink"
        >
          <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.75} />
          Ringkasan {context.household.name}
        </Link>
        <span className="text-ink-muted">/</span>
        <span className="font-semibold text-ink">Anggota &amp; Undangan</span>
      </div>

      <PageHeader
        eyebrow={context.household.name}
        title="Anggota & Undangan"
        description="Lihat daftar penghuni aktif beserta informasi kontak sesuai kebijakan privasi masing-masing anggota."
        actions={
          <Badge variant={isAdmin ? "forest" : "sage"}>
            {HOUSEHOLD_ROLE_LABELS[context.membership.role]} Aktif
          </Badge>
        }
      />

      {/* Member Directory */}
      <Surface className="overflow-hidden">
        <div className="flex items-center justify-between border-b border-border px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-forest-subtle text-forest">
              <Users className="h-4 w-4" strokeWidth={1.75} />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-ink">
                Direktori Anggota ({activeMembers.length} aktif)
              </h2>
              <p className="text-[11px] text-ink-muted">
                Nomor telepon &amp; info pembayaran otomatis dimasking oleh RPC
                database.
              </p>
            </div>
          </div>
        </div>

        <ul className="divide-y divide-border">
          {activeMembers.map((member) => (
            <li
              key={member.userId}
              className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex min-w-0 items-center gap-3">
                <AvatarInitials fullName={member.fullName} size="md" />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="truncate text-sm font-semibold text-ink">
                      {member.fullName}
                    </p>
                    <Badge variant={member.role === "admin" ? "forest" : "sage"}>
                      {HOUSEHOLD_ROLE_LABELS[member.role]}
                    </Badge>
                    {member.userId === context.userId ? (
                      <span className="text-[11px] font-medium text-ink-muted">
                        (Anda)
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-0.5 text-[11px] text-ink-muted">
                    Bergabung{" "}
                    {formatDate(member.joinedAt, context.household.timezone)}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-secondary sm:justify-end">
                <span className="inline-flex items-center gap-1.5">
                  <Phone className="h-3.5 w-3.5 text-ink-muted" strokeWidth={1.75} />
                  {member.phone ?? (
                    <span className="text-ink-muted">Privat</span>
                  )}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Wallet className="h-3.5 w-3.5 text-ink-muted" strokeWidth={1.75} />
                  {member.paymentInfo ?? (
                    <span className="text-ink-muted">Tidak ditampilkan</span>
                  )}
                </span>
              </div>
            </li>
          ))}
        </ul>

        {inactiveMembers.length > 0 ? (
          <div className="border-t border-border bg-muted/40 px-5 py-3 text-[11px] text-ink-muted">
            Terdapat {inactiveMembers.length} riwayat mantan penghuni nonaktif
            (kontak &amp; info pembayaran selalu disembunyikan).
          </div>
        ) : null}
      </Surface>

      {/* Invitations Section */}
      {isAdmin ? (
        <div className="grid gap-6 lg:grid-cols-5">
          <Surface className="p-5 sm:p-6 lg:col-span-2">
            <div className="mb-4 flex items-start gap-3 border-b border-border pb-4">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-forest-subtle text-forest">
                <MailPlus className="h-4 w-4" strokeWidth={1.75} />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-ink">
                  Buat Undangan Baru
                </h2>
                <p className="mt-0.5 text-[11px] text-ink-secondary">
                  Kirim kode atau tautan sekali pakai kepada penghuni kos baru.
                </p>
              </div>
            </div>

            <CreateInvitationForm
              key={context.household.id}
              householdId={context.household.id}
            />
          </Surface>

          <Surface className="overflow-hidden lg:col-span-3">
            <div className="border-b border-border px-5 py-4">
              <h2 className="text-sm font-semibold text-ink">
                Riwayat Undangan ({invitations.length})
              </h2>
              <p className="mt-0.5 text-[11px] text-ink-muted">
                Hanya menampilkan petunjuk kode termask; token penuh &amp; hash
                tidak pernah diekspos.
              </p>
            </div>

            {invitations.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  icon={MailPlus}
                  title="Belum ada undangan"
                  description="Buat undangan baru di panel samping untuk mengajak penghuni bergabung ke kelompok kos ini."
                />
              </div>
            ) : (
              <ul className="divide-y divide-border">
                {invitations.map((inv) => {
                  const statusMeta = INVITATION_STATUS_META[inv.effectiveStatus];
                  const canRevoke = inv.effectiveStatus === "pending";
                  return (
                    <li
                      key={inv.id}
                      className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-start sm:justify-between"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <code className="font-mono text-xs font-semibold text-ink">
                            {inv.codeHint}
                          </code>
                          <Badge variant={statusMeta.variant}>
                            {statusMeta.label}
                          </Badge>
                          <Badge variant="neutral">
                            {HOUSEHOLD_ROLE_LABELS[inv.role]}
                          </Badge>
                        </div>

                        <p className="text-xs text-ink-secondary">
                          {inv.invitedEmail ? (
                            <>
                              Khusus:{" "}
                              <span className="font-medium text-ink">
                                {inv.invitedEmail}
                              </span>
                            </>
                          ) : (
                            "Terbuka untuk 1 penerima pertama"
                          )}
                        </p>

                        <p className="text-[11px] text-ink-muted">
                          Dibuat{" "}
                          {formatDate(
                            inv.createdAt,
                            context.household.timezone,
                            true
                          )}{" "}
                          · Berlaku s.d.{" "}
                          {formatDate(
                            inv.expiresAt,
                            context.household.timezone,
                            true
                          )}
                        </p>
                      </div>

                      {canRevoke ? (
                        <div className="shrink-0">
                          <RevokeInvitationButton
                            key={`${context.household.id}:${inv.id}`}
                            householdId={context.household.id}
                            invitationId={inv.id}
                          />
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </Surface>
        </div>
      ) : (
        <Surface className="flex items-start gap-3 p-5 text-xs text-ink-secondary">
          <ShieldCheck
            className="mt-0.5 h-4 w-4 shrink-0 text-forest"
            strokeWidth={1.75}
          />
          <div>
            <p className="font-semibold text-ink">
              Pengelolaan undangan khusus Admin
            </p>
            <p className="mt-0.5 leading-relaxed text-ink-muted">
              Hanya Admin aktif kelompok kos yang dapat melihat daftar undangan,
              membuat tautan undangan baru, atau mencabut undangan yang masih
              berlaku.
            </p>
          </div>
        </Surface>
      )}
    </div>
  );
}
