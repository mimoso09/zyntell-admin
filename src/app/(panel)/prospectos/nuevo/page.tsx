import type { Metadata } from "next";
import { getDb } from "@/lib/db";
import { listPlans } from "@/lib/plans";
import { requireUser } from "@/lib/server/session";
import { ActionForm, SubmitButton } from "@/components/forms";
import { Card, PageHeader } from "@/components/ui";
import { ProspectFields } from "@/components/ProspectFields";
import { createProspectAction } from "../../actions";

export const metadata: Metadata = { title: "Nuevo prospecto" };

export default async function NewProspectPage() {
  await requireUser();
  return (
    <>
      <PageHeader title="Nuevo prospecto" back={{ href: "/prospectos", label: "Prospectos" }} />
      <Card className="max-w-3xl">
        <ActionForm action={createProspectAction}>
          <ProspectFields plans={listPlans(getDb())} />
          <div className="mt-6 flex justify-end border-t border-line pt-5"><SubmitButton>Guardar prospecto</SubmitButton></div>
        </ActionForm>
      </Card>
    </>
  );
}
