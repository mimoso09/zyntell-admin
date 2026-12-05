import { Bell, Bot, LayoutDashboard, Receipt, ScrollText, Settings, Target, Users, Wallet } from "lucide-react";

/** Menú del panel (lo usan la barra lateral, la barra inferior y «Más»). */
export const NAV = [
  { href: "/", label: "Resumen", icon: LayoutDashboard },
  { href: "/clientes", label: "Clientes", icon: Users },
  { href: "/cobranza", label: "Cobranza", icon: Wallet },
  { href: "/gastos", label: "Gastos", icon: Receipt },
  { href: "/prospectos", label: "Prospectos", icon: Target },
  { href: "/bots", label: "Bots", icon: Bot },
  { href: "/avisos", label: "Avisos", icon: Bell },
  { href: "/bitacora", label: "Bitácora", icon: ScrollText },
  { href: "/ajustes", label: "Ajustes", icon: Settings },
] as const;

/** Los que van en la barra inferior del celular. */
export const MOBILE_NAV = ["/", "/clientes", "/cobranza", "/prospectos"];
