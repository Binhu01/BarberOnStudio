export function formatComandaNumber(comanda: { comanda_number: number | null; id: string }): string {
  return `#${comanda.comanda_number == null
    ? comanda.id.slice(0, 8)
    : String(comanda.comanda_number).padStart(3, "0")}`;
}
