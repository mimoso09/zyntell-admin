import type { Metadata } from "next";
import { getDb } from "@/lib/db";
import { listPlans } from "@/lib/plans";
import { requireUser } from "@/lib/server/session";
import { ActionForm, SubmitButton } from "@/components/forms";
import { Card, PageHeader } from "@/components/ui";
import { ClientFields } from "@/components/ClientFields";
import { createClientAction } from "../../actions";

export const metadata: Metadata = { title: "Nuevo cliente" };

export default async function NewClientPage() {
  await requireUser();
  const plans = listPlans(getDb());
  return (
    <>
      <PageHeader title="Nuevo cliente" subtitle="Empieza en «En implementación». Lo activas cuando el bot quede entregado." back={{ href: "/clientes", label: "Clientes" }} />
      <Card className="max-w-3xl">
        <ActionForm action={createClientAction}>
          <ClientFields plans={plans} />
          <div className="mt-6 flex justify-end gap-2 border-t border-line pt-5">
            <SubmitButton>Guardar cliente</SubmitButton>
          </div>
        </ActionForm>
      </Card>
    </>
  );
}
