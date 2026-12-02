import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import {
  View,
  Text,
  FlatList,
  StyleSheet,
  ActivityIndicator,
  RefreshControl,
  TextInput,
  TouchableOpacity,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useAuth } from "../../contexts/auth-context";
import { BarberOnTheme } from "../../contexts/theme-context";
import { supabase } from "../../lib/supabase";

interface Customer {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  status: "active" | "inactive";
}

export default function ClientesScreen() {
  const { activeOrgId } = useAuth();
  const [search, setSearch] = useState("");

  async function load() {
    if (!activeOrgId) return [];
    let query = supabase
      .from("customers")
      .select("id, name, email, phone, status")
      .eq("organization_id", activeOrgId)
      .is("archived_at", null)
      .order("name", { ascending: true })
      .limit(100);

    if (search.trim()) {
      query = query.ilike("name", `%${search.trim()}%`);
    }

    const { data, error } = await query;
    if (error) throw error;
    return (data ?? []) as Customer[];
  }

  const {
    data: customers = [],
    isPending: loading,
    isRefetching: refreshing,
    refetch,
    error,
  } = useQuery({
    queryKey: ["customers", activeOrgId, search],
    queryFn: load,
    enabled: !!activeOrgId,
  });

  return (
    <SafeAreaView style={styles.container}>
      {error && <Text accessibilityRole="alert">Não foi possível carregar os dados.</Text>}
      <View style={styles.header}>
        <Text style={styles.title}>Clientes</Text>
        <TextInput
          style={styles.searchInput}
          placeholder="Buscar cliente..."
          placeholderTextColor={BarberOnTheme.colors.textSecondary}
          value={search}
          onChangeText={setSearch}
        />
      </View>

      {loading && customers.length === 0 ? (
        <View style={styles.loader}>
          <ActivityIndicator size="large" color={BarberOnTheme.colors.blue} />
        </View>
      ) : (
        <FlatList
          data={customers}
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
              <Text style={styles.emptyText}>Nenhum cliente encontrado.</Text>
            </View>
          }
          renderItem={({ item }) => (
            <TouchableOpacity style={styles.card} activeOpacity={0.7}>
              <View style={styles.cardHeader}>
                <Text style={styles.cardName}>{item.name}</Text>
                {item.status !== "active" && <Text style={styles.inactiveBadge}>Inativo</Text>}
              </View>
              {item.email && <Text style={styles.cardDetail}>{item.email}</Text>}
              {item.phone && <Text style={styles.cardDetail}>{item.phone}</Text>}
            </TouchableOpacity>
          )}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: BarberOnTheme.colors.bg },
  header: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 12, gap: 12 },
  title: { fontSize: 22, fontWeight: "700", color: BarberOnTheme.colors.dark },
  searchInput: {
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: BarberOnTheme.colors.border,
    borderRadius: BarberOnTheme.radius.md,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 14,
    color: BarberOnTheme.colors.text,
  },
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
  inactiveBadge: {
    fontSize: 10,
    fontWeight: "600",
    color: BarberOnTheme.colors.textSecondary,
    backgroundColor: BarberOnTheme.colors.bgSecondary,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  cardDetail: { fontSize: 12, color: BarberOnTheme.colors.textSecondary, marginTop: 4 },
  emptyBox: { padding: 32, alignItems: "center" },
  emptyText: { fontSize: 13, color: BarberOnTheme.colors.textSecondary },
});
