import { pageMeta } from "@/components/seo/JsonLd";

export const metadata = pageMeta("Profil", "Profil mahasiswa untuk konteks AI dan sampul dokumen.", "/profil", { index: false });

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
