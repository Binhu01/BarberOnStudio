"use client";
import { Download } from "lucide-react";
import { csvCell } from "@/lib/csv";

export function MovementsExportButton({ rows }: { rows: (string | number | null)[][] }) {
  function download() {
    const header = ["Data", "Tipo", "Produto", "Variante", "Quantidade", "Depósito", "Motivo", "Usuário"];
    const csv = "\uFEFF" + [header, ...rows].map(row => row.map(csvCell).join(";")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "movimentacoes-" + new Date().toISOString().slice(0, 10) + ".csv";
    document.body.append(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }
  return <button type="button" onClick={download} disabled={!rows.length} title="Exportar movimentações desta página" className="inline-flex items-center gap-2 border border-barber-border text-barber-light rounded-lg px-4 py-2 hover:bg-barber-dark/50 transition-colors disabled:opacity-50"><Download className="w-4 h-4" />Exportar</button>;
}
