"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const STAFF_ITEMS = [
  { label: "Inicio", href: "/dashboard", icon: "🏠" },
  { label: "Alumnos", href: "/dashboard/alumnos", icon: "👥" },
  { label: "Asistencia", href: "/dashboard/asistencias", icon: "✅" },
  { label: "Pagos", href: "/dashboard/finanzas", icon: "💲" },
  { label: "Más", href: "/dashboard/mas", icon: "☰" },
];

const APODERADO_ITEMS = [
  { label: "Inicio", href: "/dashboard", icon: "🏠" },
  { label: "Mis Hijos", href: "/dashboard/mis-hijos", icon: "👨‍👩‍👧" },
  { label: "Pagos", href: "/dashboard/finanzas", icon: "💲" },
  { label: "Calendario", href: "/dashboard/calendario", icon: "📅" },
  { label: "Más", href: "/dashboard/mas", icon: "☰" },
];

export function BottomNav({ rol }: { rol?: "director" | "admin" | "entrenador" | "apoderado" }) {
  const pathname = usePathname();
  const items = rol === "apoderado" ? APODERADO_ITEMS : STAFF_ITEMS;
  return (
    <nav className="fixed inset-x-0 bottom-0 z-20 flex border-t border-neutral-200 bg-white md:hidden">
      {items.map((item) => {
        const active =
          item.href === "/dashboard"
            ? pathname === "/dashboard"
            : pathname.startsWith(item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            className={`flex flex-1 flex-col items-center gap-0.5 py-2 text-[11px] ${
              active ? "text-primary-600" : "text-neutral-500"
            }`}
          >
            <span className="text-base">{item.icon}</span>
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
