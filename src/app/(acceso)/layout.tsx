import MarcaZyntell from "@/components/MarcaZyntell";

export default function AccesoLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center px-4 py-10">
      <div className="mb-6 flex items-center gap-3">
        <MarcaZyntell size={44} />
        <div>
          <div className="tecnica text-xl font-extrabold leading-none text-ink">Zyntell</div>
          <div className="rotulo mt-1">Administración</div>
        </div>
      </div>
      <div className="tarjeta w-full max-w-[26rem] p-6 sm:p-7">{children}</div>
      <p className="mt-6 text-center text-xs text-ink-faint">Acceso solo para el equipo de Zyntell.</p>
    </main>
  );
}
