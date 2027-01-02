# Add project specific ProGuard rules here.
# By default, the flags in this file are appended to flags specified
# in /usr/local/Cellar/android-sdk/24.3.3/tools/proguard/proguard-android.txt
# You can edit the include path and order by changing the proguardFiles
# directive in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# react-native-reanimated
-keep class com.swmansion.reanimated.** { *; }
-keep class com.facebook.react.turbomodule.** { *; }

# @maplibre/maplibre-react-native
-keep class org.maplibre.** { *; }
-keep class com.mapbox.mapboxsdk.** { *; }
-dontwarn org.maplibre.**

# react-native-mmkv & react-native-nitro-modules
-keep class com.margelo.nitro.** { *; }
-keep class com.mrousavy.mmkv.** { *; }

# expo-sqlite & expo-secure-store
-keep class expo.modules.sqlite.** { *; }
-keep class expo.modules.securestore.** { *; }

# Add any project specific keep options here:
