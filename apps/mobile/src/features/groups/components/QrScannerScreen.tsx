import { useState } from "react";
import { Linking, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { CameraView, useCameraPermissions } from "expo-camera";
import { parseGroupInviteUrl } from "@packride/shared-types";

export interface QrScannerScreenProps {
  onInviteValidated: (groupId: string) => void;
  onCancel: () => void;
}

/**
 * QR Scanner screen with strict invite URL validation and camera-denied fallback (FR-005, FR-008).
 */
export function QrScannerScreen({ onInviteValidated, onCancel }: QrScannerScreenProps) {
  const [permission, requestPermission] = useCameraPermissions();
  const [scanned, setScanned] = useState(false);
  const [manualUrl, setManualUrl] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handlePayload = (raw: string) => {
    const result = parseGroupInviteUrl(raw);
    if (!result.ok) {
      setErrorMessage(result.message);
      setScanned(false);
      return;
    }
    setErrorMessage(null);
    setScanned(true);
    onInviteValidated(result.invite.group_id);
  };

  const handleOpenSettings = () => {
    void Linking.openSettings();
  };

  const permissionGranted = permission?.granted === true;
  const permissionDenied = permission !== null && !permission.granted;

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>Escanear QR</Text>
        <Pressable onPress={onCancel} accessibilityRole="button">
          <Text style={styles.closeText}>Cerrar</Text>
        </Pressable>
      </View>

      {errorMessage ? (
        <View style={styles.errorBanner}>
          <Text style={styles.errorText}>{errorMessage}</Text>
        </View>
      ) : null}

      {permissionGranted ? (
        <View style={styles.cameraContainer}>
          <CameraView
            style={styles.camera}
            barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
            onBarcodeScanned={scanned ? undefined : (event) => handlePayload(event.data)}
          />
          <Text style={styles.helperText}>
            Apunta la cámara al código QR de invitación del grupo.
          </Text>
        </View>
      ) : (
        <View style={styles.permissionFallback}>
          <Text style={styles.fallbackTitle}>
            {permissionDenied ? "Permiso de cámara revocado" : "Se necesita permiso de cámara"}
          </Text>
          <Text style={styles.fallbackText}>
            Puedes conceder acceso en los ajustes del dispositivo o pegar directamente el enlace
            de invitación recibido.
          </Text>

          <View style={styles.permissionButtons}>
            {permission?.canAskAgain ? (
              <Pressable
                style={styles.primaryButton}
                onPress={() => void requestPermission()}
                accessibilityRole="button"
              >
                <Text style={styles.primaryButtonText}>Permitir cámara</Text>
              </Pressable>
            ) : (
              <Pressable
                style={styles.primaryButton}
                onPress={handleOpenSettings}
                accessibilityRole="button"
              >
                <Text style={styles.primaryButtonText}>Abrir ajustes</Text>
              </Pressable>
            )}
          </View>
        </View>
      )}

      <View style={styles.manualBox}>
        <Text style={styles.manualLabel}>O pega un enlace de invitación</Text>
        <TextInput
          style={styles.input}
          value={manualUrl}
          onChangeText={setManualUrl}
          placeholder="https://packride.app/join/..."
          autoCapitalize="none"
          autoCorrect={false}
        />
        <Pressable
          style={[
            styles.secondaryButton,
            manualUrl.trim().length === 0 && styles.buttonDisabled,
          ]}
          disabled={manualUrl.trim().length === 0}
          onPress={() => handlePayload(manualUrl)}
          accessibilityRole="button"
        >
          <Text style={styles.secondaryButtonText}>Abrir invitación</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#f9fafb",
    paddingTop: 52,
    paddingHorizontal: 16,
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 16,
  },
  title: {
    fontSize: 22,
    fontWeight: "700",
    color: "#111827",
  },
  closeText: {
    fontSize: 15,
    fontWeight: "600",
    color: "#1d4ed8",
  },
  errorBanner: {
    backgroundColor: "#fee2e2",
    padding: 12,
    borderRadius: 8,
    marginBottom: 12,
  },
  errorText: {
    color: "#991b1b",
    fontSize: 13,
  },
  cameraContainer: {
    height: 300,
    borderRadius: 16,
    overflow: "hidden",
    backgroundColor: "#000000",
    marginBottom: 16,
  },
  camera: {
    flex: 1,
  },
  helperText: {
    textAlign: "center",
    paddingVertical: 10,
    fontSize: 13,
    color: "#ffffff",
    backgroundColor: "rgba(0,0,0,0.6)",
  },
  permissionFallback: {
    backgroundColor: "#fef3c7",
    borderRadius: 12,
    padding: 16,
    marginBottom: 16,
  },
  fallbackTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: "#92400e",
    marginBottom: 6,
  },
  fallbackText: {
    fontSize: 14,
    color: "#92400e",
    marginBottom: 12,
  },
  permissionButtons: {
    flexDirection: "row",
    gap: 10,
  },
  manualBox: {
    backgroundColor: "#ffffff",
    borderRadius: 12,
    padding: 16,
    borderWidth: 1,
    borderColor: "#e5e7eb",
    gap: 10,
  },
  manualLabel: {
    fontSize: 14,
    fontWeight: "600",
    color: "#374151",
  },
  input: {
    borderWidth: 1,
    borderColor: "#d1d5db",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: "#111827",
  },
  primaryButton: {
    flex: 1,
    backgroundColor: "#111827",
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: "center",
  },
  primaryButtonText: {
    color: "#ffffff",
    fontWeight: "600",
    fontSize: 15,
  },
  secondaryButton: {
    backgroundColor: "#111827",
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: "center",
  },
  secondaryButtonText: {
    color: "#ffffff",
    fontWeight: "600",
    fontSize: 15,
  },
  buttonDisabled: {
    opacity: 0.5,
  },
});
