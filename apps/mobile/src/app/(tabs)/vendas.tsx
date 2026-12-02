import { useQuery } from "@tanstack/react-query";

import {
  View,
  Text,
  FlatList,
  StyleSheet,
  ActivityIndicator,
  RefreshControl,
  TouchableOpacity,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useAuth } from "../../contexts/auth-context";
import { BarberOnTheme } from "../../contexts/theme-context";
import { supabase } from "../../lib/supabase";

interface Order {
  id: string;
  document_number: string;
  status: string;
  total: number | string;
  issued_at: string;
}

function toNumber(v: number | string | null | undefined): number {
  if (v === null || v === undefined || v === "") return 0;
  if (typeof v === "number") return v;
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

export default function VendasScreen() {
  const { activeOrgId } = useAuth();

  async function load() {
    if (!activeOrgId) return [];
    const { data, error } = await supabase
      .from("orders")
      .select("id, document_number, status, total, issued_at")
      .eq("organization_id", activeOrgId)
      .order("issued_at", { ascending: false })
      .limit(50);
    if (error) throw error;
    return (data ?? []) as Order[];
  }

  const {
    data: orders = [],
    isPending: loading,
    isRefetching: refreshing,
    refetch,
    error,
  } = useQuery({ queryKey: ["orders", activeOrgId], queryFn: load, enabled: !!activeOrgId });

  const fmt = (v: number) =>
    new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(v);

  const statusColor: Record<string, string> = {
    draft: BarberOnTheme.colors.textSecondary,
    confirmed: BarberOnTheme.colors.blue,
    preparing: BarberOnTheme.colors.warning,
    completed: BarberOnTheme.colors.success,
    cancelled: BarberOnTheme.colors.error,
  };

  return (
    <SafeAreaView style={styles.container}>
      {error && <Text accessibilityRole="alert">Não foi possível carregar os dados.</Text>}
      <View style={styles.header}>
        <Text style={styles.title}>Vendas</Text>
      </View>

      {loading && orders.length === 0 ? (
        <View style={styles.loader}>
          <ActivityIndicator size="large" color={BarberOnTheme.colors.blue} />
        </View>
      ) : (
        <FlatList
          data={orders}
          keyExtractor={(item) => item.id}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                void refetch();
              }}
            />
          }
          contentContainerStyle={styles.listContent}
          ListEmptyComponent={
            <View style={styles.emptyBox}>
              <Text style={styles.emptyText}>Nenhum pedido encontrado.</Text>
            </View>
          }
          renderItem={({ item }) => (
            <TouchableOpacity style={styles.card} activeOpacity={0.7}>
              <View style={styles.cardHeader}>
                <Text style={styles.cardName}>{item.document_number}</Text>
                <Text
                  style={[
                    styles.statusBadge,
                    { color: statusColor[item.status] ?? BarberOnTheme.colors.textSecondary },
                  ]}
                >
                  {item.status}
                </Text>
              </View>
              <Text style={styles.cardValue}>{fmt(toNumber(item.total))}</Text>
              <Text style={styles.cardDate}>
                {new Date(item.issued_at).toLocaleDateString("pt-BR")}
              </Text>
            </TouchableOpacity>
          )}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: BarberOnTheme.colors.bg },
  header: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 12 },
  title: { fontSize: 22, fontWeight: "700", color: BarberOnTheme.colors.dark },
  loader: { flex: 1, justifyContent: "center", alignItems: "center" },
  listContent: { padding: 16, gap: 10 },
  card: {
    backgroundColor: "#FFFFFF",
    borderRadius: BarberOnTheme.radius.md,
    padding: 14,
    borderWidth: 1,
    borderColor: BarberOnTheme.colors.border,
  },
  cardHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  cardName: { fontSize: 15, fontWeight: "600", color: BarberOnTheme.colors.dark },
  statusBadge: { fontSize: 11, fontWeight: "600", textTransform: "uppercase" },
  cardValue: { fontSize: 16, fontWeight: "700", color: BarberOnTheme.colors.dark, marginTop: 6 },
  cardDate: { fontSize: 12, color: BarberOnTheme.colors.textSecondary, marginTop: 4 },
  emptyBox: { padding: 32, alignItems: "center" },
  emptyText: { fontSize: 13, color: BarberOnTheme.colors.textSecondary },
});
