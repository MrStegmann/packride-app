import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import type { GeocodingSuggestion, RoutePoint } from "@packride/shared-types";
import {
  RouteProxyError,
  type RouteProxyClient,
} from "../services/route-proxy-client.ts";

export interface PlaceSearchBarProps {
  proxyClient: RouteProxyClient;
  disabled?: boolean;
  placeholder?: string;
  biasCoords?: { lat: number; lng: number } | null;
  autoFocus?: boolean;
  showRecommendedAlways?: boolean;
  isLocating?: boolean;
  onUseCurrentLocation?(): void;
  onSelectPlace(point: RoutePoint): void;
}

const SEARCH_DEBOUNCE_MS = 300;

export function PlaceSearchBar({
  proxyClient,
  disabled = false,
  placeholder = "Buscar destino o parada...",
  biasCoords = null,
  autoFocus = false,
  showRecommendedAlways = false,
  isLocating = false,
  onUseCurrentLocation,
  onSelectPlace,
}: PlaceSearchBarProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<GeocodingSuggestion[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [isFocused, setIsFocused] = useState(autoFocus);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
      abortRef.current?.abort();
    };
  }, []);

  const handleChangeText = (next: string) => {
    setQuery(next);
    setErrorMessage(null);

    if (timerRef.current) {
      clearTimeout(timerRef.current);
    }
    abortRef.current?.abort();

    const trimmed = next.trim();
    if (trimmed.length === 0) {
      setResults([]);
      setIsSearching(false);
      return;
    }

    timerRef.current = setTimeout(() => {
      const controller = new AbortController();
      abortRef.current = controller;
      setIsSearching(true);

      void proxyClient
        .searchPlaces(
          {
            q: trimmed,
            ...(biasCoords ? { lat: biasCoords.lat, lng: biasCoords.lng } : {}),
            limit: 5,
          },
          controller.signal,
        )
        .then((res) => {
          if (controller.signal.aborted) {
            return;
          }
          setResults(res.results);
          setErrorMessage(null);
        })
        .catch((err) => {
          if (controller.signal.aborted) {
            return;
          }
          if (err instanceof RouteProxyError && err.code === "UPSTREAM_TIMEOUT") {
            setErrorMessage("La búsqueda tardó demasiado. Inténtalo de nuevo.");
          } else if (err instanceof RouteProxyError && err.code === "RATE_LIMITED") {
            setErrorMessage("Demasiadas búsquedas seguidas. Espera unos segundos.");
          } else {
            setErrorMessage("No se pudo buscar lugares en este momento.");
          }
          setResults([]);
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setIsSearching(false);
          }
        });
    }, SEARCH_DEBOUNCE_MS);
  };

  const handleSelect = (item: GeocodingSuggestion) => {
    onSelectPlace({
      lat: item.lat,
      lng: item.lng,
      label: item.label.slice(0, 160),
    });
    setQuery(item.label);
    setResults([]);
    setErrorMessage(null);
  };

  const handleClear = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
    }
    abortRef.current?.abort();
    setQuery("");
    setResults([]);
    setIsSearching(false);
    setErrorMessage(null);
  };

  if (disabled) {
    return null;
  }

  const showGpsOption =
    Boolean(onUseCurrentLocation) && (showRecommendedAlways || isFocused || results.length > 0);

  return (
    <View style={styles.container}>
      <View style={styles.inputRow}>
        <TextInput
          style={styles.input}
          value={query}
          onChangeText={handleChangeText}
          onFocus={() => setIsFocused(true)}
          onBlur={() => setIsFocused(false)}
          placeholder={placeholder}
          placeholderTextColor="#6b7280"
          autoCorrect={false}
          autoFocus={autoFocus}
          returnKeyType="search"
        />
        {isSearching || isLocating ? (
          <ActivityIndicator size="small" color="#111827" />
        ) : query.length > 0 ? (
          <Pressable
            onPress={handleClear}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Limpiar búsqueda"
            style={styles.clearBtn}
          >
            <Text style={styles.clearBtnText}>✕</Text>
          </Pressable>
        ) : null}
      </View>

      {errorMessage ? (
        <Text style={styles.errorText} accessibilityRole="alert">
          {errorMessage}
        </Text>
      ) : null}

      {showGpsOption ? (
        <Pressable
          style={[styles.gpsItem, isLocating && styles.gpsItemDisabled]}
          disabled={isLocating}
          onPress={() => {
            setResults([]);
            setErrorMessage(null);
            onUseCurrentLocation?.();
          }}
          accessibilityRole="button"
          accessibilityLabel="Usar tu ubicación actual con GPS"
        >
          <View style={styles.gpsDotOuter}>
            <View style={styles.gpsDotInner} />
          </View>
          <View style={styles.gpsTextGroup}>
            <Text style={styles.gpsLabel}>
              {isLocating ? "Obteniendo ubicación GPS..." : "Tu ubicación actual (GPS)"}
            </Text>
            <Text style={styles.gpsSublabel}>Recomendada</Text>
          </View>
        </Pressable>
      ) : null}

      {results.length > 0 ? (
        <FlatList
          data={results}
          keyExtractor={(item) => item.id}
          keyboardShouldPersistTaps="handled"
          style={styles.list}
          renderItem={({ item }) => (
            <Pressable
              style={styles.item}
              onPress={() => handleSelect(item)}
              accessibilityRole="button"
            >
              <Text style={styles.itemLabel} numberOfLines={1}>
                {item.label}
              </Text>
            </Pressable>
          )}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: "#ffffff",
    borderRadius: 12,
    padding: 8,
    shadowColor: "#000000",
    shadowOpacity: 0.12,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 4,
  },
  inputRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  input: {
    flex: 1,
    fontSize: 15,
    color: "#111827",
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  clearBtn: {
    paddingHorizontal: 6,
    paddingVertical: 4,
  },
  clearBtnText: {
    fontSize: 14,
    color: "#6b7280",
    fontWeight: "600",
  },
  errorText: {
    marginTop: 6,
    fontSize: 12,
    color: "#b91c1c",
    paddingHorizontal: 8,
  },
  gpsItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginTop: 6,
    paddingVertical: 10,
    paddingHorizontal: 8,
    borderRadius: 8,
    backgroundColor: "#eff6ff",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "#bfdbfe",
  },
  gpsItemDisabled: {
    opacity: 0.65,
  },
  gpsDotOuter: {
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: "rgba(37, 99, 235, 0.2)",
    alignItems: "center",
    justifyContent: "center",
  },
  gpsDotInner: {
    width: 9,
    height: 9,
    borderRadius: 4.5,
    backgroundColor: "#2563eb",
    borderWidth: 1.5,
    borderColor: "#ffffff",
  },
  gpsTextGroup: {
    flex: 1,
  },
  gpsLabel: {
    fontSize: 14,
    fontWeight: "600",
    color: "#1d4ed8",
  },
  gpsSublabel: {
    fontSize: 11,
    color: "#3b82f6",
  },
  list: {
    marginTop: 6,
    maxHeight: 200,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "#e5e7eb",
  },
  item: {
    paddingVertical: 10,
    paddingHorizontal: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "#f3f4f6",
  },
  itemLabel: {
    fontSize: 14,
    color: "#111827",
  },
});
