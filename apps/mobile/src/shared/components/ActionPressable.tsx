import { useCallback, useRef } from "react";
import {
  Pressable,
  type GestureResponderEvent,
  type PressableAndroidRippleConfig,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import {
  DEFAULT_PRESS_LOCK_MS,
  createPressGuard,
  type PressGuard,
} from "./action-press-guard.ts";

export interface ActionPressableProps extends Omit<PressableProps, "onPress" | "style"> {
  onPress?: (event: GestureResponderEvent) => unknown;
  style?: StyleProp<ViewStyle> | ((state: { pressed: boolean }) => StyleProp<ViewStyle>);
  /** Cooldown in ms to suppress rapid burst multi-clicks. Defaults to 400 ms. */
  lockMs?: number;
  /** Set true on controls that legitimately allow rapid repeat taps. */
  disableLock?: boolean;
  /** Immediate opacity feedback when pressed. Defaults to 0.7. */
  pressedOpacity?: number;
  /** Override default Android ripple effect. */
  android_ripple?: PressableAndroidRippleConfig | null;
}

const DEFAULT_ANDROID_RIPPLE: PressableAndroidRippleConfig = {
  color: "rgba(0,0,0,0.12)",
};

/**
 * Drop-in Pressable with immediate native ripple, pressed opacity feedback,
 * and synchronous anti-reentrancy protection (C-03).
 */
export function ActionPressable({
  onPress,
  style,
  lockMs = DEFAULT_PRESS_LOCK_MS,
  disableLock = false,
  pressedOpacity = 0.7,
  android_ripple = DEFAULT_ANDROID_RIPPLE,
  disabled,
  ...rest
}: ActionPressableProps) {
  const guardRef = useRef<PressGuard | null>(null);
  const configRef = useRef({ lockMs, disableLock });

  if (
    !guardRef.current ||
    configRef.current.lockMs !== lockMs ||
    configRef.current.disableLock !== disableLock
  ) {
    configRef.current = { lockMs, disableLock };
    guardRef.current = createPressGuard({ lockMs, disableLock });
  }

  const handlePress = useCallback(
    (event: GestureResponderEvent) => {
      if (!onPress || disabled) {
        return;
      }
      guardRef.current?.run(() => onPress(event));
    },
    [onPress, disabled],
  );

  return (
    <Pressable
      {...rest}
      disabled={disabled}
      android_ripple={android_ripple}
      onPress={onPress ? handlePress : undefined}
      style={(state) => {
        const resolved = typeof style === "function" ? style(state) : style;
        if (!state.pressed || disabled) {
          return resolved;
        }
        return [resolved, { opacity: pressedOpacity }];
      }}
    />
  );
}
