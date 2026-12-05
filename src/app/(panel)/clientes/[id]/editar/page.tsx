import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getDb } from "@/lib/db";
import { getClient } from "@/lib/clients";
import { listPlans } from "@/lib/plans";
import { requireUser } from "@/lib/server/session";
import { ActionForm, SubmitButton } from "@/components/forms";
import { Card, PageHeader } from "@/components/ui";
import { ClientFields } from "@/components/ClientFields";
import { updateClientAction } from "../../../actions";

export const metadata: Metadata = { title: "Editar cliente" };

export default async function EditClientPage({ params }: { params: Promise<{ id: string }> }) {
  await requireUser();
  const id = Number((await params).id);
  const db = getDb();
  const c = Number.isSafeInteger(id) ? getClient(db, id) : undefined;
  if (!c) notFound();
  return (
    <>
      <PageHeader title={`Editar ${c.name}`} back={{ href: `/clientes/${c.id}`, label: c.name }} />
      <Card className="max-w-3xl">
        <ActionForm action={updateClientAction.bind(null, c.id)}>
          <ClientFields plans={listPlans(db, true)} c={c} />
          <div className="mt-6 flex justify-end gap-2 border-t border-line pt-5">
            <SubmitButton>Guardar cambios</SubmitButton>
          </div>
        </ActionForm>
      </Card>
    </>
  );
}
