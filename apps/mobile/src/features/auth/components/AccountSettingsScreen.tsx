import { useState } from "react";
import {
  Platform,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { ActionPressable } from "../../../shared/components/ActionPressable.tsx";
import { z } from "zod";
import type { StoreApi, UseBoundStore } from "zustand";
import type { ConflictChoice } from "../services/conflict-resolver.ts";
import type { AuthStoreState } from "../store/use-auth-store.ts";
import { ConflictResolutionModal } from "./ConflictResolutionModal.tsx";

const CredentialsSchema = z.object({
  email: z.string().trim().email("Introduce un correo electrónico válido."),
  password: z
    .string()
    .min(6, "La contraseña debe tener al menos 6 caracteres."),
});

export interface AccountSettingsScreenProps {
  useAuthStore: UseBoundStore<StoreApi<AuthStoreState>>;
  onBack?: () => void;
  onOpenVehicleSettings?: () => void;
  onOpenPreferencesSettings?: () => void;
  vehicleSettingsLocked?: boolean;
  preferencesSettingsLocked?: boolean;
}

/**
 * P-02 Account & Settings screen (US2, US3, US4).
 * - Optional email + password linking preserving uid (zero social OAuth buttons).
 * - Sign in with mandatory ConflictResolutionModal when local data exists.
 * - Registered-only Sign out (FR-017).
 * - Differentiated account deletion flow (single dialog for anonymous/LocalOnly,
 *   password re-entry or keyword "ELIMINAR" for registered users).
 */
export function AccountSettingsScreen({
  useAuthStore,
  onBack,
  onOpenVehicleSettings,
  onOpenPreferencesSettings,
  vehicleSettingsLocked = false,
  preferencesSettingsLocked = vehicleSettingsLocked,
}: AccountSettingsScreenProps) {
  const status = useAuthStore((s) => s.status);
  const isAnonymous = useAuthStore((s) => s.isAnonymous);
  const emailInState = useAuthStore((s) => s.email);
  const lastError = useAuthStore((s) => s.lastError);
  const lastSyncWarning = useAuthStore((s) => s.lastSyncWarning);
  const isSyncPaused = useAuthStore((s) => s.isSyncPaused);
  const conflictSnapshot = useAuthStore((s) => s.conflictSnapshot);
  const pendingDeleteKey = useAuthStore((s) => s.pendingDeleteIdempotencyKey);

  const linkAccount = useAuthStore((s) => s.linkAccount);
  const signIn = useAuthStore((s) => s.signIn);
  const resolveConflict = useAuthStore((s) => s.resolveConflict);
  const signOut = useAuthStore((s) => s.signOut);
  const deleteAccount = useAuthStore((s) => s.deleteAccount);
  const cancelPendingDelete = useAuthStore((s) => s.cancelPendingDelete);
  const clearError = useAuthStore((s) => s.clearError);

  const [emailInput, setEmailInput] = useState("");
  const [passwordInput, setPasswordInput] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deleteMode, setDeleteMode] = useState<"password" | "keyword">("password");
  const [deleteConfirmInput, setDeleteConfirmInput] = useState("");

  function validateCredentials(): { email: string; password: string } | null {
    clearError();
    const parsed = CredentialsSchema.safeParse({
      email: emailInput,
      password: passwordInput,
    });
    if (!parsed.success) {
      setValidationError(parsed.error.issues[0]?.message ?? "Datos inválidos.");
      return null;
    }
    setValidationError(null);
    return parsed.data;
  }

  async function handleLinkAccount() {
    const creds = validateCredentials();
    if (!creds) {
      return;
    }
    const ok = await linkAccount(creds.email, creds.password);
    if (ok) {
      setPasswordInput("");
    }
  }

  async function handleSignIn() {
    const creds = validateCredentials();
    if (!creds) {
      return;
    }
    await signIn(creds.email, creds.password);
    setPasswordInput("");
  }

  async function handleConfirmDelete() {
    if (status === "LocalOnly") {
      const ok = await deleteAccount({ mode: "local_only" });
      if (ok) {
        setDeleteDialogOpen(false);
      }
      return;
    }

    if (isAnonymous) {
      const ok = await deleteAccount({ mode: "anonymous" });
      if (ok) {
        setDeleteDialogOpen(false);
      }
      return;
    }

    const ok = await deleteAccount(
      deleteMode === "password"
        ? { mode: "password", password: deleteConfirmInput }
        : { mode: "keyword", keyword: deleteConfirmInput },
    );
    if (ok) {
      setDeleteDialogOpen(false);
      setDeleteConfirmInput("");
    }
  }

  function handleConflictSelect(choice: ConflictChoice) {
    void resolveConflict(choice);
  }

  return (
    <ScrollView contentContainerStyle={styles.container}>
      {onBack ? (
        <ActionPressable
          onPress={onBack}
          style={styles.backButton}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel="Volver"
        >
          <Text style={styles.backText}>← Volver</Text>
        </ActionPressable>
      ) : null}

      <Text style={styles.title}>Perfil</Text>
      <Text style={styles.meta}>
        Estado: {status}
        {!isAnonymous && emailInState ? ` · ${emailInState}` : ""}
      </Text>

      {isSyncPaused ? (
        <View style={styles.warningBanner}>
          <Text style={styles.warningText}>
            Sincronización pausada tras varios intentos. Se reanudará automáticamente al
            recuperar conectividad.
          </Text>
        </View>
      ) : null}

      {lastSyncWarning ? (
        <View style={styles.warningBanner}>
          <Text style={styles.warningText}>
            Aviso de sincronización: {lastSyncWarning}
          </Text>
        </View>
      ) : null}

      {validationError || lastError ? (
        <View style={styles.errorBanner}>
          <Text style={styles.errorText}>{validationError ?? lastError}</Text>
        </View>
      ) : null}

      <View style={styles.divider} />

      {/* 1. Iniciar sesión / registrarse */}
      {isAnonymous ? (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Iniciar sesión / Registrarse</Text>
          <TextInput
            style={styles.input}
            placeholder="Correo electrónico"
            autoCapitalize="none"
            keyboardType="email-address"
            value={emailInput}
            onChangeText={setEmailInput}
          />
          <TextInput
            style={styles.input}
            placeholder="Contraseña (mín. 6 caracteres)"
            secureTextEntry
            value={passwordInput}
            onChangeText={setPasswordInput}
          />

          <ActionPressable
            style={[styles.button, styles.primary]}
            onPress={() => void handleLinkAccount()}
            disabled={status === "Linking"}
          >
            <Text style={styles.primaryText}>Crear cuenta</Text>
          </ActionPressable>

          <ActionPressable
            style={[styles.button, styles.secondary]}
            onPress={() => void handleSignIn()}
          >
            <Text style={styles.secondaryText}>Iniciar sesión</Text>
          </ActionPressable>
        </View>
      ) : (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Iniciar sesión / Registrarse</Text>
          <Text style={styles.meta}>
            Sesión iniciada{emailInState ? ` como ${emailInState}` : ""}.
          </Text>
          <ActionPressable
            style={[styles.button, styles.secondary]}
            onPress={() => void signOut()}
          >
            <Text style={styles.secondaryText}>Cerrar sesión</Text>
          </ActionPressable>
        </View>
      )}

      {/* 2. Vehículos */}
      {onOpenVehicleSettings ? (
        <>
          <View style={styles.divider} />
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Vehículos</Text>
            <ActionPressable
              onPress={onOpenVehicleSettings}
              disabled={vehicleSettingsLocked}
              accessibilityRole="button"
              accessibilityState={{ disabled: vehicleSettingsLocked }}
              style={[
                styles.button,
                styles.secondary,
                vehicleSettingsLocked && { opacity: 0.5 },
              ]}
            >
              <Text style={styles.secondaryText}>
                {vehicleSettingsLocked
                  ? "Vehículos (bloqueado en marcha)"
                  : "Gestionar vehículos"}
              </Text>
            </ActionPressable>
          </View>
        </>
      ) : null}

      {/* 3. Preferencias */}
      {onOpenPreferencesSettings ? (
        <>
          <View style={styles.divider} />
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Preferencias</Text>
            <ActionPressable
              onPress={onOpenPreferencesSettings}
              disabled={preferencesSettingsLocked}
              accessibilityRole="button"
              accessibilityState={{ disabled: preferencesSettingsLocked }}
              style={[
                styles.button,
                styles.secondary,
                preferencesSettingsLocked && { opacity: 0.5 },
              ]}
            >
              <Text style={styles.secondaryText}>
                {preferencesSettingsLocked
                  ? "Preferencias (bloqueado en marcha)"
                  : "Preferencias personales"}
              </Text>
            </ActionPressable>
          </View>
        </>
      ) : null}

      <View style={styles.divider} />

      {/* 4. Privacidad y datos */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Privacidad y datos</Text>
        {!deleteDialogOpen ? (
          <ActionPressable
            style={[styles.button, styles.danger]}
            onPress={() => {
              clearError();
              setDeleteConfirmInput("");
              setDeleteDialogOpen(true);
            }}
          >
            <Text style={styles.dangerText}>Eliminar datos</Text>
          </ActionPressable>
        ) : (
          <View style={styles.confirmBox}>
            <Text style={styles.confirmTitle}>Acción irreversible</Text>
            <Text style={styles.meta}>
              {status === "LocalOnly"
                ? "Se borrarán tus datos personales de este dispositivo. No se realizará ninguna llamada a la nube porque estás en modo local."
                : isAnonymous
                  ? "Se borrarán tus datos personales de este dispositivo y de la nube si están sincronizados."
                  : deleteMode === "password"
                    ? "Introduce tu contraseña para confirmar la eliminación."
                    : 'Escribe exactamente "ELIMINAR" para confirmar.'}
            </Text>

            {!isAnonymous ? (
              <>
                <TextInput
                  style={styles.input}
                  placeholder={
                    deleteMode === "password" ? "Contraseña" : 'Escribe "ELIMINAR"'
                  }
                  secureTextEntry={deleteMode === "password"}
                  autoCapitalize={deleteMode === "keyword" ? "characters" : "none"}
                  value={deleteConfirmInput}
                  onChangeText={setDeleteConfirmInput}
                />
                <ActionPressable
                  onPress={() => {
                    setDeleteConfirmInput("");
                    setDeleteMode(deleteMode === "password" ? "keyword" : "password");
                  }}
                >
                  <Text style={styles.linkText}>
                    {deleteMode === "password"
                      ? '¿Prefieres confirmar escribiendo "ELIMINAR"?'
                      : "Confirmar con contraseña"}
                  </Text>
                </ActionPressable>
              </>
            ) : null}

            <ActionPressable
              style={[styles.button, styles.danger]}
              onPress={() => void handleConfirmDelete()}
              disabled={status === "Deleting"}
            >
              <Text style={styles.dangerText}>
                {pendingDeleteKey ? "Reintentar eliminación" : "Confirmar eliminación"}
              </Text>
            </ActionPressable>

            <ActionPressable
              style={[styles.button, styles.secondary]}
              onPress={() => {
                cancelPendingDelete();
                setDeleteDialogOpen(false);
                setDeleteConfirmInput("");
              }}
            >
              <Text style={styles.secondaryText}>Cancelar</Text>
            </ActionPressable>
          </View>
        )}
      </View>

      <ConflictResolutionModal
        visible={status === "ConflictResolutionModal"}
        snapshot={conflictSnapshot}
        onSelect={handleConflictSelect}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    paddingHorizontal: 24,
    paddingTop:
      Platform.OS === "android"
        ? Math.max(52, (StatusBar.currentHeight ?? 24) + 16)
        : 52,
    paddingBottom: 24,
    backgroundColor: "#ffffff",
    gap: 16,
  },
  backButton: {
    alignSelf: "flex-start",
    paddingVertical: 8,
    paddingRight: 12,
  },
  backText: {
    color: "#1d4ed8",
    fontSize: 16,
    fontWeight: "500",
  },
  title: {
    fontSize: 24,
    fontWeight: "700",
    color: "#111827",
  },
  meta: {
    fontSize: 14,
    color: "#4b5563",
  },
  section: {
    gap: 10,
  },
  divider: {
    height: 1,
    backgroundColor: "#e5e7eb",
    marginVertical: 4,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: "#111827",
  },
  input: {
    borderWidth: 1,
    borderColor: "#d1d5db",
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    color: "#111827",
  },
  button: {
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 8,
    alignItems: "center",
  },
  primary: {
    backgroundColor: "#111827",
  },
  primaryText: {
    color: "#ffffff",
    fontWeight: "600",
  },
  secondary: {
    backgroundColor: "#f3f4f6",
  },
  secondaryText: {
    color: "#111827",
    fontWeight: "600",
  },
  danger: {
    backgroundColor: "#dc2626",
  },
  dangerText: {
    color: "#ffffff",
    fontWeight: "600",
  },
  warningBanner: {
    backgroundColor: "#fef3c7",
    borderRadius: 8,
    padding: 12,
  },
  warningText: {
    color: "#92400e",
    fontSize: 13,
  },
  errorBanner: {
    backgroundColor: "#fee2e2",
    borderRadius: 8,
    padding: 12,
  },
  errorText: {
    color: "#991b1b",
    fontSize: 13,
  },
  confirmBox: {
    borderWidth: 1,
    borderColor: "#fecaca",
    backgroundColor: "#fef2f2",
    borderRadius: 10,
    padding: 14,
    gap: 10,
  },
  confirmTitle: {
    fontSize: 15,
    fontWeight: "700",
    color: "#991b1b",
  },
  linkText: {
    color: "#1d4ed8",
    fontSize: 13,
    fontWeight: "500",
  },
});
