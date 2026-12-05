import type { Metadata } from "next";
import { redirect } from "next/navigation";
import QRCode from "qrcode";
import { getDb } from "@/lib/db";
import { beginTotpEnrollment } from "@/lib/auth";
import { otpauthUri } from "@/lib/totp";
import { currentSession, passwordStageSession } from "@/lib/server/session";
import { EnrollForm } from "./EnrollForm";

export const metadata: Metadata = { title: "Activar verificación en dos pasos" };

export default async function EnrollPage() {
  const info = await passwordStageSession();
  if (!info) {
    // Recién activado: la sesión ya es completa; el formulario muestra los códigos.
    if (await currentSession()) return <EnrollForm />;
    redirect("/login");
  }
  if (info.user.totp_enabled_at) redirect("/login/verificar");
  const secret = beginTotpEnrollment(getDb(), info.user.id);
  const svg = await QRCode.toString(otpauthUri(secret, info.user.email), { type: "svg", margin: 1, errorCorrectionLevel: "M", color: { dark: "#0f1b2e", light: "#ffffff" } });
  const qr = `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
  return <EnrollForm qr={qr} secret={secret.replace(/(.{4})/g, "$1 ").trim()} name={info.user.name.split(" ")[0]} />;
}
