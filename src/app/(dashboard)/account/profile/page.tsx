import type { Metadata } from "next";
import { Badge } from "@/components/ui/badge";
import { PageHeader } from "@/components/layout/page-header";
import { ProfileIdentityForm } from "@/features/profile/components/profile-identity-form";
import { ProfilePrivacyForm } from "@/features/profile/components/profile-privacy-form";
import { getProfilePageData } from "@/features/profile/queries";

export const metadata: Metadata = {
  title: "Profil & Privasi · KosMate",
  description:
    "Kelola nama tampilan akun, nomor telepon, informasi pembayaran, dan kebijakan privasi KosMate Anda.",
};

export default async function ProfilePage() {
  const profile = await getProfilePageData();

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Pengaturan Akun Global"
        title="Profil & Privasi"
        description="Kelola identitas tampilan serta siapa saja anggota aktif satu kos yang dapat melihat kontak dan informasi pembayaran Anda."
        actions={<Badge variant="sage">Avatar Inisial · MVP</Badge>}
      />

      <ProfileIdentityForm
        initialFullName={profile.fullName}
        email={profile.email}
        emailConfirmedAt={profile.emailConfirmedAt}
        createdAt={profile.createdAt}
        updatedAt={profile.updatedAt}
      />

      <ProfilePrivacyForm
        initialPhone={profile.phone}
        initialPaymentInfo={profile.paymentInfo}
        initialPhoneVisibility={profile.phoneVisibility}
        initialPaymentInfoVisibility={profile.paymentInfoVisibility}
        privacyUpdatedAt={profile.privacyUpdatedAt}
      />
    </div>
  );
}
