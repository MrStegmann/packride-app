import { Linking, Pressable, StyleSheet, Text, View } from "react-native";

export interface GpsPermissionBannerProps {
  onOpenSettings?: () => void;
}

/**
 * Non-blocking banner displayed when GPS permission is denied or revoked (FR-016).
 */
export function GpsPermissionBanner({ onOpenSettings }: GpsPermissionBannerProps) {
  const handlePress = () => {
    if (onOpenSettings) {
      onOpenSettings();
      return;
    }
    void Linking.openSettings();
  };

  return (
    <View style={styles.banner} accessibilityRole="alert">
      <View style={styles.textGroup}>
        <Text style={styles.title}>Ubicación desactivada</Text>
        <Text style={styles.subtitle}>
          El mapa sigue disponible en modo planificación. Activa el permiso GPS para conducir en vivo.
        </Text>
      </View>
      <Pressable
        style={styles.button}
        accessibilityRole="button"
        accessibilityLabel="Abrir Ajustes"
        onPress={handlePress}
      >
        <Text style={styles.buttonText}>Abrir Ajustes</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    backgroundColor: "rgba(30, 41, 59, 0.96)",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#F59E0B",
    padding: 12,
    gap: 10,
  },
  textGroup: {
    gap: 2,
  },
  title: {
    color: "#FCD34D",
    fontSize: 13,
    fontWeight: "700",
  },
  subtitle: {
    color: "#E2E8F0",
    fontSize: 12,
    lineHeight: 16,
  },
  button: {
    alignSelf: "flex-start",
    backgroundColor: "#F59E0B",
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  buttonText: {
    color: "#0F172A",
    fontSize: 12,
    fontWeight: "700",
  },
});
