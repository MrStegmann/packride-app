import {
  forwardRef,
  memo,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { Animated, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import Svg, { Circle, Polygon } from "react-native-svg";

export interface CompassButtonHandle {
  setHeading: (headingDeg: number, commitAccessibilityLabel?: boolean) => void;
}

export interface CompassButtonProps {
  style?: StyleProp<ViewStyle>;
  size?: number;
}

function CompassIcon({ size = 24 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Polygon points="12,2.5 15.5,12 12,10.5 8.5,12" fill="#EF4444" />
      <Polygon points="12,21.5 15.5,12 12,13.5 8.5,12" fill="#CBD5E1" />
      <Circle cx="12" cy="12" r="1.5" fill="#FFFFFF" />
    </Svg>
  );
}

/**
 * Isolated compass indicator driven imperatively via Animated.Value so
 * high-frequency map rotation events never re-render DrivingScreen.
 */
export const CompassButton = memo(
  forwardRef<CompassButtonHandle, CompassButtonProps>(function CompassButton(
    { style, size = 24 },
    ref,
  ) {
    const headingAnim = useRef(new Animated.Value(0)).current;
    const [labelHeadingDeg, setLabelHeadingDeg] = useState(0);

    const rotation = useRef(
      headingAnim.interpolate({
        inputRange: [-360, 0, 360],
        outputRange: ["-360deg", "0deg", "360deg"],
      }),
    ).current;

    useImperativeHandle(
      ref,
      () => ({
        setHeading(headingDeg: number, commitAccessibilityLabel = false) {
          headingAnim.setValue(-headingDeg);
          if (commitAccessibilityLabel) {
            const rounded = Math.round(headingDeg);
            setLabelHeadingDeg((prev) => (prev === rounded ? prev : rounded));
          }
        },
      }),
      [headingAnim],
    );

    return (
      <View
        accessibilityRole="image"
        accessibilityLabel={`Brújula, rumbo ${labelHeadingDeg} grados`}
        style={[styles.defaultContainer, style]}
      >
        <Animated.View style={{ transform: [{ rotate: rotation }] }}>
          <CompassIcon size={size} />
        </Animated.View>
      </View>
    );
  }),
);

const styles = StyleSheet.create({
  defaultContainer: {
    alignItems: "center",
    justifyContent: "center",
  },
});
